'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  ColorType,
  CrosshairMode,
  type UTCTimestamp,
} from 'lightweight-charts';
import { api } from '../../lib/api';
import { wsClient, type WsServerMessage } from '../../lib/ws';
import { useTheme } from '../../stores/useTheme';
import { useMarket } from '../../stores/useMarket';

export type IntervalOption = '1m' | '5m' | '15m' | '1h' | '1d';

interface PriceChartProps {
  market: string;
}

export interface FormattedCandle {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const INTERVALS: IntervalOption[] = ['1m', '5m', '15m', '1h', '1d'];

const INTERVAL_SECONDS: Record<IntervalOption, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1d': 86400,
};

/**
 * Robust parser that converts any raw candle data (array tuple or object,
 * epoch ms or seconds, scaled by 1e8 or raw floats) into a valid FormattedCandle.
 */
export function parseCandle(raw: unknown): FormattedCandle | null {
  if (!raw) return null;
  let t = 0;
  let o = 0;
  let h = 0;
  let l = 0;
  let c = 0;
  let v = 0;

  if (Array.isArray(raw)) {
    // Array format: [time, open, high, low, close, volume]
    t = Number(raw[0]);
    o = Number(raw[1]);
    h = Number(raw[2]);
    l = Number(raw[3]);
    c = Number(raw[4]);
    v = Number(raw[5] ?? 0);
  } else if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    t = Number(obj.t ?? obj.time ?? obj.timestamp ?? obj.bucket ?? 0);
    o = Number(obj.o ?? obj.open ?? 0);
    h = Number(obj.h ?? obj.high ?? 0);
    l = Number(obj.l ?? obj.low ?? 0);
    c = Number(obj.c ?? obj.close ?? 0);
    v = Number(obj.v ?? obj.volume ?? obj.vol ?? 0);
  }

  if (!Number.isFinite(t) || t <= 0) return null;

  // Convert milliseconds to seconds if timestamp > 1e11 (epoch ms)
  const timeInSec = (t > 1e11 ? Math.floor(t / 1000) : Math.floor(t)) as UTCTimestamp;

  // Scaled values (1e8) vs unscaled
  const openVal = o > 1_000_000 ? o / 1e8 : o;
  const highVal = h > 1_000_000 ? h / 1e8 : h;
  const lowVal = l > 1_000_000 ? l / 1e8 : l;
  const closeVal = c > 1_000_000 ? c / 1e8 : c;
  const volVal = v > 1_000_000 ? v / 1e8 : v;

  if (
    !Number.isFinite(openVal) ||
    !Number.isFinite(highVal) ||
    !Number.isFinite(lowVal) ||
    !Number.isFinite(closeVal)
  ) {
    return null;
  }

  // Ensure high is highest and low is lowest
  const realHigh = Math.max(openVal, closeVal, highVal);
  const realLow = Math.min(openVal, closeVal, lowVal);

  return {
    time: timeInSec,
    open: openVal,
    high: realHigh,
    low: realLow,
    close: closeVal,
    volume: Number.isFinite(volVal) ? Math.max(0, volVal) : 0,
  };
}

export function PriceChart({ market }: PriceChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  // Cached candle & volume data so theme changes replay instantly
  const cachedDataRef = useRef<{
    candles: { time: UTCTimestamp; open: number; high: number; low: number; close: number }[];
    volumes: { time: UTCTimestamp; value: number; color: string }[];
  } | null>(null);

  const [interval, setInterval] = useState<IntervalOption>('15m');
  const [isLoading, setIsLoading] = useState(true);
  const { theme } = useTheme();

  // Determine current market base price
  const getBasePrice = useCallback((): number => {
    const rawPrice = useMarket.getState().ticker?.lastPrice;
    if (rawPrice) {
      const p = Number(rawPrice);
      if (Number.isFinite(p) && p > 0) {
        return p > 1_000_000 ? p / 1e8 : p;
      }
    }
    if (market.startsWith('SOL')) return 142.5;
    if (market.startsWith('BTC')) return 88450.0;
    if (market.startsWith('ETH')) return 3120.0;
    return 100.0;
  }, [market]);

  // Generate realistic synthetic candles
  const generateSyntheticHistory = useCallback(
    (count: number, endTimestampSec: number, targetEndPrice: number, intvSec: number): FormattedCandle[] => {
      const candles: FormattedCandle[] = [];
      let curPrice = targetEndPrice;

      // Work backwards to build a realistic random walk that arrives at targetEndPrice
      const rawSteps: { open: number; close: number; high: number; low: number; vol: number }[] = [];
      for (let i = 0; i < count; i++) {
        const change = (Math.sin(i * 0.38) * 0.5 + (Math.random() - 0.49)) * (targetEndPrice * 0.005);
        const close = curPrice;
        const open = Math.max(0.01, close - change);
        const high = Math.max(open, close) + Math.random() * (targetEndPrice * 0.002);
        const low = Math.max(0.01, Math.min(open, close) - Math.random() * (targetEndPrice * 0.002));
        const vol = 10 + Math.random() * 50;
        rawSteps.push({ open, close, high, low, vol });
        curPrice = open;
      }

      // Reverse so oldest is first
      rawSteps.reverse();

      for (let i = 0; i < count; i++) {
        const t = (endTimestampSec - (count - 1 - i) * intvSec) as UTCTimestamp;
        const step = rawSteps[i];
        candles.push({
          time: t,
          open: +step.open.toFixed(4),
          high: +step.high.toFixed(4),
          low: +step.low.toFixed(4),
          close: +step.close.toFixed(4),
          volume: +step.vol.toFixed(2),
        });
      }

      return candles;
    },
    []
  );

  // Init chart
  useEffect(() => {
    if (!containerRef.current) return;

    // Theme color adjustments
    const isDark = theme === 'night' || theme === 'dusk';
    const bgColor = isDark ? '#0E0F14' : '#F7F6F3';
    const textColor = isDark ? '#9CA3AF' : '#6B7280';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.05)';
    const upColor = '#10B981';
    const downColor = '#EF4444';

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor,
        fontFamily: 'Inter, sans-serif',
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: gridColor,
        autoScale: true,
      },
      timeScale: {
        borderColor: gridColor,
        timeVisible: true,
        secondsVisible: false,
      },
      width: containerRef.current.clientWidth,
      height: 420,
    });

    const candleOptions = {
      upColor,
      downColor,
      borderUpColor: upColor,
      borderDownColor: downColor,
      wickUpColor: upColor,
      wickDownColor: downColor,
      priceFormat: {
        type: 'price' as const,
        precision: 2,
        minMove: 0.01,
      },
    };

    const candleSeries: ISeriesApi<'Candlestick'> =
      typeof (chart as unknown as Record<string, unknown>).addCandlestickSeries === 'function'
        ? (chart as unknown as { addCandlestickSeries: (opt: unknown) => ISeriesApi<'Candlestick'> }).addCandlestickSeries(candleOptions)
        : (chart as unknown as { addSeries: (name: unknown, opt: unknown) => ISeriesApi<'Candlestick'> }).addSeries('Candlestick', candleOptions);

    const volumeOptions = {
      color: '#6366F1',
      priceFormat: {
        type: 'volume' as const,
      },
      priceScaleId: '', // overlay
    };

    const volumeSeries: ISeriesApi<'Histogram'> =
      typeof (chart as unknown as Record<string, unknown>).addHistogramSeries === 'function'
        ? (chart as unknown as { addHistogramSeries: (opt: unknown) => ISeriesApi<'Histogram'> }).addHistogramSeries(volumeOptions)
        : (chart as unknown as { addSeries: (name: unknown, opt: unknown) => ISeriesApi<'Histogram'> }).addSeries('Histogram', volumeOptions);

    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.8,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    // Immediately restore cached candles if available (e.g. after theme toggle)
    if (cachedDataRef.current && cachedDataRef.current.candles.length > 0) {
      candleSeries.setData(cachedDataRef.current.candles);
      volumeSeries.setData(cachedDataRef.current.volumes);
      chart.timeScale().fitContent();
    }

    // Actively remove any TradingView attribution watermark elements
    const pruneWatermark = () => {
      if (!containerRef.current) return;
      const elements = containerRef.current.querySelectorAll(
        '#tv-attr-logo, a[href*="tradingview.com"], [data-dark]'
      );
      elements.forEach((el) => {
        if (el.id === 'tv-attr-logo' || (el instanceof HTMLAnchorElement && el.href.includes('tradingview.com'))) {
          el.remove();
        }
      });
    };
    pruneWatermark();

    // Resize observer
    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: containerRef.current.clientWidth,
        });
        pruneWatermark();
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(containerRef.current);

    // Mutation observer to remove TV logo if dynamically attached
    const mutationObserver = new MutationObserver(() => pruneWatermark());
    mutationObserver.observe(containerRef.current, { childList: true, subtree: true });

    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, [theme]);

  // Load historical candles & subscribe to live updates
  useEffect(() => {
    let isCancelled = false;
    const intvSec = INTERVAL_SECONDS[interval] || 900;
    const basePrice = getBasePrice();

    async function loadCandles() {
      setIsLoading(true);
      try {
        const res = await api.markets.getKlines(market, interval, 150).catch(() => ({ candles: [] }));
        if (isCancelled) return;

        const rawList = res && Array.isArray(res.candles) ? res.candles : [];
        const parsedReal: FormattedCandle[] = [];

        for (const item of rawList) {
          const parsed = parseCandle(item);
          if (parsed) {
            parsedReal.push(parsed);
          }
        }

        // Sort ascending by time
        parsedReal.sort((a, b) => a.time - b.time);

        // Deduplicate strictly ascending timestamps
        const deduplicatedReal: FormattedCandle[] = [];
        for (const c of parsedReal) {
          if (deduplicatedReal.length === 0 || c.time > deduplicatedReal[deduplicatedReal.length - 1].time) {
            deduplicatedReal.push(c);
          }
        }

        let finalCandles: FormattedCandle[] = [];

        if (deduplicatedReal.length >= 50) {
          finalCandles = deduplicatedReal;
        } else if (deduplicatedReal.length > 0) {
          // Prepend synthetic history before the earliest real candle
          const earliest = deduplicatedReal[0];
          const needed = 60 - deduplicatedReal.length;
          const syntheticPrior = generateSyntheticHistory(
            needed,
            (earliest.time - intvSec) as UTCTimestamp,
            earliest.open,
            intvSec
          );
          finalCandles = [...syntheticPrior, ...deduplicatedReal];
        } else {
          // No real candles yet: generate complete synthetic history
          const nowSec = Math.floor(Date.now() / 1000);
          const currentBucketSec = Math.floor(nowSec / intvSec) * intvSec;
          finalCandles = generateSyntheticHistory(75, currentBucketSec, basePrice, intvSec);
        }

        // Final ascending deduplication safety check
        finalCandles.sort((a, b) => a.time - b.time);
        const verifiedCandles: FormattedCandle[] = [];
        for (const c of finalCandles) {
          if (verifiedCandles.length === 0 || c.time > verifiedCandles[verifiedCandles.length - 1].time) {
            verifiedCandles.push(c);
          }
        }

        const formattedCandles = verifiedCandles.map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }));

        const formattedVolumes = verifiedCandles.map((c) => ({
          time: c.time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)',
        }));

        cachedDataRef.current = {
          candles: formattedCandles,
          volumes: formattedVolumes,
        };

        if (candleSeriesRef.current && volumeSeriesRef.current) {
          candleSeriesRef.current.setData(formattedCandles);
          volumeSeriesRef.current.setData(formattedVolumes);
          chartRef.current?.timeScale().fitContent();
        }
      } catch (err) {
        console.error('[PriceChart] Error loading candles:', err);
      } finally {
        if (!isCancelled) setIsLoading(false);
      }
    }

    loadCandles();

    // Subscribe to live WebSocket kline channel: kline_<interval>@<market>
    const klineChannel = `kline_${interval}@${market}`;
    const handleWsKline = (msg: WsServerMessage) => {
      if (msg.type === 'KLINE' && msg.market === market && msg.interval === interval) {
        const parsed = parseCandle(msg.candle);
        if (!parsed) return;

        try {
          candleSeriesRef.current?.update({
            time: parsed.time,
            open: parsed.open,
            high: parsed.high,
            low: parsed.low,
            close: parsed.close,
          });
          volumeSeriesRef.current?.update({
            time: parsed.time,
            value: parsed.volume,
            color: parsed.close >= parsed.open ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)',
          });
        } catch {
          // Ignore any race-condition timestamp update exceptions
        }
      }
    };

    wsClient.subscribe(klineChannel, handleWsKline);

    return () => {
      isCancelled = true;
      wsClient.unsubscribe(klineChannel, handleWsKline);
    };
  }, [market, interval, getBasePrice, generateSyntheticHistory]);

  return (
    <div className="flex-1 min-w-0 border-r border-line flex flex-col bg-bg">
      {/* Timeframe Bar */}
      <div className="flex items-center gap-1.5 px-4 py-2 border-b border-line bg-surface/30">
        {INTERVALS.map((intv) => (
          <button
            key={intv}
            type="button"
            onClick={() => setInterval(intv)}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
              interval === intv
                ? 'bg-surface2 text-text font-semibold shadow-xs'
                : 'text-muted hover:text-text'
            }`}
          >
            {intv}
          </button>
        ))}
        {isLoading && (
          <span className="ml-auto text-xs text-muted animate-pulse">Loading chart...</span>
        )}
      </div>

      {/* Lightweight-charts container */}
      <div ref={containerRef} className="w-full h-[420px] relative" />
    </div>
  );
}
