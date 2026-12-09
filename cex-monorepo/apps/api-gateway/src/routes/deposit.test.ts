import jwt from '@fastify/jwt';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors/app-error.js';
import { tradingRoutes } from './trading.js';

async function createDepositRestrictionTestApp(nodeEnv: 'development' | 'test' | 'production') {
  const engineSendSpy = vi.fn();
  const depositCreateSpy = vi.fn();
  const balanceUpsertSpy = vi.fn();

  const prismaMock = {
    asset: { findUnique: vi.fn(), create: vi.fn() },
    deposit: { create: depositCreateSpy, findMany: vi.fn() },
    balance: { upsert: balanceUpsertSpy },
  };

  const app = Fastify({ logger: false });
  app.decorate('gatewayConfig', {
    NODE_ENV: nodeEnv,
    DEV_DEPOSIT_MAX: '1000',
    JWT_ACCESS_SECRET: 'test-jwt-access-secret-minimum-32-chars-long',
  } as FastifyInstance['gatewayConfig']);
  app.decorate('prisma', prismaMock as unknown as FastifyInstance['prisma']);
  app.decorate('engineClient', { send: engineSendSpy } as unknown as FastifyInstance['engineClient']);
  app.decorate('marketConfigCache', {
    get: vi.fn(),
    getAll: vi.fn().mockReturnValue([]),
  } as unknown as FastifyInstance['marketConfigCache']);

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

  const userToken = app.jwt.sign({ sub: 'user-1', role: 'USER' });
  const adminToken = app.jwt.sign({ sub: 'admin-1', role: 'ADMIN' });
  return { app, userToken, adminToken, engineSendSpy, depositCreateSpy, balanceUpsertSpy };
}

describe('Self-Service Deposit Restriction (Centralized Admin Funding)', () => {
  const appsToClose: FastifyInstance[] = [];

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it('rejects unauthenticated requests to POST /api/v1/wallet/deposit with 401', async () => {
    const { app } = await createDepositRestrictionTestApp('development');
    appsToClose.push(app);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wallet/deposit',
      payload: { asset: 'USDT', amount: '100000000' },
    });

    expect(res.statusCode).toBe(401);
  });

  it.each(['development', 'test', 'production'] as const)(
    'blocks ordinary users from self-depositing in %s with 403 SELF_DEPOSIT_DISABLED',
    async (env) => {
      const { app, userToken, engineSendSpy, depositCreateSpy, balanceUpsertSpy } =
        await createDepositRestrictionTestApp(env);
      appsToClose.push(app);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/deposit',
        headers: { authorization: `Bearer ${userToken}` },
        payload: { asset: 'USDT', amount: '100000000000' },
      });

      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('SELF_DEPOSIT_DISABLED');
      expect(engineSendSpy).not.toHaveBeenCalled();
      expect(depositCreateSpy).not.toHaveBeenCalled();
      expect(balanceUpsertSpy).not.toHaveBeenCalled();
    }
  );
});
