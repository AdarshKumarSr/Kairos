import { describe, it, expect } from 'vitest';
import { parseCandle } from '../components/trading/PriceChart';

describe('parseCandle', () => {
  it('parses array tuple candles with scaled prices and epoch ms', () => {
    const raw = [1794906000000, '14250000000', '14500000000', '14100000000', '14280000000', '500000000'];
    const candle = parseCandle(raw);

    expect(candle).not.toBeNull();
    expect(candle?.time).toBe(1794906000);
    expect(candle?.open).toBe(142.5);
    expect(candle?.high).toBe(145.0);
    expect(candle?.low).toBe(141.0);
    expect(candle?.close).toBe(142.8);
    expect(candle?.volume).toBe(5.0);
  });

  it('parses object candles with t, o, h, l, c, v and epoch seconds', () => {
    const raw = {
      t: 1794906000,
      o: '14250000000',
      h: '14300000000',
      l: '14200000000',
      c: '14250000000',
      v: '100000000',
    };
    const candle = parseCandle(raw);

    expect(candle).not.toBeNull();
    expect(candle?.time).toBe(1794906000);
    expect(candle?.open).toBe(142.5);
    expect(candle?.close).toBe(142.5);
    expect(candle?.volume).toBe(1.0);
  });

  it('handles unscaled raw float numbers gracefully', () => {
    const raw = {
      time: 1794906000,
      open: 142.5,
      high: 146.0,
      low: 140.0,
      close: 144.2,
      volume: 12.5,
    };
    const candle = parseCandle(raw);

    expect(candle).not.toBeNull();
    expect(candle?.time).toBe(1794906000);
    expect(candle?.open).toBe(142.5);
    expect(candle?.high).toBe(146.0);
    expect(candle?.low).toBe(140.0);
    expect(candle?.close).toBe(144.2);
    expect(candle?.volume).toBe(12.5);
  });

  it('rejects invalid or corrupted candle inputs', () => {
    expect(parseCandle(null)).toBeNull();
    expect(parseCandle(undefined)).toBeNull();
    expect(parseCandle([])).toBeNull();
    expect(parseCandle([NaN, 'abc'])).toBeNull();
    expect(parseCandle({ t: 0, o: '10' })).toBeNull();
  });
});
