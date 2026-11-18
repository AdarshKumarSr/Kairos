'use client';

import React from 'react';
import Link from 'next/link';
import { BrandLogo } from './BrandLogo';
import { Activity } from 'lucide-react';

interface FooterProps {
  fluid?: boolean;
}

export function Footer({ fluid = false }: FooterProps) {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="w-full border-t border-line bg-surface/40 backdrop-blur-xs select-none transition-colors mt-auto">
      <div
        className={`${
          fluid ? 'px-4 sm:px-6' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'
        } py-10 flex flex-col gap-8`}
      >
        {/* Top Section */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-line/60">
          <div className="flex flex-col gap-2">
            <BrandLogo size="md" />
            <p className="text-xs text-muted max-w-sm">
              Institutional-grade deterministic spot exchange powered by in-memory matching and zero-float scaled arithmetic.
            </p>
          </div>

          {/* Engine Status Pill */}
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-surface2 border border-line text-xs font-mono text-text2 self-start md:self-auto">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-up opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-up" />
            </span>
            <span className="text-up font-medium">All systems normal</span>
            <span className="text-muted">|</span>
            <span className="text-muted flex items-center gap-1">
              <Activity className="w-3 h-3 text-accent" />
              &lt; 5μs match
            </span>
          </div>
        </div>

        {/* Links Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-6 text-xs">
          <div className="flex flex-col gap-2.5">
            <span className="font-semibold text-text uppercase tracking-wider text-[11px]">Markets & Trade</span>
            <Link href="/trade/SOL_USDT" className="text-muted hover:text-text transition-colors">
              SOL / USDT Spot
            </Link>
            <Link href="/trade/BTC_USDT" className="text-muted hover:text-text transition-colors">
              BTC / USDT Spot
            </Link>
            <Link href="/trade/ETH_USDT" className="text-muted hover:text-text transition-colors">
              ETH / USDT Spot
            </Link>
          </div>

          <div className="flex flex-col gap-2.5">
            <span className="font-semibold text-text uppercase tracking-wider text-[11px]">Account</span>
            <Link href="/wallet" className="text-muted hover:text-text transition-colors">
              Wallet & Balances
            </Link>
            <Link href="/orders" className="text-muted hover:text-text transition-colors">
              Orders & History
            </Link>
            <Link href="/profile" className="text-muted hover:text-text transition-colors">
              Profile
            </Link>
            <Link href="/settings" className="text-muted hover:text-text transition-colors">
              Appearance & Settings
            </Link>
          </div>

          <div className="flex flex-col gap-2.5">
            <span className="font-semibold text-text uppercase tracking-wider text-[11px]">Architecture</span>
            <span className="text-muted">Scaled BigInt ($10^8$)</span>
            <span className="text-muted">Redis Streams Order Queue</span>
            <span className="text-muted">TimescaleDB Timeseries</span>
            <span className="text-muted">Lightweight Charts v4</span>
          </div>

          <div className="flex flex-col gap-2.5">
            <span className="font-semibold text-text uppercase tracking-wider text-[11px]">Platform</span>
            <Link href="/" className="text-muted hover:text-text transition-colors">
              Home & Tickers
            </Link>
            <span className="text-muted">v0.1.0 (Phase 17)</span>
            <span className="text-muted">Simulated paper trading</span>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-4 border-t border-line/40 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-muted">
          <span>&copy; {currentYear} Kairos CEX. All rights reserved.</span>
          <div className="flex items-center gap-4 text-[11px]">
            <span>Deterministic Microsecond Engine</span>
            <span>&bull;</span>
            <span>Zero Float Precision</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
