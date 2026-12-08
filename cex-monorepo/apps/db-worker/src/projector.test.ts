import type { Prisma } from '@cex/db';
import type { Event } from '@cex/types';
import { describe, expect, it, vi } from 'vitest';
import { EventProjector } from './projector.js';

describe('EventProjector Multi-Fill Trade Projection (CB-4)', () => {
  it('persists all fills sharing the same engineSeq and createdAt while ignoring duplicate (id, createdAt)', async () => {
    const projector = new EventProjector();
    const insertedTrades = new Map<string, { id: string; createdAt: Date; engineSeq: bigint }>();
    const sqlQueries: string[] = [];

    const txMock = {
      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        sqlQueries.push(sql);

        if (sql.includes('INSERT INTO "Trade"')) {
          expect(sql).toContain('ON CONFLICT ("id", "createdAt") DO NOTHING');
          expect(sql).not.toContain('ON CONFLICT ("engineSeq", "createdAt")');

          const id = String(values[0]);
          const createdAt = values[1] as Date;
          const engineSeq = values[2] as bigint;
          const pk = `${id}:${createdAt.toISOString()}`;

          if (!insertedTrades.has(pk)) {
            insertedTrades.set(pk, { id, createdAt, engineSeq });
          }
        }
        return 1;
      }),
    } as unknown as Prisma.TransactionClient;

    const ts = 1730000000000;
    const events: Event[] = [
      {
        engineSeq: '100',
        commandId: 'cmd-sweep-1',
        type: 'TRADE',
        ts,
        data: {
          tradeId: 't-100-0',
          market: 'SOL_USDT',
          price: '14250000000',
          quantity: '100000000',
          makerOrderId: 'maker-1',
          takerOrderId: 'taker-1',
          makerUserId: 'user-maker-1',
          takerUserId: 'user-taker',
          takerSide: 'BUY',
          makerFee: '1000',
          takerFee: '2000',
        },
      },
      {
        engineSeq: '100',
        commandId: 'cmd-sweep-1',
        type: 'TRADE',
        ts,
        data: {
          tradeId: 't-100-1',
          market: 'SOL_USDT',
          price: '14260000000',
          quantity: '200000000',
          makerOrderId: 'maker-2',
          takerOrderId: 'taker-1',
          makerUserId: 'user-maker-2',
          takerUserId: 'user-taker',
          takerSide: 'BUY',
          makerFee: '1500',
          takerFee: '3000',
        },
      },
      // Duplicate replay of first fill should be idempotently ignored
      {
        engineSeq: '100',
        commandId: 'cmd-sweep-1',
        type: 'TRADE',
        ts,
        data: {
          tradeId: 't-100-0',
          market: 'SOL_USDT',
          price: '14250000000',
          quantity: '100000000',
          makerOrderId: 'maker-1',
          takerOrderId: 'taker-1',
          makerUserId: 'user-maker-1',
          takerUserId: 'user-taker',
          takerSide: 'BUY',
          makerFee: '1000',
          takerFee: '2000',
        },
      },
    ];

    const summary = await projector.projectBatch(txMock, events);

    expect(summary.eventsProcessed).toBe(3);
    expect(sqlQueries).toHaveLength(3);
    expect(insertedTrades.size).toBe(2);
    expect([...insertedTrades.values()].map((t) => t.id)).toEqual(['t-100-0', 't-100-1']);
  });
});

interface MockOrderRow {
  id: string;
  userId: string;
  status: string;
  filledQuantity: bigint;
  rejectReason: string | null;
  engineSeq: bigint;
}

function createOrderTableTxMock() {
  const orders = new Map<string, MockOrderRow>();
  const sqlCalls: Array<{ sql: string; orderId: string; status: string }> = [];

  const txMock = {
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('INSERT INTO "Order"')) {
        const id = String(values[0]);
        const userId = String(values[2]);
        const filledQuantity = values[9] as bigint;
        const status = String(values[10]);
        const rejectReason = values[13] ? String(values[13]) : null;
        const engineSeq = values[14] as bigint;

        sqlCalls.push({ sql, orderId: id, status });

        const existing = orders.get(id);
        if (!existing) {
          orders.set(id, { id, userId, status, filledQuantity, rejectReason, engineSeq });
        } else if (sql.includes('ON CONFLICT ("id") DO UPDATE')) {
          if (engineSeq >= existing.engineSeq) {
            orders.set(id, {
              ...existing,
              status,
              filledQuantity,
              rejectReason: rejectReason ?? existing.rejectReason,
              engineSeq,
            });
          }
        }
        // ON CONFLICT ("id") DO NOTHING leaves existing row untouched
      }
      return 1;
    }),
  } as unknown as Prisma.TransactionClient;

  return { txMock, orders, sqlCalls };
}

describe('EventProjector Order Rejection & Lifecycle Projection (CB-5)', () => {
  it('keeps an existing OPEN order as OPEN after a rejected cancellation with a higher engineSeq', async () => {
    const projector = new EventProjector();
    const { txMock, orders, sqlCalls } = createOrderTableTxMock();

    await projector.projectBatch(txMock, [
      {
        engineSeq: '10',
        commandId: 'cmd-place-1',
        type: 'ORDER_PLACED',
        ts: 1730000001000,
        data: {
          orderId: 'ord-open-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'BUY',
          type: 'LIMIT',
          price: '14000000000',
          quantity: '100000000',
          filledQuantity: '0',
        },
      },
      {
        engineSeq: '11',
        commandId: 'cmd-cancel-unauthorized',
        type: 'ORDER_REJECTED',
        ts: 1730000002000,
        data: {
          orderId: 'ord-open-1',
          userId: 'user-b',
          market: 'SOL_USDT',
          code: 'NOT_OWNER',
          reason: 'Cannot cancel an order placed by another user',
        },
      },
    ]);

    expect(orders.get('ord-open-1')).toMatchObject({
      status: 'OPEN',
      filledQuantity: 0n,
      engineSeq: 10n,
      rejectReason: null,
    });
    expect(sqlCalls[0]!.sql).toContain('ON CONFLICT ("id") DO UPDATE');
    expect(sqlCalls[1]!.sql).toContain('ON CONFLICT ("id") DO NOTHING');
  });

  it('retains FILLED status and filledQuantity after a post-fill ORDER_REJECTED cancel', async () => {
    const projector = new EventProjector();
    const { txMock, orders } = createOrderTableTxMock();

    await projector.projectBatch(txMock, [
      {
        engineSeq: '20',
        commandId: 'cmd-place-2',
        type: 'ORDER_PLACED',
        ts: 1730000001000,
        data: {
          orderId: 'ord-filled-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'BUY',
          type: 'LIMIT',
          price: '14000000000',
          quantity: '500000000',
          filledQuantity: '0',
        },
      },
      {
        engineSeq: '21',
        commandId: 'cmd-fill-2',
        type: 'ORDER_UPDATED',
        ts: 1730000002000,
        data: {
          orderId: 'ord-filled-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'BUY',
          type: 'LIMIT',
          price: '14000000000',
          quantity: '500000000',
          filledQuantity: '500000000',
        },
      },
      {
        engineSeq: '22',
        commandId: 'cmd-cancel-late',
        type: 'ORDER_REJECTED',
        ts: 1730000003000,
        data: {
          orderId: 'ord-filled-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          code: 'ORDER_NOT_FOUND',
          reason: 'Order not found or already filled/cancelled',
        },
      },
    ]);

    expect(orders.get('ord-filled-1')).toMatchObject({
      status: 'FILLED',
      filledQuantity: 500_000_000n,
      engineSeq: 21n,
    });
  });

  it('inserts a brand-new rejected order as REJECTED when no prior row exists', async () => {
    const projector = new EventProjector();
    const { txMock, orders, sqlCalls } = createOrderTableTxMock();

    await projector.projectBatch(txMock, [
      {
        engineSeq: '30',
        commandId: 'cmd-reject-new',
        type: 'ORDER_REJECTED',
        ts: 1730000001000,
        data: {
          orderId: 'ord-rejected-new',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'BUY',
          type: 'LIMIT',
          price: '14000000000',
          quantity: '100000000',
          code: 'INSUFFICIENT_FUNDS',
          reason: 'Insufficient balance',
        },
      },
    ]);

    expect(orders.get('ord-rejected-new')).toMatchObject({
      status: 'REJECTED',
      rejectReason: 'Insufficient balance',
      engineSeq: 30n,
    });
    expect(sqlCalls[0]!.sql).toContain('ON CONFLICT ("id") DO NOTHING');
  });

  it('preserves normal ORDER_ACCEPTED -> ORDER_PLACED -> ORDER_UPDATED -> ORDER_CANCELLED lifecycle and SQL branching', async () => {
    const projector = new EventProjector();
    const { txMock, orders, sqlCalls } = createOrderTableTxMock();

    await projector.projectBatch(txMock, [
      {
        engineSeq: '40',
        commandId: 'cmd-accept',
        type: 'ORDER_ACCEPTED',
        ts: 1730000001000,
        data: {
          orderId: 'ord-life-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'SELL',
          type: 'LIMIT',
          price: '15000000000',
          quantity: '400000000',
        },
      },
      {
        engineSeq: '41',
        commandId: 'cmd-place',
        type: 'ORDER_PLACED',
        ts: 1730000002000,
        data: {
          orderId: 'ord-life-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'SELL',
          type: 'LIMIT',
          price: '15000000000',
          quantity: '400000000',
          filledQuantity: '0',
        },
      },
      {
        engineSeq: '42',
        commandId: 'cmd-partial',
        type: 'ORDER_UPDATED',
        ts: 1730000003000,
        data: {
          orderId: 'ord-life-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'SELL',
          type: 'LIMIT',
          price: '15000000000',
          quantity: '400000000',
          filledQuantity: '150000000',
        },
      },
      {
        engineSeq: '43',
        commandId: 'cmd-cancel',
        type: 'ORDER_CANCELLED',
        ts: 1730000004000,
        data: {
          orderId: 'ord-life-1',
          userId: 'user-a',
          market: 'SOL_USDT',
          side: 'SELL',
          type: 'LIMIT',
          price: '15000000000',
          quantity: '400000000',
          filledQuantity: '150000000',
        },
      },
    ]);

    expect(sqlCalls).toHaveLength(4);
    expect(sqlCalls.map((c) => c.status)).toEqual(['NEW', 'OPEN', 'PARTIALLY_FILLED', 'CANCELLED']);
    for (const call of sqlCalls) {
      expect(call.sql).toContain('ON CONFLICT ("id") DO UPDATE');
      expect(call.sql).not.toContain('ON CONFLICT ("id") DO NOTHING');
    }

    expect(orders.get('ord-life-1')).toMatchObject({
      status: 'CANCELLED',
      filledQuantity: 150_000_000n,
      engineSeq: 43n,
    });
  });
});
