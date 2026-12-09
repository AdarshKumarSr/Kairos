import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { CreditRequestStatus, Prisma, Role } from '@cex/db';
import { MarketStatus, type Command, type MarketConfig } from '@cex/types';
import { AppError } from '../errors/app-error.js';
import { requireRole } from '../middleware/auth.js';
import {
  approveCreditRequestSchema,
  assetSymbolParamSchema,
  createAssetSchema,
  createFundingSchema,
  creditRequestIdParamSchema,
  listAssetsQuerySchema,
  listCreditRequestsQuerySchema,
  listFundingQuerySchema,
  listUsersQuerySchema,
  rejectCreditRequestSchema,
  updateAssetSchema,
} from '../schemas/admin.js';
import { marketSymbolParamSchema } from '../schemas/trading.js';

function formatAssetDto(a: {
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  description: string | null;
  status: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    decimals: a.decimals,
    description: a.description,
    status: a.status,
    isActive: a.isActive,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  // ==========================================
  // 1. Asset Management
  // ==========================================

  app.get('/admin/assets', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const query = listAssetsQuerySchema.parse(request.query);
    const where: Prisma.AssetWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { symbol: { contains: term, mode: 'insensitive' } },
        { name: { contains: term, mode: 'insensitive' } },
      ];
    }

    const assets = await app.prisma.asset.findMany({
      where,
      orderBy: { symbol: 'asc' },
    });

    return {
      status: 'ok',
      assets: assets.map(formatAssetDto),
    };
  });

  app.post('/admin/assets', { preHandler: [requireRole(Role.ADMIN)] }, async (request, reply) => {
    const body = createAssetSchema.parse(request.body);

    const existing = await app.prisma.asset.findUnique({
      where: { symbol: body.symbol },
    });
    if (existing) {
      throw new AppError('ASSET_ALREADY_EXISTS', 422, `Asset ${body.symbol} already exists`);
    }

    const isActive = body.status === 'ACTIVE';
    let created;
    try {
      created = await app.prisma.asset.create({
        data: {
          symbol: body.symbol,
          name: body.name,
          decimals: body.decimals,
          description: body.description ?? null,
          status: body.status,
          isActive,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('ASSET_ALREADY_EXISTS', 422, `Asset ${body.symbol} already exists`);
      }
      throw err;
    }

    const dto = formatAssetDto(created);
    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'CREATE_ASSET',
        meta: {
          targetType: 'ASSET',
          targetId: created.symbol,
          before: null,
          after: dto,
        },
      },
    });

    return reply.code(201).send({ status: 'ok', asset: dto });
  });

  app.patch('/admin/assets/:symbol', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = assetSymbolParamSchema.parse(request.params);
    const body = updateAssetSchema.parse(request.body);

    const existing = await app.prisma.asset.findUnique({
      where: { symbol: params.symbol },
    });
    if (!existing) {
      throw new AppError('ASSET_NOT_FOUND', 404, `Asset ${params.symbol} not found`);
    }
    if (existing.status === 'RETIRED') {
      throw new AppError('ASSET_RETIRED', 422, `Retired asset ${params.symbol} cannot be modified`);
    }

    if (body.decimals !== undefined && body.decimals !== existing.decimals) {
      const [balCount, marketCount, depCount, wdCount, creditCount] = await Promise.all([
        app.prisma.balance.count({ where: { assetId: existing.id } }),
        app.prisma.market.count({
          where: { OR: [{ baseAsset: existing.symbol }, { quoteAsset: existing.symbol }] },
        }),
        app.prisma.deposit.count({ where: { asset: existing.symbol } }),
        app.prisma.withdrawal.count({ where: { asset: existing.symbol } }),
        app.prisma.adminCredit.count({ where: { assetId: existing.id } }),
      ]);
      if (balCount + marketCount + depCount + wdCount + creditCount > 0) {
        throw new AppError(
          'ASSET_PRECISION_LOCKED',
          422,
          `Cannot change decimals for ${existing.symbol} after it has been referenced in balances, markets, or transactions`
        );
      }
    }

    const beforeDto = formatAssetDto(existing);
    const updated = await app.prisma.asset.update({
      where: { symbol: params.symbol },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.decimals !== undefined ? { decimals: body.decimals } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
      },
    });

    const afterDto = formatAssetDto(updated);
    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'UPDATE_ASSET',
        meta: {
          targetType: 'ASSET',
          targetId: updated.symbol,
          before: beforeDto,
          after: afterDto,
        },
      },
    });

    return { status: 'ok', asset: afterDto };
  });

  app.post('/admin/assets/:symbol/activate', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = assetSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.asset.findUnique({ where: { symbol: params.symbol } });
    if (!existing) {
      throw new AppError('ASSET_NOT_FOUND', 404, `Asset ${params.symbol} not found`);
    }
    if (existing.status === 'RETIRED') {
      throw new AppError('ASSET_RETIRED', 422, `Retired asset ${params.symbol} cannot be reactivated`);
    }

    const updated = await app.prisma.asset.update({
      where: { symbol: params.symbol },
      data: { status: 'ACTIVE', isActive: true },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'ACTIVATE_ASSET',
        meta: {
          targetType: 'ASSET',
          targetId: updated.symbol,
          before: { status: existing.status, isActive: existing.isActive },
          after: { status: updated.status, isActive: updated.isActive },
        },
      },
    });

    return { status: 'ok', asset: formatAssetDto(updated) };
  });

  app.post('/admin/assets/:symbol/suspend', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = assetSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.asset.findUnique({ where: { symbol: params.symbol } });
    if (!existing) {
      throw new AppError('ASSET_NOT_FOUND', 404, `Asset ${params.symbol} not found`);
    }
    if (existing.status === 'RETIRED') {
      throw new AppError('ASSET_RETIRED', 422, `Retired asset ${params.symbol} cannot be suspended`);
    }

    const updated = await app.prisma.asset.update({
      where: { symbol: params.symbol },
      data: { status: 'SUSPENDED', isActive: false },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'SUSPEND_ASSET',
        meta: {
          targetType: 'ASSET',
          targetId: updated.symbol,
          before: { status: existing.status, isActive: existing.isActive },
          after: { status: updated.status, isActive: updated.isActive },
        },
      },
    });

    return { status: 'ok', asset: formatAssetDto(updated) };
  });

  app.post('/admin/assets/:symbol/retire', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = assetSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.asset.findUnique({ where: { symbol: params.symbol } });
    if (!existing) {
      throw new AppError('ASSET_NOT_FOUND', 404, `Asset ${params.symbol} not found`);
    }

    const updated = await app.prisma.asset.update({
      where: { symbol: params.symbol },
      data: { status: 'RETIRED', isActive: false },
    });

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'RETIRE_ASSET',
        meta: {
          targetType: 'ASSET',
          targetId: updated.symbol,
          before: { status: existing.status, isActive: existing.isActive },
          after: { status: updated.status, isActive: updated.isActive },
        },
      },
    });

    return { status: 'ok', asset: formatAssetDto(updated) };
  });

  // ==========================================
  // 2. Market Lifecycle Extensions
  // ==========================================

  app.get('/admin/markets', { preHandler: [requireRole(Role.ADMIN)] }, async () => {
    const markets = await app.prisma.market.findMany({
      orderBy: { symbol: 'asc' },
    });
    return {
      status: 'ok',
      markets: markets.map((m) => ({
        symbol: m.symbol,
        baseAsset: m.baseAsset,
        quoteAsset: m.quoteAsset,
        tickSize: m.tickSize.toString(),
        lotSize: m.lotSize.toString(),
        minQty: m.minQty?.toString() ?? undefined,
        maxQty: m.maxQty?.toString() ?? undefined,
        minNotional: m.minNotional.toString(),
        makerFeeBps: m.makerFeeBps,
        takerFeeBps: m.takerFeeBps,
        version: m.version,
        status: m.status as MarketStatus,
      })),
    };
  });

  app.post('/admin/markets/:symbol/activate', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = marketSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.market.findUnique({ where: { symbol: params.symbol } });
    if (!existing) {
      throw new AppError('MARKET_NOT_FOUND', 404, `Market ${params.symbol} not found`);
    }
    if (existing.status === MarketStatus.RETIRED || existing.status === MarketStatus.DELISTED) {
      throw new AppError('MARKET_RETIRED', 422, `Retired market ${params.symbol} cannot be activated`);
    }

    const [base, quote] = await Promise.all([
      app.prisma.asset.findUnique({ where: { symbol: existing.baseAsset } }),
      app.prisma.asset.findUnique({ where: { symbol: existing.quoteAsset } }),
    ]);
    if (!base || base.status !== 'ACTIVE' || !quote || quote.status !== 'ACTIVE') {
      throw new AppError(
        'ASSET_NOT_ACTIVE',
        422,
        `Both ${existing.baseAsset} and ${existing.quoteAsset} must be ACTIVE to activate market ${params.symbol}`
      );
    }

    const nextVersion = existing.version + 1;
    const marketCfg: MarketConfig = {
      symbol: existing.symbol,
      baseAsset: existing.baseAsset,
      quoteAsset: existing.quoteAsset,
      tickSize: existing.tickSize.toString(),
      lotSize: existing.lotSize.toString(),
      minQty: existing.minQty?.toString(),
      maxQty: existing.maxQty?.toString(),
      minNotional: existing.minNotional.toString(),
      makerFeeBps: existing.makerFeeBps,
      takerFeeBps: existing.takerFeeBps,
      version: nextVersion,
      status: MarketStatus.ACTIVE,
    };

    try {
      const reply = await app.engineClient.send({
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
          version: nextVersion.toString(),
          status: MarketStatus.ACTIVE,
        },
      });
      if (reply.status !== 'OK') {
        throw new Error(`Engine rejected market activation: ${reply.code ?? 'REJECTED'}`);
      }
    } catch (err) {
      await app.prisma.auditLog.create({
        data: {
          actorId: request.user.sub,
          action: 'ACTIVATE_MARKET_FAILED',
          meta: {
            targetType: 'MARKET',
            targetId: params.symbol,
            before: { status: existing.status, version: existing.version },
            error: err instanceof Error ? err.message : 'Engine sync failed',
          },
        },
      });
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        `Failed to synchronize market ${params.symbol} activation with matching engine`
      );
    }

    await app.prisma.market.update({
      where: { symbol: params.symbol },
      data: { status: MarketStatus.ACTIVE, version: nextVersion },
    });
    app.marketConfigCache.set(marketCfg);

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'ACTIVATE_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: params.symbol,
          before: { status: existing.status, version: existing.version },
          after: { status: MarketStatus.ACTIVE, version: nextVersion },
        },
      },
    });

    return { status: 'ok', market: marketCfg };
  });

  app.post('/admin/markets/:symbol/retire', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const params = marketSymbolParamSchema.parse(request.params);
    const existing = await app.prisma.market.findUnique({ where: { symbol: params.symbol } });
    if (!existing) {
      throw new AppError('MARKET_NOT_FOUND', 404, `Market ${params.symbol} not found`);
    }

    const nextVersion = existing.version + 1;
    const marketCfg: MarketConfig = {
      symbol: existing.symbol,
      baseAsset: existing.baseAsset,
      quoteAsset: existing.quoteAsset,
      tickSize: existing.tickSize.toString(),
      lotSize: existing.lotSize.toString(),
      minQty: existing.minQty?.toString(),
      maxQty: existing.maxQty?.toString(),
      minNotional: existing.minNotional.toString(),
      makerFeeBps: existing.makerFeeBps,
      takerFeeBps: existing.takerFeeBps,
      version: nextVersion,
      status: MarketStatus.RETIRED,
    };

    try {
      const reply = await app.engineClient.send({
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
          version: nextVersion.toString(),
          status: MarketStatus.RETIRED,
        },
      });
      if (reply.status !== 'OK') {
        throw new Error(`Engine rejected market retire: ${reply.code ?? 'REJECTED'}`);
      }
    } catch (err) {
      throw new AppError(
        'ENGINE_SYNC_FAILED',
        503,
        err instanceof Error ? err.message : `Failed to synchronize market ${params.symbol} retirement with engine`
      );
    }

    await app.prisma.market.update({
      where: { symbol: params.symbol },
      data: { status: MarketStatus.RETIRED, version: nextVersion },
    });
    app.marketConfigCache.set(marketCfg);

    await app.prisma.auditLog.create({
      data: {
        actorId: request.user.sub,
        action: 'RETIRE_MARKET',
        meta: {
          targetType: 'MARKET',
          targetId: params.symbol,
          before: { status: existing.status, version: existing.version },
          after: { status: MarketStatus.RETIRED, version: nextVersion },
        },
      },
    });

    return { status: 'ok', symbol: params.symbol, marketStatus: MarketStatus.RETIRED, version: nextVersion };
  });

  // ==========================================
  // 3. User Search & User Asset Funding (ADMIN_CREDIT)
  // ==========================================

  app.get('/admin/users', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const query = listUsersQuerySchema.parse(request.query);
    const where: Prisma.UserWhereInput = {};
    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { email: { contains: term, mode: 'insensitive' } },
        { id: { contains: term, mode: 'insensitive' } },
      ];
    }

    const users = await app.prisma.user.findMany({
      where,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        kycLevel: true,
        createdAt: true,
        balances: {
          include: {
            asset: { select: { symbol: true, decimals: true } },
          },
        },
      },
    });

    return {
      status: 'ok',
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        isActive: u.isActive,
        kycLevel: u.kycLevel,
        createdAt: u.createdAt.toISOString(),
        balances: u.balances.map((b) => ({
          asset: b.asset.symbol,
          decimals: b.asset.decimals,
          available: b.available.toString(),
          locked: b.locked.toString(),
        })),
      })),
    };
  });

  app.get('/admin/funding', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const query = listFundingQuerySchema.parse(request.query);
    const where: Prisma.AdminCreditWhereInput = {};
    if (query.userId) where.userId = query.userId;
    if (query.asset) where.asset = query.asset;
    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { id: { contains: term, mode: 'insensitive' } },
        { idempotencyKey: { contains: term, mode: 'insensitive' } },
        { reason: { contains: term, mode: 'insensitive' } },
        { asset: { contains: term, mode: 'insensitive' } },
        { user: { email: { contains: term, mode: 'insensitive' } } },
        { admin: { email: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const credits = await app.prisma.adminCredit.findMany({
      where,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { email: true } },
        admin: { select: { email: true } },
      },
    });

    return {
      status: 'ok',
      credits: credits.map((c) => ({
        id: c.id,
        idempotencyKey: c.idempotencyKey,
        adminId: c.adminId,
        adminEmail: c.admin.email,
        userId: c.userId,
        userEmail: c.user.email,
        assetId: c.assetId,
        asset: c.asset,
        amount: c.amount.toString(),
        reason: c.reason,
        status: c.status,
        engineSeq: c.engineSeq?.toString() ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  });

  app.post('/admin/funding', { preHandler: [requireRole(Role.ADMIN)] }, async (request, reply) => {
    const body = createFundingSchema.parse(request.body);
    const result = await executeAdminCredit(app, {
      adminId: request.user.sub, // Derived strictly from authenticated JWT context
      userId: body.userId,
      assetSymbol: body.asset,
      amount: body.amount,
      reason: body.reason,
      idempotencyKey: body.idempotencyKey,
      allowRetryFailed: false,
    });

    return reply.code(result.idempotentReplay ? 200 : 201).send(result);
  });

  // ==========================================
  // 4. Credit Requests (User-Requested Admin Credits)
  // ==========================================

  app.get('/admin/credit-requests', { preHandler: [requireRole(Role.ADMIN)] }, async (request) => {
    const query = listCreditRequestsQuerySchema.parse(request.query);
    const search = query.search?.trim();
    const where: Prisma.CreditRequestWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.asset ? { asset: query.asset } : {}),
      ...(search
        ? {
            OR: [
              { id: { contains: search, mode: 'insensitive' } },
              { asset: { contains: search, mode: 'insensitive' } },
              { reason: { contains: search, mode: 'insensitive' } },
              { user: { email: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const requests = await app.prisma.creditRequest.findMany({
      where,
      include: {
        user: { select: { id: true, email: true } },
        decidedBy: { select: { id: true, email: true } },
        adminCredit: { select: { id: true, engineSeq: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });

    return {
      creditRequests: requests.map((r) => ({
        id: r.id,
        userId: r.userId,
        userEmail: r.user.email,
        assetId: r.assetId,
        asset: r.asset,
        amount: r.amount.toString(),
        reason: r.reason,
        status: r.status,
        adminId: r.adminId,
        adminEmail: r.decidedBy?.email ?? null,
        adminNote: r.adminNote,
        adminCreditId: r.adminCreditId,
        engineSeq: r.adminCredit?.engineSeq?.toString() ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
      })),
    };
  });

  app.post(
    '/admin/credit-requests/:id/approve',
    { preHandler: [requireRole(Role.ADMIN)] },
    async (request, reply) => {
      const params = creditRequestIdParamSchema.parse(request.params);
      const body = approveCreditRequestSchema.parse(request.body ?? {});
      const adminId = request.user.sub; // Derived strictly from authenticated JWT context

      // Atomically claim PENDING -> PROCESSING so concurrent approvals cannot double-execute
      const claimed = await app.prisma.creditRequest.updateMany({
        where: { id: params.id, status: CreditRequestStatus.PENDING },
        data: {
          status: CreditRequestStatus.PROCESSING,
          adminId,
          ...(body.adminNote ? { adminNote: body.adminNote } : {}),
        },
      });

      let reqRecord = await app.prisma.creditRequest.findUnique({
        where: { id: params.id },
        include: {
          user: { select: { id: true, email: true, isActive: true } },
          adminCredit: true,
        },
      });

      if (!reqRecord) {
        throw new AppError('CREDIT_REQUEST_NOT_FOUND', 404, `Credit request ${params.id} not found`);
      }

      if (claimed.count === 0) {
        if (reqRecord.status === CreditRequestStatus.APPROVED) {
          throw new AppError(
            'CREDIT_REQUEST_ALREADY_APPROVED',
            409,
            'Credit request has already been approved'
          );
        }
        if (reqRecord.status === CreditRequestStatus.REJECTED) {
          throw new AppError(
            'CREDIT_REQUEST_ALREADY_REJECTED',
            409,
            'Credit request has already been rejected'
          );
        }
        // If status is PROCESSING: allow recovery retry ONLY when previous AdminCredit failed
        if (reqRecord.adminCredit?.status !== 'FAILED') {
          throw new AppError(
            'CREDIT_REQUEST_IN_PROGRESS',
            409,
            'Credit request is currently being processed by another administrator'
          );
        }
        reqRecord = await app.prisma.creditRequest.update({
          where: { id: reqRecord.id },
          data: {
            adminId,
            ...(body.adminNote ? { adminNote: body.adminNote } : {}),
          },
          include: {
            user: { select: { id: true, email: true, isActive: true } },
            adminCredit: true,
          },
        });
      }

      // Revalidate target user and asset eligibility before calling the engine
      const asset = await app.prisma.asset.findUnique({ where: { symbol: reqRecord.asset } });
      if (!reqRecord.user.isActive) {
        await app.prisma.creditRequest.update({
          where: { id: reqRecord.id },
          data: { status: CreditRequestStatus.PENDING, adminId: null },
        });
        throw new AppError('USER_INACTIVE', 422, `Target user ${reqRecord.user.email} is inactive`);
      }
      if (!asset) {
        await app.prisma.creditRequest.update({
          where: { id: reqRecord.id },
          data: { status: CreditRequestStatus.PENDING, adminId: null },
        });
        throw new AppError('INVALID_ASSET', 400, `Asset ${reqRecord.asset} does not exist`);
      }
      if (asset.status !== 'ACTIVE' || !asset.isActive) {
        await app.prisma.creditRequest.update({
          where: { id: reqRecord.id },
          data: { status: CreditRequestStatus.PENDING, adminId: null },
        });
        throw new AppError(
          'ASSET_NOT_ACTIVE',
          422,
          `Asset ${reqRecord.asset} is not ACTIVE (${asset.status})`
        );
      }

      const idempotencyKey = `credit-request:${reqRecord.id}`;
      const result = await executeAdminCredit(app, {
        adminId,
        userId: reqRecord.userId,
        assetSymbol: reqRecord.asset,
        amount: reqRecord.amount.toString(),
        reason: `Credit Request ${reqRecord.id}: ${reqRecord.reason}`,
        idempotencyKey,
        allowRetryFailed: true,
        onCreditClaimed: async (creditId) => {
          await app.prisma.creditRequest.update({
            where: { id: reqRecord.id },
            data: { adminCreditId: creditId },
          });
        },
      });

      const approved = await app.prisma.creditRequest.update({
        where: { id: reqRecord.id },
        data: {
          status: CreditRequestStatus.APPROVED,
          adminId,
          adminCreditId: result.credit.id,
          decidedAt: new Date(),
          ...(body.adminNote ? { adminNote: body.adminNote } : {}),
        },
        include: {
          user: { select: { id: true, email: true } },
          decidedBy: { select: { id: true, email: true } },
        },
      });

      await app.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'APPROVE_CREDIT_REQUEST',
          meta: {
            targetType: 'CREDIT_REQUEST',
            targetId: approved.id,
            userId: approved.userId,
            asset: approved.asset,
            amount: approved.amount.toString(),
            adminCreditId: approved.adminCreditId,
            adminNote: approved.adminNote,
          },
        },
      });

      return reply.code(200).send({
        status: 'ok',
        creditRequest: {
          id: approved.id,
          userId: approved.userId,
          userEmail: approved.user.email,
          assetId: approved.assetId,
          asset: approved.asset,
          amount: approved.amount.toString(),
          reason: approved.reason,
          status: approved.status,
          adminId: approved.adminId,
          adminEmail: approved.decidedBy?.email ?? null,
          adminNote: approved.adminNote,
          adminCreditId: approved.adminCreditId,
          engineSeq: result.credit.engineSeq,
          createdAt: approved.createdAt.toISOString(),
          updatedAt: approved.updatedAt.toISOString(),
          decidedAt: approved.decidedAt?.toISOString() ?? null,
        },
        credit: result.credit,
        balance: result.balance,
      });
    }
  );

  app.post(
    '/admin/credit-requests/:id/reject',
    { preHandler: [requireRole(Role.ADMIN)] },
    async (request, reply) => {
      const params = creditRequestIdParamSchema.parse(request.params);
      const body = rejectCreditRequestSchema.parse(request.body);
      const adminId = request.user.sub;

      const existing = await app.prisma.creditRequest.findUnique({
        where: { id: params.id },
        include: { adminCredit: true },
      });
      if (!existing) {
        throw new AppError('CREDIT_REQUEST_NOT_FOUND', 404, `Credit request ${params.id} not found`);
      }
      if (existing.status === CreditRequestStatus.APPROVED) {
        throw new AppError('CREDIT_REQUEST_ALREADY_APPROVED', 409, 'Approved credit request cannot be rejected');
      }
      if (existing.status === CreditRequestStatus.REJECTED) {
        throw new AppError('CREDIT_REQUEST_ALREADY_REJECTED', 409, 'Credit request has already been rejected');
      }
      if (existing.status === CreditRequestStatus.PROCESSING && existing.adminCredit?.status !== 'FAILED') {
        throw new AppError('CREDIT_REQUEST_IN_PROGRESS', 409, 'Credit request is currently processing');
      }

      const rejected = await app.prisma.creditRequest.update({
        where: { id: existing.id },
        data: {
          status: CreditRequestStatus.REJECTED,
          adminId,
          adminNote: body.adminNote,
          decidedAt: new Date(),
        },
        include: {
          user: { select: { id: true, email: true } },
          decidedBy: { select: { id: true, email: true } },
        },
      });

      await app.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'REJECT_CREDIT_REQUEST',
          meta: {
            targetType: 'CREDIT_REQUEST',
            targetId: rejected.id,
            userId: rejected.userId,
            asset: rejected.asset,
            amount: rejected.amount.toString(),
            adminNote: body.adminNote,
          },
        },
      });

      return reply.code(200).send({
        status: 'ok',
        creditRequest: {
          id: rejected.id,
          userId: rejected.userId,
          userEmail: rejected.user.email,
          assetId: rejected.assetId,
          asset: rejected.asset,
          amount: rejected.amount.toString(),
          reason: rejected.reason,
          status: rejected.status,
          adminId: rejected.adminId,
          adminEmail: rejected.decidedBy?.email ?? null,
          adminNote: rejected.adminNote,
          adminCreditId: rejected.adminCreditId,
          engineSeq: null,
          createdAt: rejected.createdAt.toISOString(),
          updatedAt: rejected.updatedAt.toISOString(),
          decidedAt: rejected.decidedAt?.toISOString() ?? null,
        },
      });
    }
  );
}

interface ExecuteAdminCreditInput {
  adminId: string;
  userId: string;
  assetSymbol: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
  allowRetryFailed?: boolean;
  onCreditClaimed?: (creditId: string) => Promise<void>;
}

export async function executeAdminCredit(app: FastifyInstance, input: ExecuteAdminCreditInput) {
  const amountBig = BigInt(input.amount);

  const [targetUser, asset] = await Promise.all([
    app.prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, email: true, isActive: true },
    }),
    app.prisma.asset.findUnique({ where: { symbol: input.assetSymbol } }),
  ]);

  if (!targetUser) {
    throw new AppError('USER_NOT_FOUND', 404, `Target user ${input.userId} not found`);
  }
  if (!targetUser.isActive) {
    throw new AppError('USER_INACTIVE', 422, `Target user ${targetUser.email} is inactive`);
  }
  if (!asset) {
    throw new AppError('INVALID_ASSET', 400, `Asset ${input.assetSymbol} does not exist`);
  }
  if (asset.status !== 'ACTIVE' || !asset.isActive) {
    throw new AppError('ASSET_NOT_ACTIVE', 422, `Asset ${input.assetSymbol} is not ACTIVE (${asset.status})`);
  }

  // Validate decimal precision against internal 1e8 scale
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

  // Idempotency check before creating credit row
  const existingCredit = await app.prisma.adminCredit.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });

  let credit = existingCredit;

  if (existingCredit) {
    if (
      existingCredit.userId !== targetUser.id ||
      existingCredit.asset !== asset.symbol ||
      existingCredit.amount !== amountBig
    ) {
      throw new AppError(
        'IDEMPOTENCY_CONFLICT',
        409,
        'Idempotency key already used for a different funding request'
      );
    }
    if (existingCredit.status === 'PENDING') {
      throw new AppError('FUNDING_IN_PROGRESS', 409, 'Funding request with this idempotency key is in progress');
    }
    if (existingCredit.status === 'COMPLETED') {
      const currentBal = await app.prisma.balance.findUnique({
        where: { userId_assetId: { userId: targetUser.id, assetId: asset.id } },
      });
      return {
        status: 'ok' as const,
        idempotentReplay: true,
        credit: {
          id: existingCredit.id,
          idempotencyKey: existingCredit.idempotencyKey,
          adminId: existingCredit.adminId,
          userId: existingCredit.userId,
          assetId: existingCredit.assetId,
          asset: existingCredit.asset,
          amount: existingCredit.amount.toString(),
          reason: existingCredit.reason,
          status: existingCredit.status,
          engineSeq: existingCredit.engineSeq?.toString() ?? null,
          createdAt: existingCredit.createdAt.toISOString(),
        },
        balance: {
          asset: asset.symbol,
          available: (currentBal?.available ?? amountBig).toString(),
          locked: (currentBal?.locked ?? 0n).toString(),
        },
      };
    }

    // FAILED status: only retry using the exact same credit.id (and commandId) when allowed
    if (!input.allowRetryFailed) {
      throw new AppError(
        'IDEMPOTENCY_FAILED',
        422,
        'Previous funding attempt with this idempotency key failed; please use a new idempotency key'
      );
    }
    const reclaimed = await app.prisma.adminCredit.updateMany({
      where: { id: existingCredit.id, status: 'FAILED' },
      data: { status: 'PENDING', adminId: input.adminId },
    });
    if (reclaimed.count === 0) {
      throw new AppError('FUNDING_IN_PROGRESS', 409, 'Funding retry is already in progress');
    }
    credit = await app.prisma.adminCredit.findUniqueOrThrow({ where: { id: existingCredit.id } });
  } else {
    // Atomically claim the idempotencyKey in PENDING state so concurrent retries cannot double-send
    try {
      credit = await app.prisma.adminCredit.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          adminId: input.adminId,
          userId: targetUser.id,
          assetId: asset.id,
          asset: asset.symbol,
          amount: amountBig,
          reason: input.reason,
          status: 'PENDING',
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('FUNDING_IN_PROGRESS', 409, 'Concurrent funding request with same idempotency key');
      }
      throw err;
    }
  }

  if (input.onCreditClaimed) {
    await input.onCreditClaimed(credit.id);
  }

  const beforeBal = await app.prisma.balance.findUnique({
    where: { userId_assetId: { userId: targetUser.id, assetId: asset.id } },
  });

  const cmd: Command = {
    commandId: credit.id,
    type: 'ADMIN_CREDIT',
    userId: targetUser.id,
    ts: Date.now(),
    payload: {
      asset: asset.symbol,
      amount: input.amount,
      refId: credit.id,
      adminId: input.adminId,
      reason: input.reason,
    },
  };

  let engineReply;
  try {
    engineReply = await app.engineClient.send(cmd);
    if (engineReply.status !== 'OK' || !engineReply.balance) {
      throw new Error(`Engine rejected ADMIN_CREDIT (${engineReply.code ?? engineReply.status})`);
    }
  } catch (err) {
    await app.prisma.adminCredit.update({
      where: { id: credit.id },
      data: { status: 'FAILED' },
    });
    await app.prisma.auditLog.create({
      data: {
        actorId: input.adminId,
        action: 'ADMIN_CREDIT_FAILED',
        meta: {
          targetType: 'USER_BALANCE',
          targetId: targetUser.id,
          refId: credit.id,
          asset: asset.symbol,
          amount: input.amount,
          reason: input.reason,
          error: err instanceof Error ? err.message : 'Engine failure',
        },
      },
    });
    throw new AppError('ENGINE_UNAVAILABLE', 503, 'Failed to process administrative credit in matching engine');
  }

  const replySeq = BigInt(engineReply.engineSeq || '0');
  const engineAvail = BigInt(engineReply.balance.available);
  const engineLocked = BigInt(engineReply.balance.locked);

  const updatedCredit = await app.prisma.adminCredit.update({
    where: { id: credit.id },
    data: {
      status: 'COMPLETED',
      engineSeq: replySeq,
    },
  });

  // Sequence-guarded read-consistency upsert (db-worker remains authoritative)
  await app.prisma.$executeRaw`
    INSERT INTO "Balance" ("id", "userId", "assetId", "available", "locked", "lastEngineSeq")
    VALUES (
      gen_random_uuid()::text,
      ${targetUser.id},
      ${asset.id},
      ${engineAvail},
      ${engineLocked},
      ${replySeq}
    )
    ON CONFLICT ("userId", "assetId") DO UPDATE SET
      "available" = EXCLUDED."available",
      "locked" = EXCLUDED."locked",
      "lastEngineSeq" = EXCLUDED."lastEngineSeq"
    WHERE "Balance"."lastEngineSeq" < EXCLUDED."lastEngineSeq";
  `;

  await app.prisma.auditLog.create({
    data: {
      actorId: input.adminId,
      action: 'ADMIN_CREDIT',
      meta: {
        targetType: 'USER_BALANCE',
        targetId: targetUser.id,
        refId: updatedCredit.id,
        idempotencyKey: updatedCredit.idempotencyKey,
        asset: asset.symbol,
        amount: input.amount,
        reason: input.reason,
        before: { available: (beforeBal?.available ?? 0n).toString(), locked: (beforeBal?.locked ?? 0n).toString() },
        after: { available: engineAvail.toString(), locked: engineLocked.toString() },
      },
    },
  });

  return {
    status: 'ok' as const,
    idempotentReplay: false,
    credit: {
      id: updatedCredit.id,
      idempotencyKey: updatedCredit.idempotencyKey,
      adminId: updatedCredit.adminId,
      userId: updatedCredit.userId,
      assetId: updatedCredit.assetId,
      asset: updatedCredit.asset,
      amount: updatedCredit.amount.toString(),
      reason: updatedCredit.reason,
      status: updatedCredit.status,
      engineSeq: updatedCredit.engineSeq?.toString() ?? null,
      createdAt: updatedCredit.createdAt.toISOString(),
    },
    balance: {
      asset: asset.symbol,
      available: engineAvail.toString(),
      locked: engineLocked.toString(),
    },
  };
}
