import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { Role } from '@cex/db';
import { Command, MarketStatus, OrderStatus, RejectCode, Side, OrderType } from '@cex/types';
import { AppError } from '../errors/app-error.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createMarketSchema,
  depthQuerySchema,
  klinesQuerySchema,
  marketSymbolParamSchema,
  openOrdersQuerySchema,
  orderIdParamSchema,
  paginationQuerySchema,
  placeOrderSchema,
  publicTradesQuerySchema,
  tickerQuerySchema,
  updateMarketSchema,
  withdrawalIdParamSchema,
  withdrawSchema,
} from '../schemas/trading.js';
import { createCreditRequestSchema } from '../schemas/admin.js';

export function getRejectMessage(code?: RejectCode | string): string {
  switch (code) {
    case 'INSUFFICIENT_FUNDS':
      return 'Insufficient funds for required lock';
    case 'MARKET_NOT_ACTIVE':
      return 'Market is not active';
    case 'INVALID_TICK':
      return 'Price violates market tick size';
    case 'INVALID_LOT':
      return 'Quantity violates market lot size';
    case 'BELOW_MIN_NOTIONAL':
      return 'Notional is below market minimum';
    case 'POST_ONLY_WOULD_CROSS':
      return 'Post-only order would cross the book';
    case 'SELF_TRADE':
      return 'Self-trade prevention triggered';
    case 'DUPLICATE_ORDER':
      return 'Duplicate clientOrderId with different parameters';
    case 'ORDER_NOT_FOUND':
      return 'Order not found or already filled/cancelled';
    case 'NOT_OWNER':
      return 'Cannot cancel order placed by another user';
    default:
      return 'Order was rejected by matching engine';
  }
}

async function syncBalanceFromEngineReply(
  app: Parameters<FastifyPluginAsync>[0],
  userId: string,
  assetId: string,
  engineReply: { engineSeq?: string | undefined; balance?: { available: string; locked: string } | undefined }
): Promise<void> {
  if (!engineReply.balance) return;
  const replySeq = BigInt(engineReply.engineSeq || '0');
  const avail = BigInt(engineReply.balance.available);
  const locked = BigInt(engineReply.balance.locked);
  try {
    await app.prisma.$executeRaw`
      INSERT INTO "Balance" ("id", "userId", "assetId", "available", "locked", "lastEngineSeq")
      VALUES (gen_random_uuid()::text, ${userId}, ${assetId}, ${avail}, ${locked}, ${replySeq})
      ON CONFLICT ("userId", "assetId") DO UPDATE SET
        "available" = EXCLUDED."available",
        "locked" = EXCLUDED."locked",
        "lastEngineSeq" = EXCLUDED."lastEngineSeq"
      WHERE "Balance"."lastEngineSeq" < EXCLUDED."lastEngineSeq";
    `;
  } catch {
    // Non-blocking; db-worker remains authoritative
  }
}

export const tradingRoutes: FastifyPluginAsync = async (app) => {
  // 1. POST /order: Place order (Rate limit: 20 req/s/user)
  app.post(
    '/order',
    {
      preHandler: [requireAuth],
      config: {
        rateLimit: {
          max: 20,
          timeWindow: 1000,
          keyGenerator: (request) => request.user?.sub ?? request.ip,
        },
      },
    },
    async (request, reply) => {
      const body = placeOrderSchema.parse(request.body);

      // Validate market against MarketConfigCache
      const marketConfig = app.marketConfigCache.get(body.market);
      if (!marketConfig || marketConfig.status !== MarketStatus.ACTIVE) {
        throw new AppError('MARKET_NOT_ACTIVE', 422, 'Market is not active or unknown');
      }

      // Pre-flight checks on tick size, lot size, minNotional for LIMIT orders
      if (body.type === OrderType.LIMIT) {
        const price = BigInt(body.price!);
        const tickSize = BigInt(marketConfig.tickSize);
        if (price % tickSize !== 0n) {
          throw new AppError('INVALID_TICK', 422, 'Price violates market tick size');
        }

        const quantity = BigInt(body.quantity!);
        const lotSize = BigInt(marketConfig.lotSize);
        if (quantity % lotSize !== 0n) {
          throw new AppError('INVALID_LOT', 422, 'Quantity violates market lot size');
        }

        const minNotional = BigInt(marketConfig.minNotional);
        const notional = (price * quantity) / 100_000_000n;
        if (notional < minNotional) {
          throw new AppError('BELOW_MIN_NOTIONAL', 422, 'Order notional is below market minimum');
        }
      }

      const orderId = randomUUID();
      const commandId = randomUUID();

      const payload: Record<string, string | boolean> = {
        orderId,
        market: body.market,
        side: body.side,
        type: body.type,
        postOnly: Boolean(body.postOnly),
        ioc: Boolean(body.ioc),
      };
      if (body.price) payload.price = body.price;
      if (body.quantity) payload.quantity = body.quantity;
      if (body.quoteQuantity) payload.quoteQuantity = body.quoteQuantity;
      if (body.clientOrderId) payload.clientOrderId = body.clientOrderId;

      const cmd: Command = {
        commandId,
        type: 'PLACE_ORDER',
        userId: request.user.sub,
        ts: Date.now(),
        payload,
      };

      const engineReply = await app.engineClient.send(cmd);

      if (engineReply.status === 'OK') {
        const orderSnap = engineReply.order;
        const resOrderId = orderSnap?.orderId ?? orderId;
        const resStatus = orderSnap?.status ?? OrderStatus.OPEN;
        const filledQty = orderSnap?.filledQuantity ?? '0';
        const replySeq = BigInt(engineReply.engineSeq || '0');
        const orderPrice = body.price ? BigInt(body.price) : null;
        const orderQty = BigInt(body.quantity ?? filledQty);
        const orderQuoteQty = body.quoteQuantity ? BigInt(body.quoteQuantity) : null;
        const orderFilledQty = BigInt(filledQty);
        const nowTs = new Date();

        // Sequence-guarded read-consistency seed; db-worker remains authoritative
        try {
          await app.prisma.$executeRaw`
            INSERT INTO "Order" (
              "id", "clientOrderId", "userId", "market", "side", "type",
              "price", "quantity", "quoteQuantity", "filledQuantity",
              "status", "postOnly", "ioc", "engineSeq", "createdAt", "updatedAt"
            )
            VALUES (
              ${resOrderId}, ${body.clientOrderId ?? null}, ${request.user.sub}, ${body.market},
              ${body.side}::"OrderSide", ${body.type}::"OrderType",
              ${orderPrice}, ${orderQty}, ${orderQuoteQty}, ${orderFilledQty},
              ${resStatus}::"OrderStatus", ${Boolean(body.postOnly)}, ${Boolean(body.ioc)},
              ${replySeq}, ${nowTs}, ${nowTs}
            )
            ON CONFLICT ("id") DO UPDATE SET
              "status" = EXCLUDED."status",
              "filledQuantity" = EXCLUDED."filledQuantity",
              "engineSeq" = EXCLUDED."engineSeq",
              "updatedAt" = EXCLUDED."updatedAt"
            WHERE "Order"."engineSeq" < EXCLUDED."engineSeq";
          `;
        } catch {
          // Projection non-blocking if duplicate or DB issue
        }

        return reply.code(201).send({
          orderId: resOrderId,
          status: resStatus,
          filledQuantity: filledQty,
          avgPrice: orderSnap?.avgPrice,
        });
      }

      if (engineReply.status === 'PENDING') {
        return reply.code(202).send({
          orderId,
          status: 'PENDING',
        });
      }

      // Rejected
      throw new AppError(
        engineReply.code ?? 'ORDER_REJECTED',
        422,
        getRejectMessage(engineReply.code)
      );
    }
  );

  // 2. DELETE /order/:orderId: Cancel order
  app.delete('/order/:orderId', { preHandler: [requireAuth] }, async (request, reply) => {
    const params = orderIdParamSchema.parse(request.params);
    const commandId = randomUUID();

    const cmd: Command = {
      commandId,
      type: 'CANCEL_ORDER',
      userId: request.user.sub,
      ts: Date.now(),
      payload: {
        orderId: params.orderId,
      },
    };

    const engineReply = await app.engineClient.send(cmd);

    if (engineReply.status === 'OK') {
      const replySeq = BigInt(engineReply.engineSeq || '0');
      try {
        await app.prisma.order.updateMany({
          where: {
            id: params.orderId,
            userId: request.user.sub,
            engineSeq: { lt: replySeq },
          },
          data: {
            status: OrderStatus.CANCELLED,
            engineSeq: replySeq,
            updatedAt: new Date(),
          },
        });
      } catch {
        // Non-blocking
      }

      return reply.code(200).send({
        orderId: params.orderId,
        status: OrderStatus.CANCELLED,
      });
    }

    if (engineReply.code === RejectCode.ORDER_NOT_FOUND) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found or already filled/cancelled');
    }
    if (engineReply.code === RejectCode.NOT_OWNER) {
      throw new AppError('NOT_OWNER', 403, 'Cannot cancel order placed by another user');
    }

    throw new AppError(
      engineReply.code ?? 'CANCEL_REJECTED',
      422,
      getRejectMessage(engineReply.code)
    );
  });

  // 3. GET /order/:orderId: Order status
  app.get('/order/:orderId', { preHandler: [requireAuth] }, async (request) => {
    const params = orderIdParamSchema.parse(request.params);
    const order = await app.prisma.order.findUnique({
      where: { id: params.orderId },
    });

    if (!order || order.userId !== request.user.sub) {
      throw new AppError('ORDER_NOT_FOUND', 404, 'Order not found');
    }

    return {
      orderId: order.id,
      clientOrderId: order.clientOrderId ?? undefined,
      market: order.market,
      side: order.side,
      type: order.type,
      price: order.price?.toString(),
      quantity: order.quantity.toString(),
      quoteQuantity: order.quoteQuantity?.toString(),
      filledQuantity: order.filledQuantity.toString(),
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  });

  // 4. GET /orders/open: List open orders
  app.get('/orders/open', { preHandler: [requireAuth] }, async (request) => {
    const query = openOrdersQuerySchema.parse(request.query);
    const where: Record<string, unknown> = {
      userId: request.user.sub,
      status: { in: [OrderStatus.OPEN, OrderStatus.PARTIALLY_FILLED, OrderStatus.NEW] },
    };
    if (query.market) {
      where.market = query.market;
    }

    const orders = await app.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return {
      orders: orders.map((o) => ({
        orderId: o.id,
        clientOrderId: o.clientOrderId ?? undefined,
        market: o.market,
        side: o.side,
        type: o.type,
        price: o.price?.toString(),
        quantity: o.quantity.toString(),
        quoteQuantity: o.quoteQuantity?.toString(),
        filledQuantity: o.filledQuantity.toString(),
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
    };
  });

  // 5. GET /orders/history: Historical closed orders (paginated)
  app.get('/orders/history', { preHandler: [requireAuth] }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    const where: Record<string, unknown> = {
      userId: request.user.sub,
      status: { in: [OrderStatus.FILLED, OrderStatus.CANCELLED, OrderStatus.REJECTED] },
    };
    if (query.market) where.market = query.market;

    const limit = query.limit;
    const orders = await app.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    let nextCursor: string | undefined;
    if (orders.length > limit) {
      const nextItem = orders.pop();
      nextCursor = nextItem?.id;
    }

    return {
      orders: orders.map((o) => ({
        orderId: o.id,
        clientOrderId: o.clientOrderId ?? undefined,
        market: o.market,
        side: o.side,
        type: o.type,
        price: o.price?.toString(),
        quantity: o.quantity.toString(),
        quoteQuantity: o.quoteQuantity?.toString(),
        filledQuantity: o.filledQuantity.toString(),
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
      nextCursor,
    };
  });

  // 6. GET /trades/mine: Own executed trades (paginated)
  app.get('/trades/mine', { preHandler: [requireAuth] }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    const userId = request.user.sub;
    const where: Record<string, unknown> = {
      OR: [{ makerUserId: userId }, { takerUserId: userId }],
    };
    if (query.market) where.market = query.market;

    const limit = query.limit;
    const trades = await app.prisma.trade.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });

    let nextCursor: string | undefined;
    if (trades.length > limit) {
      const nextItem = trades.pop();
      nextCursor = nextItem?.id;
    }

    return {
      trades: trades.map((t) => ({
        id: t.id,
        market: t.market,
        price: t.price.toString(),
        quantity: t.quantity.toString(),
        makerOrderId: t.makerOrderId,
        takerOrderId: t.takerOrderId,
        side: t.takerUserId === userId ? t.takerSide : (t.takerSide === Side.BUY ? Side.SELL : Side.BUY),
        fee: t.takerUserId === userId ? t.takerFee.toString() : t.makerFee.toString(),
        createdAt: t.createdAt.toISOString(),
      })),
      nextCursor,
    };
  });

  // 7. GET /balances: Available and locked balance per asset
  app.get('/balances', { preHandler: [requireAuth] }, async (request) => {
    const balances = await app.prisma.balance.findMany({
      where: { userId: request.user.sub },
      include: { asset: true },
    });

    return {
      balances: balances.map((b) => ({
        asset: b.asset.symbol,
        available: b.available.toString(),
        locked: b.locked.toString(),
      })),
    };
  });

  // 8. GET /markets: Public market configs
  app.get('/markets', async () => {
    return {
      markets: app.marketConfigCache.getAll(),
    };
  });

  // 9. GET /depth: Public L2 depth snapshot
  app.get('/depth', async (request) => {
    const query = depthQuerySchema.parse(request.query);
    const raw = await app.redis.get(`depth:${query.market}`);
    if (raw) {
      try {
        const data = JSON.parse(raw) as {
          seq?: number;
          bids?: [string, string][];
          asks?: [string, string][];
        };
        return {
          market: query.market,
          seq: data.seq ?? 0,
          bids: data.bids?.slice(0, query.limit) ?? [],
          asks: data.asks?.slice(0, query.limit) ?? [],
        };
      } catch {
        // Fallback to empty
      }
    }

    return {
      market: query.market,
      seq: 0,
      bids: [],
      asks: [],
    };
  });

  // 10. POST /wallet/deposit: Disabled — demo assets are distributed centrally by administrators via /admin/funding
  app.post('/wallet/deposit', { preHandler: [requireAuth] }, async () => {
    throw new AppError(
      'SELF_DEPOSIT_DISABLED',
      403,
      'Self-service deposits are disabled. Demo assets are distributed by administrators.'
    );
  });

  // 11. GET /trades: Public recent executed trades
  app.get('/trades', async (request) => {
    const query = publicTradesQuerySchema.parse(request.query);
    const trades = await app.prisma.trade.findMany({
      where: { market: query.market },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });
    return {
      market: query.market,
      trades: trades.map((t) => ({
        id: t.id,
        price: t.price.toString(),
        quantity: t.quantity.toString(),
        takerSide: t.takerSide,
        createdAt: t.createdAt.toISOString(),
        engineSeq: t.engineSeq.toString(),
      })),
    };
  });

  // 12. GET /ticker: Public 24h ticker statistics
  app.get('/ticker', async (request) => {
    const query = tickerQuerySchema.parse(request.query);
    if (query.market) {
      const raw = await app.redis.get(`ticker:${query.market}`);
      if (raw) {
        return JSON.parse(raw);
      }
      return {
        market: query.market,
        lastPrice: '0',
        priceChange24h: '0',
        priceChangePercent24h: '0.00',
        high24h: '0',
        low24h: '0',
        volume24h: '0',
        quoteVolume24h: '0',
        tradeCount24h: 0,
        bestBid: null,
        bestAsk: null,
        ts: Date.now(),
      };
    }
    const markets = app.marketConfigCache.getAll();
    const tickers = await Promise.all(
      markets.map(async (m) => {
        const raw = await app.redis.get(`ticker:${m.symbol}`);
        return raw
          ? JSON.parse(raw)
          : {
              market: m.symbol,
              lastPrice: '0',
              priceChange24h: '0',
              priceChangePercent24h: '0.00',
              high24h: '0',
              low24h: '0',
              volume24h: '0',
              quoteVolume24h: '0',
              tradeCount24h: 0,
              bestBid: null,
              bestAsk: null,
              ts: Date.now(),
            };
      })
    );
    return { tickers };
  });

  // 13. GET /klines: Public candles
  app.get('/klines', async (request) => {
    const query = klinesQuerySchema.parse(request.query);
    const viewName = `candle_${query.interval}`;

    const rows = await app.prisma.$queryRawUnsafe<
      { bucket: Date; open: bigint; high: bigint; low: bigint; close: bigint; volume: string }[]
    >(
      `SELECT bucket, open, high, low, close, volume FROM "${viewName}" WHERE market = $1 ORDER BY bucket ASC LIMIT $2`,
      query.market,
      query.limit
    ).catch(() => []);

    const candles = rows.map((r) => [
      new Date(r.bucket).getTime(),
      r.open.toString(),
      r.high.toString(),
      r.low.toString(),
      r.close.toString(),
      r.volume.toString(),
    ]);

    const inProgressRaw = await app.redis.get(`kline:${query.interval}:${query.market}`);
    if (inProgressRaw) {
      try {
        const ip = JSON.parse(inProgressRaw) as {
          t: number;
          o: string;
          h: string;
          l: string;
          c: string;
          v: string;
        };
        const lastCandle = candles[candles.length - 1];
        if (!lastCandle || ip.t > (lastCandle[0] as number)) {
          candles.push([ip.t, ip.o, ip.h, ip.l, ip.c, ip.v]);
        }
      } catch {
        // Ignore JSON parse errors
      }
    }

    return {
      market: query.market,
      interval: query.interval,
      candles,
    };
  });

  // 14. POST /wallet/withdraw: Request withdrawal
  app.post('/wallet/withdraw', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = withdrawSchema.parse(request.body);
    const amountBig = BigInt(body.amount);
    if (amountBig <= 0n) {
      throw new AppError('INVALID_AMOUNT', 422, 'Withdrawal amount must be positive');
    }

    const asset = await app.prisma.asset.findUnique({
      where: { symbol: body.asset },
    });
    if (!asset || !asset.isActive) {
      throw new AppError('ASSET_NOT_ACTIVE', 422, 'Asset is not active or unknown');
    }

    // Create Withdrawal record in PENDING status
    const withdrawal = await app.prisma.withdrawal.create({
      data: {
        userId: request.user.sub,
        asset: body.asset,
        amount: amountBig,
        status: 'PENDING',
      },
    });

    const cmd: Command = {
      commandId: withdrawal.id,
      type: 'WITHDRAW_REQUEST',
      userId: request.user.sub,
      ts: Date.now(),
      payload: {
        withdrawalId: withdrawal.id,
        asset: body.asset,
        amount: body.amount,
      },
    };

    const engineReply = await app.engineClient.send(cmd);
    if (engineReply.status === 'OK') {
      await syncBalanceFromEngineReply(app, request.user.sub, asset.id, engineReply);
      return reply.code(200).send({
        status: 'ok',
        withdrawal: {
          id: withdrawal.id,
          userId: withdrawal.userId,
          asset: withdrawal.asset,
          amount: withdrawal.amount.toString(),
          status: 'PENDING',
          createdAt: withdrawal.createdAt,
        },
        balance: engineReply.balance,
      });
    }

    // Engine rejected (e.g. INSUFFICIENT_FUNDS)
    await app.prisma.withdrawal.update({
      where: { id: withdrawal.id },
      data: { status: 'REJECTED', decidedAt: new Date() },
    });

    throw new AppError(
      engineReply.code ?? 'INSUFFICIENT_FUNDS',
      422,
      getRejectMessage(engineReply.code)
    );
  });

  // 15. GET /wallet/history: Deposit, admin credit, and withdrawal history
  app.get('/wallet/history', { preHandler: [requireAuth] }, async (request) => {
    const [deposits, adminCredits, withdrawals] = await Promise.all([
      app.prisma.deposit.findMany({
        where: { userId: request.user.sub },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      app.prisma.adminCredit.findMany({
        where: { userId: request.user.sub, status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      app.prisma.withdrawal.findMany({
        where: { userId: request.user.sub },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
    ]);

    return {
      deposits: deposits.map((d) => ({
        id: d.id,
        userId: d.userId,
        asset: d.asset,
        amount: d.amount.toString(),
        createdAt: d.createdAt,
      })),
      adminCredits: adminCredits.map((c) => ({
        id: c.id,
        userId: c.userId,
        asset: c.asset,
        amount: c.amount.toString(),
        reason: c.reason,
        createdAt: c.createdAt,
      })),
      withdrawals: withdrawals.map((w) => ({
        id: w.id,
        userId: w.userId,
        asset: w.asset,
        amount: w.amount.toString(),
        status: w.status,
        createdAt: w.createdAt,
        decidedAt: w.decidedAt,
      })),
    };
  });

  // 15a. GET /wallet/assets: List active assets eligible for wallet operations / credit requests
  app.get('/wallet/assets', { preHandler: [requireAuth] }, async () => {
    const assets = await app.prisma.asset.findMany({
      where: { status: 'ACTIVE', isActive: true },
      orderBy: { symbol: 'asc' },
      select: {
        id: true,
        symbol: true,
        name: true,
        decimals: true,
        description: true,
        status: true,
      },
    });
    return { assets };
  });

  // 15b. GET /wallet/credit-requests: List current user's credit requests
  app.get('/wallet/credit-requests', { preHandler: [requireAuth] }, async (request) => {
    const requests = await app.prisma.creditRequest.findMany({
      where: { userId: request.user.sub },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return {
      creditRequests: requests.map((r) => ({
        id: r.id,
        userId: r.userId,
        assetId: r.assetId,
        asset: r.asset,
        amount: r.amount.toString(),
        reason: r.reason,
        status: r.status,
        adminNote: r.adminNote,
        adminCreditId: r.adminCreditId,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
      })),
    };
  });

  // 15c. POST /wallet/credit-requests: Submit a demo asset credit request (does NOT change balance)
  app.post('/wallet/credit-requests', { preHandler: [requireAuth] }, async (request, reply) => {
    const body = createCreditRequestSchema.parse(request.body);
    const userId = request.user.sub; // Derived strictly from authenticated JWT
    const amountBig = BigInt(body.amount);

    const [user, asset] = await Promise.all([
      app.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, isActive: true },
      }),
      app.prisma.asset.findUnique({ where: { symbol: body.asset } }),
    ]);

    if (!user || !user.isActive) {
      throw new AppError('USER_INACTIVE', 403, 'User account is inactive');
    }
    if (!asset) {
      throw new AppError('INVALID_ASSET', 400, `Asset ${body.asset} does not exist`);
    }
    if (asset.status !== 'ACTIVE' || !asset.isActive) {
      throw new AppError('ASSET_NOT_ACTIVE', 422, `Asset ${body.asset} is not active`);
    }

    if (asset.decimals < 8) {
      const minStep = 10n ** BigInt(8 - asset.decimals);
      if (amountBig % minStep !== 0n) {
        throw new AppError(
          'INVALID_PRECISION',
          422,
          `Amount exceeds maximum supported decimal precision (${asset.decimals} decimals) for ${asset.symbol}`
        );
      }
    }

    const creditRequest = await app.prisma.creditRequest.create({
      data: {
        userId: user.id,
        assetId: asset.id,
        asset: asset.symbol,
        amount: amountBig,
        reason: body.reason,
        status: 'PENDING',
      },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: user.id,
        action: 'CREATE_CREDIT_REQUEST',
        meta: {
          targetType: 'CREDIT_REQUEST',
          targetId: creditRequest.id,
          asset: asset.symbol,
          amount: amountBig.toString(),
          reason: body.reason,
        },
      },
    });

    return reply.code(201).send({
      status: 'ok',
      creditRequest: {
        id: creditRequest.id,
        userId: creditRequest.userId,
        assetId: creditRequest.assetId,
        asset: creditRequest.asset,
        amount: creditRequest.amount.toString(),
        reason: creditRequest.reason,
        status: creditRequest.status,
        adminNote: creditRequest.adminNote,
        adminCreditId: creditRequest.adminCreditId,
        createdAt: creditRequest.createdAt.toISOString(),
        updatedAt: creditRequest.updatedAt.toISOString(),
        decidedAt: null,
      },
    });
  });

  // ==========================================
  // Admin Operations (Role.ADMIN required)
  // ==========================================

  // 16. POST /admin/markets: Create market
  app.post('/admin/markets', { preHandler: [requireRole(Role.ADMIN)] }, async (request, reply) => {
    const body = createMarketSchema.parse(request.body);

    if (body.baseAsset === body.quoteAsset) {
      throw new AppError('INVALID_PAIR', 422, 'Base asset and quote asset cannot be identical');
    }

    const tickSize = BigInt(body.tickSize);
    const lotSize = BigInt(body.lotSize);
    const minNotional = BigInt(body.minNotional);
    const minQty = body.minQty ? BigInt(body.minQty) : null;
    const maxQty = body.maxQty ? BigInt(body.maxQty) : null;

    if (tickSize <= 0n || lotSize <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'tickSize and lotSize must be greater than zero');
    }
    if (minQty !== null && minQty <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'minQty must be greater than zero');
    }
    if (maxQty !== null && maxQty <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'maxQty must be greater than zero');
    }
    if (minQty !== null && maxQty !== null && maxQty < minQty) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'maxQty cannot be less than minQty');
    }

    const [base, quote, existingSymbol, existingPair] = await Promise.all([
      app.prisma.asset.findUnique({ where: { symbol: body.baseAsset } }),
      app.prisma.asset.findUnique({ where: { symbol: body.quoteAsset } }),
      app.prisma.market.findUnique({ where: { symbol: body.symbol } }),
      app.prisma.market.findFirst({
        where: { baseAsset: body.baseAsset, quoteAsset: body.quoteAsset },
      }),
    ]);

    if (!base || !quote) {
      throw new AppError(
        'INVALID_ASSET',
        400,
        `Both baseAsset (${body.baseAsset}) and quoteAsset (${body.quoteAsset}) must exist`
      );
    }
    if (body.status === 'ACTIVE' && (base.status !== 'ACTIVE' || quote.status !== 'ACTIVE')) {
      throw new AppError(
        'ASSET_NOT_ACTIVE',
        422,
        `Both ${body.baseAsset} and ${body.quoteAsset} must be ACTIVE to create an ACTIVE market`
      );
    }
    if (existingSymbol || existingPair) {
      throw new AppError('MARKET_ALREADY_EXISTS', 422, `Market ${body.symbol} (${body.baseAsset}/${body.quoteAsset}) already exists`);
    }

    const targetStatus = body.status === 'DRAFT' ? MarketStatus.DRAFT : MarketStatus.ACTIVE;
    const marketCfg = {
      symbol: body.symbol,
      baseAsset: body.baseAsset,
      quoteAsset: body.quoteAsset,
      tickSize: tickSize.toString(),
      lotSize: lotSize.toString(),
      minQty: minQty?.toString(),
      maxQty: maxQty?.toString(),
      minNotional: minNotional.toString(),
      makerFeeBps: body.makerFeeBps,
      takerFeeBps: body.takerFeeBps,
      version: 1,
      status: targetStatus,
    };

    // Sync with engine before persisting ACTIVE status so failed sync never leaves a fake ACTIVE market
    try {
      const engineReply = await app.engineClient.send({
        commandId: randomUUID(),
        type: 'MARKET_CONFIG',
        ts: Date.now(),
        payload: {
          symbol: marketCfg.symbol,
          baseAsset: marketCfg.baseAsset,
          quoteAsset: marketCfg.quoteAsset,
          tickSize: marketCfg.tickSize,
          lotSize: marketCfg.lotSize,
          ...(marketCfg.minQty ? { minQty: marketCfg.minQty } : {}),
          ...(marketCfg.maxQty ? { maxQty: marketCfg.maxQty } : {}),
          minNotional: marketCfg.minNotional,
          makerFeeBps: marketCfg.makerFeeBps.toString(),
          takerFeeBps: marketCfg.takerFeeBps.toString(),
          version: '1',
          status: targetStatus,
        },
      });
      if (engineReply.status !== 'OK') {
        throw new Error(`Engine rejected MARKET_CONFIG: ${engineReply.code ?? 'REJECTED'}`);
      }
    } catch (err) {
      await app.prisma.auditLog.create({
        data: {
          actorId: request.user.sub,
          action: 'CREATE_MARKET_FAILED',
          meta: {
            targetType: 'MARKET',
            targetId: body.symbol,
            error: err instanceof Error ? err.message : 'Engine sync failed',
          },
        },
      });
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        `Failed to synchronize new market ${body.symbol} with matching engine`
      );
    }

    await app.prisma.market.create({
      data: {
        symbol: body.symbol,
        baseAsset: body.baseAsset,
        quoteAsset: body.quoteAsset,
        tickSize,
        lotSize,
        minQty,
        maxQty,
        minNotional,
        makerFeeBps: body.makerFeeBps,
        takerFeeBps: body.takerFeeBps,
        version: 1,
        status: targetStatus,
      },
    });

    app.marketConfigCache.set(marketCfg);

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'CREATE_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: body.symbol,
          before: null,
          after: marketCfg,
        },
      },
    });

    return reply.code(201).send({ status: 'ok', market: marketCfg });
  });

  // 17. PATCH /admin/markets/:symbol: Update market parameters
  app.patch('/admin/markets/:symbol', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = marketSymbolParamSchema.parse(request.params);
    const body = updateMarketSchema.parse(request.body);

    const existing = await app.prisma.market.findUnique({
      where: { symbol: params.symbol },
    });
    if (!existing) {
      throw new AppError('MARKET_NOT_FOUND', 404, `Market ${params.symbol} not found`);
    }
    if (existing.status === MarketStatus.RETIRED || existing.status === MarketStatus.DELISTED) {
      throw new AppError('MARKET_RETIRED', 422, `Retired market ${params.symbol} cannot be modified`);
    }

    const nextTick = body.tickSize ? BigInt(body.tickSize) : existing.tickSize;
    const nextLot = body.lotSize ? BigInt(body.lotSize) : existing.lotSize;
    const nextMinQty = body.minQty === null ? null : body.minQty ? BigInt(body.minQty) : existing.minQty;
    const nextMaxQty = body.maxQty === null ? null : body.maxQty ? BigInt(body.maxQty) : existing.maxQty;
    const nextMinNotional = body.minNotional ? BigInt(body.minNotional) : existing.minNotional;
    const nextMakerFee = body.makerFeeBps ?? existing.makerFeeBps;
    const nextTakerFee = body.takerFeeBps ?? existing.takerFeeBps;

    if (nextTick <= 0n || nextLot <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'tickSize and lotSize must be greater than zero');
    }
    if (nextMinQty !== null && nextMinQty <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'minQty must be greater than zero');
    }
    if (nextMaxQty !== null && nextMaxQty <= 0n) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'maxQty must be greater than zero');
    }
    if (nextMinQty !== null && nextMaxQty !== null && nextMaxQty < nextMinQty) {
      throw new AppError('INVALID_MARKET_PARAMS', 422, 'maxQty cannot be less than minQty');
    }

    const beforeCfg = {
      symbol: existing.symbol,
      tickSize: existing.tickSize.toString(),
      lotSize: existing.lotSize.toString(),
      minQty: existing.minQty?.toString(),
      maxQty: existing.maxQty?.toString(),
      minNotional: existing.minNotional.toString(),
      makerFeeBps: existing.makerFeeBps,
      takerFeeBps: existing.takerFeeBps,
      version: existing.version,
      status: existing.status as MarketStatus,
    };

    const nextVersion = existing.version + 1;
    const afterCfg = {
      symbol: existing.symbol,
      baseAsset: existing.baseAsset,
      quoteAsset: existing.quoteAsset,
      tickSize: nextTick.toString(),
      lotSize: nextLot.toString(),
      minQty: nextMinQty?.toString(),
      maxQty: nextMaxQty?.toString(),
      minNotional: nextMinNotional.toString(),
      makerFeeBps: nextMakerFee,
      takerFeeBps: nextTakerFee,
      version: nextVersion,
      status: existing.status as MarketStatus,
    };

    try {
      const engineReply = await app.engineClient.send({
        commandId: randomUUID(),
        type: 'MARKET_CONFIG',
        ts: Date.now(),
        payload: {
          symbol: afterCfg.symbol,
          baseAsset: afterCfg.baseAsset,
          quoteAsset: afterCfg.quoteAsset,
          tickSize: afterCfg.tickSize,
          lotSize: afterCfg.lotSize,
          ...(afterCfg.minQty ? { minQty: afterCfg.minQty } : {}),
          ...(afterCfg.maxQty ? { maxQty: afterCfg.maxQty } : {}),
          minNotional: afterCfg.minNotional,
          makerFeeBps: afterCfg.makerFeeBps.toString(),
          takerFeeBps: afterCfg.takerFeeBps.toString(),
          version: nextVersion.toString(),
          status: afterCfg.status,
        },
      });
      if (engineReply.status !== 'OK') {
        throw new Error(`Engine rejected MARKET_CONFIG update: ${engineReply.code ?? 'REJECTED'}`);
      }
    } catch {
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        `Failed to synchronize market ${params.symbol} update with matching engine`
      );
    }

    await app.prisma.market.update({
      where: { symbol: params.symbol },
      data: {
        tickSize: nextTick,
        lotSize: nextLot,
        minQty: nextMinQty,
        maxQty: nextMaxQty,
        minNotional: nextMinNotional,
        makerFeeBps: nextMakerFee,
        takerFeeBps: nextTakerFee,
        version: nextVersion,
      },
    });

    app.marketConfigCache.set(afterCfg);

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'UPDATE_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: existing.symbol,
          before: beforeCfg,
          after: afterCfg,
        },
      },
    });

    return { status: 'ok', market: afterCfg };
  });

  // 18. POST /admin/markets/:symbol/halt: Halt market
  app.post('/admin/markets/:symbol/halt', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = marketSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.market.findUnique({
      where: { symbol: params.symbol },
    });
    if (!existing) {
      throw new AppError('MARKET_NOT_FOUND', 404, `Market ${params.symbol} not found`);
    }

    const nextVersion = existing.version + 1;
    try {
      const engineReply = await app.engineClient.send({
        commandId: randomUUID(),
        type: 'HALT_MARKET',
        ts: Date.now(),
        payload: { market: params.symbol, version: nextVersion.toString() },
      });
      if (engineReply.status !== 'OK') {
        throw new Error(`Engine rejected HALT_MARKET: ${engineReply.code ?? 'REJECTED'}`);
      }
    } catch {
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        `Failed to halt market ${params.symbol} in matching engine`
      );
    }

    await app.prisma.market.update({
      where: { symbol: params.symbol },
      data: { status: MarketStatus.HALTED, version: nextVersion },
    });

    const cached = app.marketConfigCache.get(params.symbol);
    if (cached) {
      cached.status = MarketStatus.HALTED;
      cached.version = nextVersion;
      app.marketConfigCache.set(cached);
    }

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'HALT_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: params.symbol,
          before: { status: existing.status, version: existing.version },
          after: { status: MarketStatus.HALTED, version: nextVersion },
        },
      },
    });

    return { status: 'ok', symbol: params.symbol, marketStatus: MarketStatus.HALTED };
  });

  // 19. POST /admin/markets/:symbol/resume: Resume market
  app.post('/admin/markets/:symbol/resume', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = marketSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.market.findUnique({
      where: { symbol: params.symbol },
    });
    if (!existing) {
      throw new AppError('MARKET_NOT_FOUND', 404, `Market ${params.symbol} not found`);
    }
    if (existing.status === MarketStatus.RETIRED || existing.status === MarketStatus.DELISTED) {
      throw new AppError('MARKET_RETIRED', 422, `Retired market ${params.symbol} cannot be resumed`);
    }

    const nextVersion = existing.version + 1;
    try {
      const engineReply = await app.engineClient.send({
        commandId: randomUUID(),
        type: 'RESUME_MARKET',
        ts: Date.now(),
        payload: { market: params.symbol, version: nextVersion.toString() },
      });
      if (engineReply.status !== 'OK') {
        throw new Error(`Engine rejected RESUME_MARKET: ${engineReply.code ?? 'REJECTED'}`);
      }
    } catch {
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        `Failed to resume market ${params.symbol} in matching engine`
      );
    }

    await app.prisma.market.update({
      where: { symbol: params.symbol },
      data: { status: MarketStatus.ACTIVE, version: nextVersion },
    });

    const cached = app.marketConfigCache.get(params.symbol);
    if (cached) {
      cached.status = MarketStatus.ACTIVE;
      cached.version = nextVersion;
      app.marketConfigCache.set(cached);
    }

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'RESUME_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: params.symbol,
          before: { status: existing.status, version: existing.version },
          after: { status: MarketStatus.ACTIVE, version: nextVersion },
        },
      },
    });

    return { status: 'ok', symbol: params.symbol, marketStatus: MarketStatus.ACTIVE };
  });

  // 20. POST /admin/withdrawals/:id/approve: Approve withdrawal
  app.post('/admin/withdrawals/:id/approve', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = withdrawalIdParamSchema.parse(request.params);
    const withdrawal = await app.prisma.withdrawal.findUnique({
      where: { id: params.id },
    });
    if (!withdrawal) {
      throw new AppError('WITHDRAWAL_NOT_FOUND', 404, `Withdrawal ${params.id} not found`);
    }
    if (withdrawal.status !== 'PENDING') {
      throw new AppError('INVALID_STATUS', 422, `Withdrawal is already ${withdrawal.status}`);
    }

    const engineReply = await app.engineClient.send({
      commandId: randomUUID(),
      type: 'WITHDRAW_COMPLETE',
      ts: Date.now(),
      payload: { withdrawalId: params.id },
    });
    if (engineReply.status !== 'OK') {
      throw new AppError(
        engineReply.code ?? 'WITHDRAWAL_NOT_FOUND',
        422,
        'Pending withdrawal lock not found in matching engine'
      );
    }

    const assetRecord = await app.prisma.asset.findUnique({ where: { symbol: withdrawal.asset } });
    if (assetRecord) {
      await syncBalanceFromEngineReply(app, withdrawal.userId, assetRecord.id, engineReply);
    }

    const updated = await app.prisma.withdrawal.update({
      where: { id: params.id },
      data: { status: 'COMPLETED', decidedAt: new Date() },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'APPROVE_WITHDRAWAL',
        meta: {
          targetType: 'WITHDRAWAL',
          targetId: params.id,
          before: { status: 'PENDING' },
          after: { status: 'COMPLETED' },
        },
      },
    });

    return {
      status: 'ok',
      withdrawal: {
        id: updated.id,
        userId: updated.userId,
        asset: updated.asset,
        amount: updated.amount.toString(),
        status: updated.status,
        decidedAt: updated.decidedAt,
      },
      balance: engineReply.balance,
    };
  });

  // 21. POST /admin/withdrawals/:id/reject: Reject withdrawal
  app.post('/admin/withdrawals/:id/reject', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = withdrawalIdParamSchema.parse(request.params);
    const withdrawal = await app.prisma.withdrawal.findUnique({
      where: { id: params.id },
    });
    if (!withdrawal) {
      throw new AppError('WITHDRAWAL_NOT_FOUND', 404, `Withdrawal ${params.id} not found`);
    }
    if (withdrawal.status !== 'PENDING') {
      throw new AppError('INVALID_STATUS', 422, `Withdrawal is already ${withdrawal.status}`);
    }

    const engineReply = await app.engineClient.send({
      commandId: randomUUID(),
      type: 'WITHDRAW_REJECT',
      ts: Date.now(),
      payload: { withdrawalId: params.id },
    });
    if (engineReply.status !== 'OK') {
      throw new AppError(
        engineReply.code ?? 'WITHDRAWAL_NOT_FOUND',
        422,
        'Pending withdrawal lock not found in matching engine'
      );
    }

    const assetRecord = await app.prisma.asset.findUnique({ where: { symbol: withdrawal.asset } });
    if (assetRecord) {
      await syncBalanceFromEngineReply(app, withdrawal.userId, assetRecord.id, engineReply);
    }

    const updated = await app.prisma.withdrawal.update({
      where: { id: params.id },
      data: { status: 'REJECTED', decidedAt: new Date() },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'REJECT_WITHDRAWAL',
        meta: {
          targetType: 'WITHDRAWAL',
          targetId: params.id,
          before: { status: 'PENDING' },
          after: { status: 'REJECTED' },
        },
      },
    });

    return {
      status: 'ok',
      withdrawal: {
        id: updated.id,
        userId: updated.userId,
        asset: updated.asset,
        amount: updated.amount.toString(),
        status: updated.status,
        decidedAt: updated.decidedAt,
      },
      balance: engineReply.balance,
    };
  });

  // 22. GET /admin/fees: Fee account totals
  app.get('/admin/fees', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const trades = await app.prisma.trade.findMany({
      select: {
        makerFee: true,
        takerFee: true,
        market: true,
      },
    });

    const totalsByMarket: Record<string, bigint> = {};
    for (const t of trades) {
      const prev = totalsByMarket[t.market] ?? 0n;
      totalsByMarket[t.market] = prev + t.makerFee + t.takerFee;
    }

    const fees = Object.entries(totalsByMarket).map(([market, total]) => ({
      market,
      totalFees: total.toString(),
    }));

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'VIEW_FEES',
        meta: {
          timestamp: Date.now(),
        },
      },
    });

    return { status: 'ok', fees };
  });

  // 23. GET /admin/withdrawals/pending: Pending withdrawals queue
  app.get('/admin/withdrawals/pending', { preHandler: [requireRole(Role.ADMIN)] }, async () => {
    const pending = await app.prisma.withdrawal.findMany({
      where: { status: 'PENDING' },
      include: {
        user: {
          select: {
            id: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return {
      status: 'ok',
      withdrawals: pending.map((w) => ({
        id: w.id,
        userId: w.userId,
        userEmail: w.user.email,
        asset: w.asset,
        amount: w.amount.toString(),
        status: w.status,
        createdAt: w.createdAt.toISOString(),
      })),
    };
  });

  // 24. GET /admin/audit: Recent audit log entries
  app.get('/admin/audit', { preHandler: [requireRole(Role.ADMIN)] }, async () => {
    const logs = await app.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return {
      status: 'ok',
      audit: logs.map((l) => ({
        id: l.id,
        actorId: l.actorId,
        action: l.action,
        meta: l.meta,
        createdAt: l.createdAt.toISOString(),
      })),
    };
  });
};
