import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MarketStatus, OrderType, Side } from '@cex/types';
import { Engine } from '../../../engine/src/index.js';
import { EngineRunner } from '../../../engine/src/runner/runner.js';
import { EventProjector } from '../../../db-worker/src/projector.js';
import { buildApp } from '../index.js';
import { EngineClient } from '../engine/engine-client.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://:cex_dev_redis@127.0.0.1:6379';

describe('Admin Panel End-to-End Integration (Assets, Markets, Authorization, User Funding)', () => {
  let redis: Redis;
  let app: FastifyInstance;
  let runner: EngineRunner;
  let client: EngineClient;
  let adminToken: string;
  let userToken: string;

  const suffix = Date.now();
  const streamCmd = `test.admin.cmd.${suffix}`;
  const streamRep = `test.admin.rep.${suffix}`;
  const streamEvt = `test.admin.evt.${suffix}`;

  const adminId = `admin-panel-${suffix}`;
  const normalUserId = `user-panel-${suffix}`;
  const testAssetSymbol = `QA${String(suffix).slice(-4)}`;
  const unusedAssetSymbol = `NU${String(suffix).slice(-4)}`;
  const testMarketSymbol = `${testAssetSymbol}_USDT`;

  beforeAll(async () => {
    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

    const initialState = Engine.createInitialState([
      {
        symbol: 'SOL_USDT',
        baseAsset: 'SOL',
        quoteAsset: 'USDT',
        tickSize: '1000000',
        lotSize: '1000000',
        minNotional: '500000000',
        makerFeeBps: 8,
        takerFeeBps: 10,
        status: MarketStatus.ACTIVE,
      },
    ]);

    runner = new EngineRunner(initialState, {
      redisUrl: REDIS_URL,
      streamCommands: streamCmd,
      streamReplies: streamRep,
      streamEvents: streamEvt,
      groupName: `admin-test-grp-${suffix}`,
      consumerName: 'admin-test-worker',
      snapshotEveryN: 100000,
    });
    await runner.start();

    client = new EngineClient({
      redisUrl: REDIS_URL,
      streamCommands: streamCmd,
      streamReplies: streamRep,
    });

    app = await buildApp(undefined, { engineClient: client });

    await app.prisma.asset.upsert({
      where: { symbol: 'USDT' },
      update: { status: 'ACTIVE', isActive: true, decimals: 6 },
      create: { symbol: 'USDT', name: 'Tether', decimals: 6, status: 'ACTIVE', isActive: true },
    });
    await app.prisma.asset.upsert({
      where: { symbol: 'SOL' },
      update: { status: 'ACTIVE', isActive: true, decimals: 9 },
      create: { symbol: 'SOL', name: 'Solana', decimals: 9, status: 'ACTIVE', isActive: true },
    });

    await app.prisma.user.upsert({
      where: { id: adminId },
      update: { role: 'ADMIN', isActive: true },
      create: {
        id: adminId,
        email: `${adminId}@kairos.local`,
        passwordHash: 'test-hash',
        role: 'ADMIN',
      },
    });
    await app.prisma.user.upsert({
      where: { id: normalUserId },
      update: { role: 'USER', isActive: true },
      create: {
        id: normalUserId,
        email: `${normalUserId}@kairos.local`,
        passwordHash: 'test-hash',
        role: 'USER',
      },
    });

    adminToken = app.jwt.sign({ sub: adminId, role: 'ADMIN' });
    userToken = app.jwt.sign({ sub: normalUserId, role: 'USER' });
  });

  afterAll(async () => {
    await app.prisma.auditLog.deleteMany({
      where: { actorId: { in: [adminId, normalUserId] } },
    }).catch(() => {});
    await app.prisma.adminCredit.deleteMany({
      where: { userId: normalUserId },
    }).catch(() => {});
    await app.prisma.ledgerEntry.deleteMany({
      where: { userId: normalUserId },
    }).catch(() => {});
    await app.prisma.order.deleteMany({
      where: { userId: normalUserId },
    }).catch(() => {});
    await app.prisma.balance.deleteMany({
      where: { userId: normalUserId },
    }).catch(() => {});
    await app.prisma.market.deleteMany({
      where: { symbol: testMarketSymbol },
    }).catch(() => {});
    await app.prisma.asset.deleteMany({
      where: { symbol: { in: [testAssetSymbol, unusedAssetSymbol] } },
    }).catch(() => {});
    await app.prisma.user.deleteMany({
      where: { id: { in: [adminId, normalUserId] } },
    }).catch(() => {});

    await app.close();
    await client.close();
    await runner.stop();
    await redis.del(streamCmd, streamRep, streamEvt);
    redis.disconnect();
  });

  describe('1. Admin Authorization', () => {
    it('rejects unauthenticated and non-admin requests across asset, market, user, and funding APIs', async () => {
      const endpoints: Array<{ method: 'GET' | 'POST' | 'PATCH'; url: string; payload?: unknown }> = [
        { method: 'GET', url: '/api/v1/admin/assets' },
        {
          method: 'POST',
          url: '/api/v1/admin/assets',
          payload: { symbol: 'UNAUTH', name: 'Unauth', decimals: 8 },
        },
        { method: 'GET', url: '/api/v1/admin/markets' },
        { method: 'GET', url: '/api/v1/admin/users' },
        { method: 'GET', url: '/api/v1/admin/funding' },
        {
          method: 'POST',
          url: '/api/v1/admin/funding',
          payload: {
            userId: normalUserId,
            asset: 'USDT',
            amount: '100000000',
            reason: 'Unauthorized test',
            idempotencyKey: randomUUID(),
          },
        },
      ];

      for (const ep of endpoints) {
        const unauthRes = await app.inject({
          method: ep.method,
          url: ep.url,
          ...(ep.payload ? { payload: ep.payload } : {}),
        });
        expect(unauthRes.statusCode).toBe(401);

        const nonAdminRes = await app.inject({
          method: ep.method,
          url: ep.url,
          headers: { authorization: `Bearer ${userToken}` },
          ...(ep.payload ? { payload: ep.payload } : {}),
        });
        expect(nonAdminRes.statusCode).toBe(403);
      }
    });
  });

  describe('2. Asset Management', () => {
    it('creates, searches, edits, activates, suspends, and retires assets while locking precision after use', async () => {
      // Create asset
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: testAssetSymbol,
          name: 'QA Test Asset',
          decimals: 8,
          description: 'Simulated test asset',
          status: 'ACTIVE',
        },
      });
      expect(createRes.statusCode).toBe(201);
      expect(createRes.json().asset.symbol).toBe(testAssetSymbol);

      // Duplicate symbol rejected
      const dupRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: testAssetSymbol,
          name: 'Duplicate',
          decimals: 8,
        },
      });
      expect(dupRes.statusCode).toBe(422);
      expect(dupRes.json().error.code).toBe('ASSET_ALREADY_EXISTS');

      // Invalid precision rejected
      const badPrecRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: 'BADP',
          name: 'Bad Precision',
          decimals: 25,
        },
      });
      expect(badPrecRes.statusCode).toBe(400);

      // Search & filter
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/assets?search=${testAssetSymbol}&status=ACTIVE`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().assets.some((a: { symbol: string }) => a.symbol === testAssetSymbol)).toBe(true);

      // Unused asset allows precision edit, then suspend/activate/retire lifecycle
      await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { symbol: unusedAssetSymbol, name: 'Unused Token', decimals: 6 },
      });

      const editUnused = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/assets/${unusedAssetSymbol}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { name: 'Unused Token v2', decimals: 8 },
      });
      expect(editUnused.statusCode).toBe(200);
      expect(editUnused.json().asset.decimals).toBe(8);

      const suspendRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${unusedAssetSymbol}/suspend`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(suspendRes.statusCode).toBe(200);
      expect(suspendRes.json().asset.status).toBe('SUSPENDED');

      const activateRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${unusedAssetSymbol}/activate`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(activateRes.statusCode).toBe(200);
      expect(activateRes.json().asset.status).toBe('ACTIVE');

      const retireRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${unusedAssetSymbol}/retire`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(retireRes.statusCode).toBe(200);
      expect(retireRes.json().asset.status).toBe('RETIRED');

      // Retired asset row remains preserved in Postgres
      const retiredRow = await app.prisma.asset.findUnique({ where: { symbol: unusedAssetSymbol } });
      expect(retiredRow?.status).toBe('RETIRED');
      expect(retiredRow?.isActive).toBe(false);

      // Audit logs created
      const assetAudits = await app.prisma.auditLog.findMany({
        where: { actorId: adminId, action: { in: ['CREATE_ASSET', 'RETIRE_ASSET'] } },
      });
      expect(assetAudits.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('3. Market Management & Synchronization', () => {
    it('validates pair rules, blocks DRAFT orders, handles engine sync failure, activates, and allows cancel during HALT', async () => {
      // Same base & quote rejected
      const sameRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: 'USDT_USDT',
          baseAsset: 'USDT',
          quoteAsset: 'USDT',
          tickSize: '1000000',
          lotSize: '1000000',
          minNotional: '500000000',
        },
      });
      expect(sameRes.statusCode).toBe(422);

      // Unknown asset rejected
      const unknownAssetRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: 'NOPE_USDT',
          baseAsset: 'NOPE',
          quoteAsset: 'USDT',
          tickSize: '1000000',
          lotSize: '1000000',
          minNotional: '500000000',
        },
      });
      expect(unknownAssetRes.statusCode).toBe(400);
      expect(unknownAssetRes.json().error.code).toBe('INVALID_ASSET');

      // Zero tick/lot rejected
      const badTickRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: testMarketSymbol,
          baseAsset: testAssetSymbol,
          quoteAsset: 'USDT',
          tickSize: '0',
          lotSize: '1000000',
          minNotional: '500000000',
        },
      });
      expect(badTickRes.statusCode).toBe(422);

      // Create DRAFT market
      const draftRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: testMarketSymbol,
          baseAsset: testAssetSymbol,
          quoteAsset: 'USDT',
          tickSize: '1000000',
          lotSize: '1000000',
          minQty: '10000000',
          maxQty: '10000000000',
          minNotional: '500000000',
          status: 'DRAFT',
        },
      });
      expect(draftRes.statusCode).toBe(201);
      expect(draftRes.json().market.status).toBe('DRAFT');

      // Duplicate pair rejected
      const dupMarketRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          symbol: `${testAssetSymbol}_USDT2`,
          baseAsset: testAssetSymbol,
          quoteAsset: 'USDT',
          tickSize: '1000000',
          lotSize: '1000000',
          minNotional: '500000000',
        },
      });
      expect(dupMarketRes.statusCode).toBe(422);

      // DRAFT market cannot accept orders
      const draftOrderRes = await app.inject({
        method: 'POST',
        url: '/api/v1/order',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          market: testMarketSymbol,
          side: Side.BUY,
          type: OrderType.LIMIT,
          price: '100000000',
          quantity: '100000000',
        },
      });
      expect(draftOrderRes.statusCode).toBe(422);

      // Activation fails cleanly when engine is unavailable (does NOT falsely mark ACTIVE)
      const sendSpy = vi.spyOn(client, 'send').mockRejectedValueOnce(new Error('Engine offline'));
      const failActRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/markets/${testMarketSymbol}/activate`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(failActRes.statusCode).toBe(503);
      expect(failActRes.json().error.code).toBe('ENGINE_SYNC_FAILED');
      sendSpy.mockRestore();

      const stillDraft = await app.prisma.market.findUnique({ where: { symbol: testMarketSymbol } });
      expect(stillDraft?.status).toBe('DRAFT');

      // Successful activation after engine sync
      const actRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/markets/${testMarketSymbol}/activate`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(actRes.statusCode).toBe(200);
      expect(actRes.json().market.status).toBe('ACTIVE');
      expect(runner.getState().markets.get(testMarketSymbol)?.config.status).toBe('ACTIVE');
    });
  });

  describe('4. User Asset Funding (ADMIN_CREDIT) — Critical E2E & Ledger Tests', () => {
    it('credits user via Engine + EventProjector, enforces precision/validation, prevents replay/concurrent double-credits, and handles engine failure safely', async () => {
      const idemKey = `fund-e2e-${suffix}`;
      const creditAmount = '1000000000000'; // 10,000 USDT (1e8 scale, valid for 6-decimal USDT)

      // 1. Valid funding request
      const fundRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: 'USDT',
          amount: creditAmount,
          reason: 'QA Demo Funding Allocation',
          idempotencyKey: idemKey,
        },
      });
      expect(fundRes.statusCode).toBe(201);
      const fundBody = fundRes.json();
      expect(fundBody.idempotentReplay).toBe(false);
      expect(fundBody.credit.adminId).toBe(adminId);
      expect(fundBody.credit.userId).toBe(normalUserId);
      expect(fundBody.credit.amount).toBe(creditAmount);
      expect(fundBody.balance.available).toBe(creditAmount);

      // Verify engine authoritative balance
      const engineBal = runner.getState().balanceManager.get(normalUserId, 'USDT');
      expect(engineBal.available).toBe(BigInt(creditAmount));

      // Project engine events from Redis stream into Postgres via EventProjector
      const rawEntries = (await redis.xrange(streamEvt, '-', '+')) as [string, string[]][];
      const adminCreditEvents = rawEntries
        .map(([, fields]) => {
          const idx = fields.indexOf('event');
          return idx !== -1 ? JSON.parse(fields[idx + 1]!) : null;
        })
        .filter((ev) => ev && ev.type === 'BALANCE_UPDATED' && ev.data?.reason === 'ADMIN_CREDIT');

      expect(adminCreditEvents.length).toBeGreaterThanOrEqual(1);

      const projector = new EventProjector();
      await projector.init(app.prisma);
      await app.prisma.$transaction(async (tx) => {
        await projector.projectBatch(tx, adminCreditEvents);
      });

      // Verify LedgerEntry in Postgres
      const ledgerRows = await app.prisma.ledgerEntry.findMany({
        where: { userId: normalUserId, asset: 'USDT', reason: 'ADMIN_CREDIT' },
      });
      expect(ledgerRows).toHaveLength(1);
      expect(ledgerRows[0]!.delta).toBe(BigInt(creditAmount));
      expect(ledgerRows[0]!.refId).toBe(fundBody.credit.id);

      // Verify AuditLog
      const auditRow = await app.prisma.auditLog.findFirst({
        where: { actorId: adminId, action: 'ADMIN_CREDIT' },
        orderBy: { createdAt: 'desc' },
      });
      expect(auditRow).toBeDefined();
      expect((auditRow!.meta as Record<string, unknown>).refId).toBe(fundBody.credit.id);

      // 2. Replay same idempotencyKey -> returns 200 idempotentReplay without crediting twice
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: 'USDT',
          amount: creditAmount,
          reason: 'QA Demo Funding Allocation',
          idempotencyKey: idemKey,
        },
      });
      expect(replayRes.statusCode).toBe(200);
      expect(replayRes.json().idempotentReplay).toBe(true);
      expect(runner.getState().balanceManager.get(normalUserId, 'USDT').available).toBe(BigInt(creditAmount));

      // 3. Concurrent identical requests with a fresh idempotencyKey -> credited EXACTLY once
      const concKey = `fund-conc-${suffix}`;
      const concAmount = '50000000000'; // 500 USDT
      const [c1, c2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/funding',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            userId: normalUserId,
            asset: 'USDT',
            amount: concAmount,
            reason: 'Concurrent retry test',
            idempotencyKey: concKey,
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/funding',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            userId: normalUserId,
            asset: 'USDT',
            amount: concAmount,
            reason: 'Concurrent retry test',
            idempotencyKey: concKey,
          },
        }),
      ]);
      const concCodes = [c1.statusCode, c2.statusCode].sort((a, b) => a - b);
      expect(concCodes[0]).toBe(201);
      expect([200, 409]).toContain(concCodes[1]);
      expect(runner.getState().balanceManager.get(normalUserId, 'USDT').available).toBe(
        BigInt(creditAmount) + BigInt(concAmount)
      );

      // 4. Excessive decimal precision rejected (USDT has 6 decimals, so '1' in 1e8 scale is invalid)
      const precErrRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: 'USDT',
          amount: '1',
          reason: 'Precision test',
          idempotencyKey: randomUUID(),
        },
      });
      expect(precErrRes.statusCode).toBe(422);
      expect(precErrRes.json().error.code).toBe('INVALID_PRECISION');

      // 5. Zero / negative / unknown user / retired asset rejected
      const zeroRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: 'USDT',
          amount: '0',
          reason: 'Zero test',
          idempotencyKey: randomUUID(),
        },
      });
      expect(zeroRes.statusCode).toBe(400);

      const unknownUserRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: 'non-existent-user',
          asset: 'USDT',
          amount: '100000000',
          reason: 'Unknown user test',
          idempotencyKey: randomUUID(),
        },
      });
      expect(unknownUserRes.statusCode).toBe(404);

      const retiredAssetRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: unusedAssetSymbol,
          amount: '100000000',
          reason: 'Retired asset test',
          idempotencyKey: randomUUID(),
        },
      });
      expect(retiredAssetRes.statusCode).toBe(422);
      expect(retiredAssetRes.json().error.code).toBe('ASSET_NOT_ACTIVE');

      // 6. Precision change on USDT now locked because it has been used
      const lockPrecRes = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/assets/USDT',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { decimals: 8 },
      });
      expect(lockPrecRes.statusCode).toBe(422);
      expect(lockPrecRes.json().error.code).toBe('ASSET_PRECISION_LOCKED');

      // 7. Engine failure during funding leaves no untracked balance mutation
      const balBeforeFail = runner.getState().balanceManager.get(normalUserId, 'USDT').available;
      const failKey = `fund-fail-${suffix}`;
      const sendFailSpy = vi.spyOn(client, 'send').mockRejectedValueOnce(new Error('Redis timeout'));
      const failFundRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          userId: normalUserId,
          asset: 'USDT',
          amount: '100000000',
          reason: 'Engine failure test',
          idempotencyKey: failKey,
        },
      });
      expect(failFundRes.statusCode).toBe(503);
      sendFailSpy.mockRestore();
      expect(runner.getState().balanceManager.get(normalUserId, 'USDT').available).toBe(balBeforeFail);
      const failedRow = await app.prisma.adminCredit.findUnique({ where: { idempotencyKey: failKey } });
      expect(failedRow?.status).toBe('FAILED');

      // 8. Market halt with open order: open order still cancellable, new orders blocked
      const openOrderRes = await app.inject({
        method: 'POST',
        url: '/api/v1/order',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          market: 'SOL_USDT',
          side: Side.BUY,
          type: OrderType.LIMIT,
          price: '10000000000',
          quantity: '100000000',
        },
      });
      expect(openOrderRes.statusCode).toBe(201);
      const openOrderId = openOrderRes.json().orderId;

      const haltRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets/SOL_USDT/halt',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(haltRes.statusCode).toBe(200);

      const blockedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/order',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          market: 'SOL_USDT',
          side: Side.BUY,
          type: OrderType.LIMIT,
          price: '10000000000',
          quantity: '100000000',
        },
      });
      expect(blockedRes.statusCode).toBe(422);

      const cancelDuringHaltRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/order/${openOrderId}`,
        headers: { authorization: `Bearer ${userToken}` },
      });
      expect(cancelDuringHaltRes.statusCode).toBe(200);

      // Resume SOL_USDT back to ACTIVE
      await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets/SOL_USDT/resume',
        headers: { authorization: `Bearer ${adminToken}` },
      });

      // 9. Funding history & user search endpoints
      const usersRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/users?search=${normalUserId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(usersRes.statusCode).toBe(200);
      expect(usersRes.json().users[0].id).toBe(normalUserId);

      const histRes = await app.inject({
        method: 'GET',
        url: `/api/v1/admin/funding?userId=${normalUserId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(histRes.statusCode).toBe(200);
      expect(histRes.json().credits.length).toBeGreaterThanOrEqual(2);
    });
  });
});
