import jwt from '@fastify/jwt';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors/app-error.js';
import { tradingRoutes } from './trading.js';

interface MockDepositRow {
  id: string;
  userId: string;
  asset: string;
  amount: bigint;
  createdAt: Date;
}

async function createDepositTestApp(options: {
  nodeEnv: 'development' | 'test' | 'production';
  devDepositMax?: string;
  assetRecord?: { id: string; symbol: string; isActive: boolean } | null;
}) {
  const deposits: MockDepositRow[] = [];
  const assetCreateSpy = vi.fn();
  const executeRawCalls: Array<{ sql: string; values: unknown[] }> = [];
  const keyLocks = new Map<string, Promise<void>>();

  const prismaMock = {
    asset: {
      findUnique: vi.fn().mockResolvedValue(
        options.assetRecord === undefined
          ? { id: 'asset-usdt', symbol: 'USDT', isActive: true }
          : options.assetRecord
      ),
      create: assetCreateSpy,
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      // Transactions run concurrently; serialization happens ONLY when pg_advisory_xact_lock is acquired
      const heldReleases: Array<() => void> = [];
      const tx = {
        $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          const sql = strings.join('?');
          executeRawCalls.push({ sql, values });
          if (sql.includes('pg_advisory_xact_lock')) {
            const lockKey = String(values[0] ?? 'default');
            const prev = keyLocks.get(lockKey) ?? Promise.resolve();
            let release!: () => void;
            const next = prev.then(
              () =>
                new Promise<void>((resolve) => {
                  release = resolve;
                })
            );
            keyLocks.set(lockKey, next);
            await prev;
            heldReleases.push(release);
          }
          return 1;
        }),
        deposit: {
          findMany: vi.fn(async ({ where }: { where: { userId: string; asset: string } }) => {
            // Yield to expose any TOCTOU race if the advisory lock wasn't acquired beforehand
            await new Promise((r) => setTimeout(r, 15));
            return deposits.filter((d) => d.userId === where.userId && d.asset === where.asset);
          }),
          create: vi.fn(async ({ data }: { data: { userId: string; asset: string; amount: bigint } }) => {
            const row: MockDepositRow = {
              id: `dep-${deposits.length + 1}`,
              userId: data.userId,
              asset: data.asset,
              amount: data.amount,
              createdAt: new Date(),
            };
            deposits.push(row);
            return row;
          }),
        },
      };
      try {
        return await fn(tx);
      } finally {
        for (const release of heldReleases) {
          release();
        }
      }
    }),
    balance: {
      upsert: vi.fn(async ({ create }: { create: { available: bigint; locked: bigint } }) => {
        const total = deposits.reduce((sum, d) => sum + d.amount, 0n);
        return {
          available: total || create.available,
          locked: 0n,
        };
      }),
    },
  };

  const engineClientMock = {
    send: vi.fn().mockResolvedValue({
      commandId: 'cmd-1',
      engineSeq: '1',
      status: 'OK',
    }),
  };

  const marketConfigCacheMock = {
    get: vi.fn(),
    getAll: vi.fn().mockReturnValue([]),
  };

  const app = Fastify({ logger: false });
  app.decorate('gatewayConfig', {
    NODE_ENV: options.nodeEnv,
    DEV_DEPOSIT_MAX: options.devDepositMax ?? '1000',
    JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-chars-long',
  } as FastifyInstance['gatewayConfig']);
  app.decorate('prisma', prismaMock as unknown as FastifyInstance['prisma']);
  app.decorate('engineClient', engineClientMock as unknown as FastifyInstance['engineClient']);
  app.decorate('marketConfigCache', marketConfigCacheMock as unknown as FastifyInstance['marketConfigCache']);

  await app.register(jwt, { secret: 'test-jwt-access-secret-minimum-32-chars-long' });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Internal error' } });
  });

  await app.register(tradingRoutes, { prefix: '/api/v1' });

  const token = app.jwt.sign({ sub: 'user-1', role: 'USER' });
  return { app, token, assetCreateSpy, executeRawCalls, deposits };
}

describe('Wallet Deposit Security Remediation (CB-3)', () => {
  const appsToClose: FastifyInstance[] = [];

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it('returns 404 in production because /wallet/deposit is not registered', async () => {
    const { app, token } = await createDepositTestApp({ nodeEnv: 'production' });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/deposit',
      headers: { authorization: `Bearer ${token}` },
      payload: { asset: 'USDT', amount: '100' },
    });

    expect(res.statusCode).toBe(404);
  });

  it('rejects unknown assets with 400 INVALID_ASSET and does not auto-create Asset rows', async () => {
    const { app, token, assetCreateSpy } = await createDepositTestApp({
      nodeEnv: 'development',
      assetRecord: null,
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/deposit',
      headers: { authorization: `Bearer ${token}` },
      payload: { asset: 'FAKECOIN', amount: '100' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_ASSET');
    expect(assetCreateSpy).not.toHaveBeenCalled();
  });

  it('rejects inactive assets with 422 ASSET_NOT_ACTIVE', async () => {
    const { app, token } = await createDepositTestApp({
      nodeEnv: 'development',
      assetRecord: { id: 'asset-old', symbol: 'OLD', isActive: false },
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/deposit',
      headers: { authorization: `Bearer ${token}` },
      payload: { asset: 'OLD', amount: '100' },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ASSET_NOT_ACTIVE');
  });

  it('enforces gatewayConfig.DEV_DEPOSIT_MAX instead of process.env', async () => {
    const prevEnv = process.env.DEV_DEPOSIT_MAX;
    process.env.DEV_DEPOSIT_MAX = '999999999';
    try {
      const { app, token } = await createDepositTestApp({
        nodeEnv: 'development',
        devDepositMax: '500',
      });
      appsToClose.push(app);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/deposit',
        headers: { authorization: `Bearer ${token}` },
        payload: { asset: 'USDT', amount: '600' },
      });

      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('DEPOSIT_LIMIT_EXCEEDED');
    } finally {
      if (prevEnv === undefined) {
        delete process.env.DEV_DEPOSIT_MAX;
      } else {
        process.env.DEV_DEPOSIT_MAX = prevEnv;
      }
    }
  });

  it('serializes concurrent deposits with advisory lock so daily cap cannot be bypassed', async () => {
    const { app, token, executeRawCalls, deposits } = await createDepositTestApp({
      nodeEnv: 'development',
      devDepositMax: '1000',
    });
    appsToClose.push(app);

    const [res1, res2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/wallet/deposit',
        headers: { authorization: `Bearer ${token}` },
        payload: { asset: 'USDT', amount: '600' },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/wallet/deposit',
        headers: { authorization: `Bearer ${token}` },
        payload: { asset: 'USDT', amount: '600' },
      }),
    ]);

    const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 422]);
    const failed = res1.statusCode === 422 ? res1 : res2;
    expect(failed.json().error.code).toBe('DAILY_DEPOSIT_LIMIT_EXCEEDED');
    expect(executeRawCalls).toHaveLength(2);
    for (const call of executeRawCalls) {
      expect(call.sql).toContain('pg_advisory_xact_lock');
      expect(call.values).toEqual(['deposit:user-1:USDT']);
    }
    expect(deposits).toHaveLength(1);
  });

  it('allows valid deposits within configured limits in non-production environments', async () => {
    const { app, token } = await createDepositTestApp({
      nodeEnv: 'test',
      devDepositMax: '1000',
    });
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/deposit',
      headers: { authorization: `Bearer ${token}` },
      payload: { asset: 'USDT', amount: '250' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.deposit.amount).toBe('250');
    expect(body.balance.available).toBe('250');
  });
});
