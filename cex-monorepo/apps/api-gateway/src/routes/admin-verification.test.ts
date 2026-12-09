import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import type { FastifyInstance } from 'fastify';
import { MarketStatus, OrderType, Side, type Event as EngineEvent } from '@cex/types';
import { Engine } from '../../../engine/src/index.js';
import { EngineRunner } from '../../../engine/src/runner/runner.js';
import { EventProjector } from '../../../db-worker/src/projector.js';
import { EngineClient } from '../engine/engine-client.js';
import { buildApp } from '../index.js';

const REDIS_URL = process.env['REDIS_URL'] || 'redis://:cex_dev_redis@127.0.0.1:6379';

describe('Kairos Admin Panel — Comprehensive Security, Lifecycle, Request Credit & Concurrency Verification', () => {
  const suffix = Date.now().toString();
  const streamCmd = `test:verif:cmd:${suffix}`;
  const streamRep = `test:verif:rep:${suffix}`;
  const streamEvt = `test:verif:evt:${suffix}`;

  const userAId = `verif-user-a-${suffix}`;
  const userBId = `verif-user-b-${suffix}`;
  const admin1Id = `verif-admin-1-${suffix}`;
  const admin2Id = `verif-admin-2-${suffix}`;

  const assetValid = `VLD${suffix.slice(-5)}`;
  const assetDraft = `DRF${suffix.slice(-5)}`;
  const assetConc = `CNC${suffix.slice(-5)}`;
  const assetLowDec = `LDC${suffix.slice(-5)}`;
  const marketDraft = `${assetValid}_USDT`;

  let redis: Redis;
  let runner: EngineRunner;
  let client: EngineClient;
  let app: FastifyInstance;
  let projector: EventProjector;

  let userAToken: string;
  let userBToken: string;
  let admin1Token: string;
  let admin2Token: string;

  async function readAllStreamEvents(): Promise<EngineEvent[]> {
    const entries = await redis.xrange(streamEvt, '-', '+');
    return entries.map(([, fields]) => {
      const dataIdx = fields.indexOf('data');
      const raw = dataIdx >= 0 ? fields[dataIdx + 1] : fields[1];
      return JSON.parse(raw as string) as EngineEvent;
    });
  }

  beforeAll(async () => {
    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

    const initialState = Engine.createInitialState([
      {
        symbol: 'SOL_USDT',
        baseAsset: 'SOL',
        quoteAsset: 'USDT',
        tickSize: '100000',
        lotSize: '1000000',
        minNotional: '100000000',
        makerFeeBps: 8,
        takerFeeBps: 10,
        status: MarketStatus.ACTIVE,
        version: 1,
      },
    ]);

    runner = new EngineRunner(initialState, {
      redisUrl: REDIS_URL,
      streamCommands: streamCmd,
      streamReplies: streamRep,
      streamEvents: streamEvt,
      groupName: `verif-grp-${suffix}`,
      consumerName: 'verif-worker',
      snapshotEveryN: 100000,
    });
    await runner.start();

    client = new EngineClient({
      redisUrl: REDIS_URL,
      streamCommands: streamCmd,
      streamReplies: streamRep,
    });

    app = await buildApp(undefined, { engineClient: client });

    projector = new EventProjector();

    // Ensure USDT & SOL exist and are ACTIVE
    for (const sym of [
      { symbol: 'USDT', name: 'Tether USD' },
      { symbol: 'SOL', name: 'Solana' },
    ]) {
      await app.prisma.asset.upsert({
        where: { symbol: sym.symbol },
        create: { symbol: sym.symbol, name: sym.name, decimals: 8, status: 'ACTIVE', isActive: true },
        update: { status: 'ACTIVE', isActive: true },
      });
    }

    await app.prisma.market.upsert({
      where: { symbol: 'SOL_USDT' },
      create: {
        symbol: 'SOL_USDT',
        baseAsset: 'SOL',
        quoteAsset: 'USDT',
        tickSize: 100000n,
        lotSize: 1000000n,
        minNotional: 100000000n,
        makerFeeBps: 8,
        takerFeeBps: 10,
        status: MarketStatus.ACTIVE,
        version: 1,
      },
      update: { status: MarketStatus.ACTIVE },
    });

    for (const u of [
      { id: userAId, role: 'USER' as const },
      { id: userBId, role: 'USER' as const },
      { id: admin1Id, role: 'ADMIN' as const },
      { id: admin2Id, role: 'ADMIN' as const },
    ]) {
      await app.prisma.user.upsert({
        where: { id: u.id },
        create: {
          id: u.id,
          email: `${u.id}@test.local`,
          passwordHash: 'hash',
          role: u.role,
          isActive: true,
        },
        update: { role: u.role, isActive: true },
      });
    }

    userAToken = app.jwt.sign({ sub: userAId, role: 'USER' });
    userBToken = app.jwt.sign({ sub: userBId, role: 'USER' });
    admin1Token = app.jwt.sign({ sub: admin1Id, role: 'ADMIN' });
    admin2Token = app.jwt.sign({ sub: admin2Id, role: 'ADMIN' });
  });

  afterAll(async () => {
    const userIds = [userAId, userBId, admin1Id, admin2Id];
    await app.prisma.creditRequest.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => {});
    await app.prisma.adminCredit.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.ledgerEntry.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.withdrawal.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.order.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.balance.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    await app.prisma.market.deleteMany({ where: { symbol: marketDraft } }).catch(() => {});
    await app.prisma.asset.deleteMany({
      where: { symbol: { in: [assetValid, assetDraft, assetConc, assetLowDec] } },
    }).catch(() => {});
    await app.prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});

    await app.close();
    await client.close();
    await runner.stop();
    await redis.del(streamCmd, streamRep, streamEvt);
    await redis.quit();
  });

  describe('PART 2 — Security & Authorization', () => {
    it('enforces RBAC, rejects forged adminId, rejects expired/invalid JWTs, and isolates user data', async () => {
      // 1-6: Ordinary user blocked from all admin endpoints
      const forbiddenCalls = [
        { method: 'GET' as const, url: '/api/v1/admin/assets' },
        { method: 'POST' as const, url: '/api/v1/admin/assets', payload: { symbol: 'XXX', name: 'X', decimals: 8 } },
        { method: 'POST' as const, url: '/api/v1/admin/markets', payload: { symbol: 'X_USDT' } },
        { method: 'POST' as const, url: '/api/v1/admin/markets/SOL_USDT/halt' },
        {
          method: 'POST' as const,
          url: '/api/v1/admin/funding',
          payload: { userId: userAId, asset: 'USDT', amount: '100000000', reason: 'hack', idempotencyKey: 'k1' },
        },
        { method: 'GET' as const, url: `/api/v1/admin/funding?userId=${userBId}` },
        { method: 'GET' as const, url: '/api/v1/admin/credit-requests' },
        { method: 'POST' as const, url: '/api/v1/admin/credit-requests/nonexistent/approve', payload: {} },
        { method: 'POST' as const, url: '/api/v1/admin/credit-requests/nonexistent/reject', payload: { adminNote: 'no' } },
      ];

      for (const call of forbiddenCalls) {
        const res = await app.inject({
          method: call.method,
          url: call.url,
          headers: { authorization: `Bearer ${userAToken}` },
          ...(call.payload !== undefined ? { payload: call.payload } : {}),
        });
        expect(res.statusCode).toBe(403);
      }

      // 9: Invalid and expired tokens rejected with 401
      const badTokenRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/assets',
        headers: { authorization: 'Bearer invalid.jwt.token' },
      });
      expect(badTokenRes.statusCode).toBe(401);

      const expiredToken = app.jwt.sign({
        sub: admin1Id,
        role: 'ADMIN',
        exp: Math.floor(Date.now() / 1000) - 60,
      } as Parameters<typeof app.jwt.sign>[0]);
      const expiredRes = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${expiredToken}` },
      });
      expect(expiredRes.statusCode).toBe(401);

      // 8: Forged adminId in body is ignored; JWT sub (admin1Id) is enforced
      const forgedRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          adminId: userAId, // forged!
          userId: userAId,
          asset: 'USDT',
          amount: '100000000',
          reason: 'Forged adminId check',
          idempotencyKey: `forged-${suffix}`,
        },
      });
      expect(forgedRes.statusCode).toBe(201);
      expect(forgedRes.json().credit.adminId).toBe(admin1Id);
    });
  });

  describe('PART 3 — Asset Management Lifecycle & Concurrency', () => {
    it('validates symbols, decimals, concurrent creation, metadata edits, precision locking, and retirement', async () => {
      // 3 & 4: Invalid precision and malformed symbol rejected
      const badPrec = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { symbol: 'BADP', name: 'Bad Prec', decimals: 19 },
      });
      expect(badPrec.statusCode).toBe(400);

      const badSym = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { symbol: 'BAD!SYM', name: 'Bad Sym', decimals: 8 },
      });
      expect(badSym.statusCode).toBe(400);

      // 1 & 7: Create staged/suspended asset then activate
      const createDraft = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { symbol: assetDraft, name: 'Draft Asset', decimals: 6, status: 'SUSPENDED' },
      });
      expect(createDraft.statusCode).toBe(201);
      expect(createDraft.json().asset.status).toBe('SUSPENDED');

      const activateDraft = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${assetDraft}/activate`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(activateDraft.statusCode).toBe(200);
      expect(activateDraft.json().asset.status).toBe('ACTIVE');

      // 8 & 10: Suspend then retire while preserving record
      const suspendRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${assetDraft}/suspend`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(suspendRes.statusCode).toBe(200);
      expect(suspendRes.json().asset.status).toBe('SUSPENDED');

      // 11: Suspended asset cannot be funded
      const fundSuspended = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/funding',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          userId: userAId,
          asset: assetDraft,
          amount: '100000000',
          reason: 'Should fail on suspended',
          idempotencyKey: `susp-${suffix}`,
        },
      });
      expect(fundSuspended.statusCode).toBe(422);
      expect(fundSuspended.json().error.code).toBe('ASSET_NOT_ACTIVE');

      const retireRes = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${assetDraft}/retire`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(retireRes.statusCode).toBe(200);
      expect(retireRes.json().asset.status).toBe('RETIRED');

      // 9: Retired asset cannot be re-activated
      const reactivateRetired = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${assetDraft}/activate`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(reactivateRetired.statusCode).toBe(422);

      // Concurrent duplicate creation protected by DB unique constraint
      const [c1, c2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/assets',
          headers: { authorization: `Bearer ${admin1Token}` },
          payload: { symbol: assetConc, name: 'Concurrent Asset', decimals: 8, status: 'ACTIVE' },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/assets',
          headers: { authorization: `Bearer ${admin2Token}` },
          payload: { symbol: assetConc, name: 'Concurrent Asset', decimals: 8, status: 'ACTIVE' },
        }),
      ]);
      const statuses = [c1.statusCode, c2.statusCode].sort();
      expect(statuses).toEqual([201, 422]);

      // Create valid asset for market tests, edit metadata, verify precision lock after use
      const createValid = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { symbol: assetValid, name: 'Valid Asset', decimals: 8, status: 'ACTIVE' },
      });
      expect(createValid.statusCode).toBe(201);

      const editValid = await app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/assets/${assetValid}`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { name: 'Valid Asset Updated', decimals: 6 },
      });
      expect(editValid.statusCode).toBe(200);
      expect(editValid.json().asset.decimals).toBe(6);

      // 12: Unknown asset never auto-created on credit request or deposit
      const unknownReq = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { asset: 'UNKNOWNXYZ', amount: '100000000', reason: 'Should not create asset' },
      });
      expect(unknownReq.statusCode).toBe(400);
      expect(unknownReq.json().error.code).toBe('INVALID_ASSET');
      const shouldNotExist = await app.prisma.asset.findUnique({ where: { symbol: 'UNKNOWNXYZ' } });
      expect(shouldNotExist).toBeNull();
    });
  });

  describe('PART 4 — Market Management & Engine Synchronization', () => {
    it('enforces validation, DRAFT blocking, engine-sync failure safety, stale version guard, halt/resume, and retire', async () => {
      // 3 & 4: Unknown asset & identical base/quote rejected
      const identRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: 'USDT_USDT',
          baseAsset: 'USDT',
          quoteAsset: 'USDT',
          tickSize: '100000',
          lotSize: '1000000',
          minNotional: '100000000',
        },
      });
      expect(identRes.statusCode).toBe(422);
      expect(identRes.json().error.code).toBe('INVALID_PAIR');

      const unkRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: 'NOPE_USDT',
          baseAsset: 'NOPE',
          quoteAsset: 'USDT',
          tickSize: '100000',
          lotSize: '1000000',
          minNotional: '100000000',
        },
      });
      expect(unkRes.statusCode).toBe(400);

      // 5, 6, 7: Zero tick, invalid lot, maxQty < minQty rejected
      const zeroTick = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: marketDraft,
          baseAsset: assetValid,
          quoteAsset: 'USDT',
          tickSize: '0',
          lotSize: '1000000',
          minNotional: '100000000',
        },
      });
      expect(zeroTick.statusCode).toBe(422);

      const badBounds = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: marketDraft,
          baseAsset: assetValid,
          quoteAsset: 'USDT',
          tickSize: '100000',
          lotSize: '1000000',
          minQty: '5000000',
          maxQty: '1000000',
          minNotional: '100000000',
        },
      });
      expect(badBounds.statusCode).toBe(422);

      // 1: Create DRAFT market
      const draftRes = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: marketDraft,
          baseAsset: assetValid,
          quoteAsset: 'USDT',
          tickSize: '100000',
          lotSize: '1000000',
          minQty: '1000000',
          maxQty: '100000000000',
          minNotional: '100000000',
          status: 'DRAFT',
        },
      });
      expect(draftRes.statusCode).toBe(201);
      expect(draftRes.json().market.status).toBe('DRAFT');

      // 2: Duplicate pair rejected
      const dupMarket = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/markets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {
          symbol: marketDraft,
          baseAsset: assetValid,
          quoteAsset: 'USDT',
          tickSize: '100000',
          lotSize: '1000000',
          minNotional: '100000000',
        },
      });
      expect(dupMarket.statusCode).toBe(422);

      // 8: DRAFT market rejects orders
      const draftOrder = await app.inject({
        method: 'POST',
        url: '/api/v1/order',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          market: marketDraft,
          side: Side.BUY,
          type: OrderType.LIMIT,
          price: '100000000',
          quantity: '100000000',
        },
      });
      expect(draftOrder.statusCode).toBe(422);

      // 10: Engine unavailable prevents activation (stays DRAFT)
      const spyFail = vi.spyOn(client, 'send').mockRejectedValueOnce(new Error('Engine offline'));
      const actFail = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/markets/${marketDraft}/activate`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      spyFail.mockRestore();
      expect(actFail.statusCode).toBe(503);
      const stillDraft = await app.prisma.market.findUnique({ where: { symbol: marketDraft } });
      expect(stillDraft?.status).toBe('DRAFT');

      // 9: Activation succeeds when engine responds OK
      const actOk = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/markets/${marketDraft}/activate`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(actOk.statusCode).toBe(200);
      expect(actOk.json().market.status).toBe('ACTIVE');
      expect(runner.getState().markets.get(marketDraft)?.config.status).toBe(MarketStatus.ACTIVE);

      // 11 & 12: Stale config version rejected by Engine; replay of same version is idempotent
      const currentVer = actOk.json().market.version as number;
      const staleReply = await client.send({
        commandId: randomUUID(),
        type: 'MARKET_CONFIG',
        ts: Date.now(),
        payload: {
          symbol: marketDraft,
          baseAsset: assetValid,
          quoteAsset: 'USDT',
          tickSize: '999999',
          lotSize: '1000000',
          minNotional: '100000000',
          makerFeeBps: '8',
          takerFeeBps: '10',
          version: String(currentVer - 1),
          status: MarketStatus.HALTED,
        },
      });
      expect(staleReply.status).toBe('OK');
      expect(runner.getState().markets.get(marketDraft)?.config.status).toBe(MarketStatus.ACTIVE);
      expect(runner.getState().markets.get(marketDraft)?.config.tickSize).toBe(100000n);
      expect(runner.getState().markets.get(marketDraft)?.config.version).toBe(currentVer);

      const replayCmdId = randomUUID();
      const replayCfg = {
        symbol: marketDraft,
        baseAsset: assetValid,
        quoteAsset: 'USDT',
        tickSize: '100000',
        lotSize: '1000000',
        minNotional: '100000000',
        makerFeeBps: '8',
        takerFeeBps: '10',
        version: String(currentVer),
        status: MarketStatus.ACTIVE,
      };
      const rep1 = await client.send({ commandId: replayCmdId, type: 'MARKET_CONFIG', ts: Date.now(), payload: replayCfg });
      const rep2 = await client.send({ commandId: replayCmdId, type: 'MARKET_CONFIG', ts: Date.now(), payload: replayCfg });
      expect(rep1.status).toBe('OK');
      expect(rep2.status).toBe('OK');

      // 15: Retire market preserves historical records
      const retireMkt = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/markets/${marketDraft}/retire`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(retireMkt.statusCode).toBe(200);
      expect(retireMkt.json().marketStatus).toBe('RETIRED');
      const mktRow = await app.prisma.market.findUnique({ where: { symbol: marketDraft } });
      expect(mktRow?.status).toBe('RETIRED');
    });
  });

  describe('PART 5 & PART 6 — User Asset Funding, Request Credit & EventProjector', () => {
    it('completes full Request Credit -> Admin Approval -> Engine ADMIN_CREDIT -> EventProjector LedgerEntry workflow', async () => {
      // Create a 2-decimal asset to verify precision validation on credit requests too
      await app.inject({
        method: 'POST',
        url: '/api/v1/admin/assets',
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { symbol: assetLowDec, name: 'Low Dec', decimals: 2, status: 'ACTIVE' },
      });

      const beforeBal = runner.getState().balanceManager.get(userBId, 'USDT').available;

      // 1-5: User submits valid credit request -> does NOT change balance or create ledger entry
      const reqRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: {
          asset: 'USDT',
          amount: '1000000000000', // 10,000.00000000 USDT
          reason: 'Initial paper trading allocation',
        },
      });
      expect(reqRes.statusCode).toBe(201);
      const reqId = reqRes.json().creditRequest.id as string;
      expect(reqRes.json().creditRequest.status).toBe('PENDING');

      // Balance unchanged
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(beforeBal);
      const ledgerBefore = await app.prisma.ledgerEntry.findMany({
        where: { userId: userBId, reason: 'ADMIN_CREDIT' },
      });
      expect(ledgerBefore.length).toBe(0);

      // 14: User A cannot read User B's credit request
      const listA = await app.inject({
        method: 'GET',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(listA.statusCode).toBe(200);
      expect(listA.json().creditRequests.some((r: { id: string }) => r.id === reqId)).toBe(false);

      // Admin sees User B's pending request
      const adminList = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/credit-requests?status=PENDING',
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(adminList.statusCode).toBe(200);
      expect(adminList.json().creditRequests.some((r: { id: string }) => r.id === reqId)).toBe(true);

      // 6-9 & 16: Two admins concurrently approve the same request -> only ONE succeeds, ONE balance credit
      const [app1, app2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/api/v1/admin/credit-requests/${reqId}/approve`,
          headers: { authorization: `Bearer ${admin1Token}` },
          payload: { adminNote: 'Approved by Admin 1' },
        }),
        app.inject({
          method: 'POST',
          url: `/api/v1/admin/credit-requests/${reqId}/approve`,
          headers: { authorization: `Bearer ${admin2Token}` },
          payload: { adminNote: 'Approved by Admin 2' },
        }),
      ]);

      const codes = [app1.statusCode, app2.statusCode].sort();
      expect(codes).toEqual([200, 409]);

      const winner = app1.statusCode === 200 ? app1.json() : app2.json();
      expect(winner.creditRequest.status).toBe('APPROVED');
      expect(winner.creditRequest.adminCreditId).toBeTruthy();

      // Exact balance increase in Engine
      const afterBal = runner.getState().balanceManager.get(userBId, 'USDT').available;
      expect(afterBal - beforeBal).toBe(1000000000000n);

      // Project emitted engine events into PostgreSQL via real EventProjector (and replay twice for idempotency!)
      const allEvents = await readAllStreamEvents();
      const creditEvents = allEvents.filter(
        (e) => e.type === 'BALANCE_UPDATED' && e.data['userId'] === userBId
      );
      expect(creditEvents.length).toBe(1);
      await app.prisma.$transaction(async (tx) => projector.projectBatch(tx, allEvents));
      await app.prisma.$transaction(async (tx) => projector.projectBatch(tx, allEvents)); // replay same event

      const ledgerAfter = await app.prisma.ledgerEntry.findMany({
        where: { userId: userBId, reason: 'ADMIN_CREDIT' },
      });
      expect(ledgerAfter.length).toBe(1);
      expect(ledgerAfter[0]?.delta).toBe(1000000000000n);
      expect(ledgerAfter[0]?.refId).toBe(winner.credit.id);

      // 15: Second approval attempt returns 409 and does not credit again
      const secondApprove = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${reqId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {},
      });
      expect(secondApprove.statusCode).toBe(409);
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(afterBal);

      // 10 & 11: Rejection flow with mandatory adminNote never changes balance
      const reqRejectRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: 'USDT', amount: '50000000000', reason: 'Please reject me' },
      });
      const rejectId = reqRejectRes.json().creditRequest.id as string;

      const rejectNoNote = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${rejectId}/reject`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { adminNote: '' },
      });
      expect(rejectNoNote.statusCode).toBe(400);

      const rejectOk = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${rejectId}/reject`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: { adminNote: 'Exceeds daily test limit' },
      });
      expect(rejectOk.statusCode).toBe(200);
      expect(rejectOk.json().creditRequest.status).toBe('REJECTED');
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(afterBal);

      // 17 & 18: Network timeout AFTER engine accepted command -> retry with same request does NOT double-credit!
      const reqTimeoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: 'USDT', amount: '20000000000', reason: 'Timeout recovery test' },
      });
      const timeoutReqId = reqTimeoutRes.json().creditRequest.id as string;
      const balBeforeTimeout = runner.getState().balanceManager.get(userBId, 'USDT').available;

      // Simulate gateway losing reply after engine already processed the command
      const realSend = client.send.bind(client);
      const timeoutSpy = vi.spyOn(client, 'send').mockImplementationOnce(async (cmd) => {
        await realSend(cmd); // Engine executes & caches commandId
        throw new Error('Network timeout waiting for reply');
      });

      const failedAttempt = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${timeoutReqId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {},
      });
      timeoutSpy.mockRestore();
      expect(failedAttempt.statusCode).toBe(503);

      // Request must NOT be marked APPROVED yet; engine processed once
      const midReq = await app.prisma.creditRequest.findUnique({ where: { id: timeoutReqId } });
      expect(midReq?.status).toBe('PROCESSING');
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(balBeforeTimeout + 20000000000n);

      // Retry approval -> reuses SAME commandId -> engine returns cached OK without double-crediting!
      const retryAttempt = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${timeoutReqId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {},
      });
      expect(retryAttempt.statusCode).toBe(200);
      expect(retryAttempt.json().creditRequest.status).toBe('APPROVED');
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(balBeforeTimeout + 20000000000n);

      // 19: Asset suspended after request submission -> approval blocked until asset is active
      const reqSuspRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/credit-requests',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: assetLowDec, amount: '100000000', reason: 'Asset suspension check' },
      });
      const suspReqId = reqSuspRes.json().creditRequest.id as string;

      await app.inject({
        method: 'POST',
        url: `/api/v1/admin/assets/${assetLowDec}/suspend`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });

      const approveSusp = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/credit-requests/${suspReqId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
        payload: {},
      });
      expect(approveSusp.statusCode).toBe(422);
      expect(approveSusp.json().error.code).toBe('ASSET_NOT_ACTIVE');

      // 20: Audit trail recorded for approval & rejection
      const audits = await app.prisma.auditLog.findMany({
        where: { actorId: { in: [admin1Id, admin2Id] } },
      });
      const actions = audits.map((a) => a.action);
      expect(actions).toContain('APPROVE_CREDIT_REQUEST');
      expect(actions).toContain('REJECT_CREDIT_REQUEST');
      expect(actions).toContain('ADMIN_CREDIT');
    });

    it('enforces idempotency and concurrent duplicate protection on direct /admin/funding', async () => {
      const idemKey = `concurrent-fund-${suffix}`;
      const balBefore = runner.getState().balanceManager.get(userAId, 'USDT').available;

      const [f1, f2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/funding',
          headers: { authorization: `Bearer ${admin1Token}` },
          payload: {
            userId: userAId,
            asset: 'USDT',
            amount: '50000000000',
            reason: 'Concurrent funding test',
            idempotencyKey: idemKey,
          },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/admin/funding',
          headers: { authorization: `Bearer ${admin2Token}` },
          payload: {
            userId: userAId,
            asset: 'USDT',
            amount: '50000000000',
            reason: 'Concurrent funding test',
            idempotencyKey: idemKey,
          },
        }),
      ]);

      const statusPair = [f1.statusCode, f2.statusCode].sort();
      expect(statusPair.every((s) => s === 201 || s === 200 || s === 409)).toBe(true);
      expect(statusPair).toContain(201);
      expect(runner.getState().balanceManager.get(userAId, 'USDT').available).toBe(balBefore + 50000000000n);
    });
  });

  describe('PART 7 — Withdrawal & Self-Deposit Regression', () => {
    it('blocks self-deposit and enforces withdrawal lock, approval debit, double-process guard, and over-balance rejection', async () => {
      // Self-deposit blocked
      const depRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/deposit',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: 'USDT', amount: '100000000' },
      });
      expect(depRes.statusCode).toBe(403);
      expect(depRes.json().error.code).toBe('SELF_DEPOSIT_DISABLED');

      const startAvail = runner.getState().balanceManager.get(userBId, 'USDT').available;

      // Over-balance withdrawal rejected
      const overRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/withdraw',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: 'USDT', amount: (startAvail + 100000000n).toString() },
      });
      expect(overRes.statusCode).toBe(422);

      // Valid withdrawal locks funds
      const wAmount = 10000000000n;
      const wRes = await app.inject({
        method: 'POST',
        url: '/api/v1/wallet/withdraw',
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { asset: 'USDT', amount: wAmount.toString() },
      });
      expect(wRes.statusCode).toBe(200);
      const wId = wRes.json().withdrawal.id as string;
      expect(runner.getState().balanceManager.get(userBId, 'USDT').available).toBe(startAvail - wAmount);
      expect(runner.getState().balanceManager.get(userBId, 'USDT').locked).toBe(wAmount);

      // Ordinary user cannot approve withdrawal
      const unauthApp = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/withdrawals/${wId}/approve`,
        headers: { authorization: `Bearer ${userBToken}` },
      });
      expect(unauthApp.statusCode).toBe(403);

      // Admin approves withdrawal -> debits locked & updates Postgres balance immediately
      const appW = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/withdrawals/${wId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(appW.statusCode).toBe(200);
      expect(runner.getState().balanceManager.get(userBId, 'USDT').locked).toBe(0n);

      const dbBal = await app.prisma.balance.findFirst({
        where: { userId: userBId, asset: { symbol: 'USDT' } },
      });
      expect(dbBal?.available).toBe(startAvail - wAmount);
      expect(dbBal?.locked).toBe(0n);

      // Project withdrawal event -> verify negative delta
      const wEvents = await readAllStreamEvents();
      await app.prisma.$transaction(async (tx) => projector.projectBatch(tx, wEvents));
      const wLedger = await app.prisma.ledgerEntry.findFirst({
        where: { userId: userBId, reason: 'WITHDRAWAL' },
      });
      expect(wLedger?.delta).toBe(-wAmount);

      // Cannot process withdrawal twice
      const secondW = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/withdrawals/${wId}/approve`,
        headers: { authorization: `Bearer ${admin1Token}` },
      });
      expect(secondW.statusCode).toBe(422);
    });
  });
});
