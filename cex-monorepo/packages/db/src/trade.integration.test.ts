import { Prisma } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from './index.js';

const engineSeq = 9_000_000_001n;
const createdAt = new Date('2026-11-04T00:00:00.000Z');

describe('@cex/db trade constraints', () => {
  beforeEach(async () => {
    await prisma.trade.deleteMany({ where: { engineSeq } });
  });

  afterAll(async () => {
    await prisma.trade.deleteMany({ where: { engineSeq } });
    await prisma.$disconnect();
  });

  it('allows multiple fills with the same engineSeq and createdAt while rejecting duplicate (id, createdAt)', async () => {
    const baseTrade = {
      id: 'phase-02-trade-fill-0',
      createdAt,
      engineSeq,
      market: 'SOL_USDT',
      price: 10_000_000n,
      quantity: 100_000_000n,
      makerOrderId: 'phase-02-maker-1',
      takerOrderId: 'phase-02-taker',
      makerUserId: 'phase-02-maker-user-1',
      takerUserId: 'phase-02-taker-user',
      takerSide: 'BUY' as const,
      makerFee: 0n,
      takerFee: 0n,
    };

    await prisma.trade.create({ data: baseTrade });

    // Second fill in the same multi-fill sweep shares engineSeq & createdAt, differs by id
    await expect(
      prisma.trade.create({
        data: {
          ...baseTrade,
          id: 'phase-02-trade-fill-1',
          makerOrderId: 'phase-02-maker-2',
          makerUserId: 'phase-02-maker-user-2',
        },
      }),
    ).resolves.toMatchObject({ id: 'phase-02-trade-fill-1', engineSeq });

    // Duplicate (id, createdAt) is still rejected
    await expect(
      prisma.trade.create({ data: baseTrade }),
    ).rejects.toMatchObject({ code: 'P2002' } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });
});
