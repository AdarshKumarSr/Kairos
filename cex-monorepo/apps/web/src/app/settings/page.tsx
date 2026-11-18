'use client';

import React, { useState } from 'react';
import { Navbar } from '../../components/Navbar';
import { Footer } from '../../components/Footer';
import { AccountLayout } from '../../components/account/AccountLayout';
import { useTheme, type KairosTheme } from '../../stores/useTheme';
import { Palette, Check, Monitor, Sliders, Volume2, ShieldAlert } from 'lucide-react';

interface ThemeCardData {
  id: KairosTheme;
  title: string;
  tagline: string;
  description: string;
  bgHex: string;
  surfaceHex: string;
  accentHex: string;
  upHex: string;
  downHex: string;
  isDark: boolean;
}

const THEME_CARDS: ThemeCardData[] = [
  {
    id: 'night',
    title: 'Night',
    tagline: 'OLED Deep Black',
    description: 'Deep midnight black designed for dark trading rooms and microsecond focus.',
    bgHex: '#0E0F14',
    surfaceHex: '#15171E',
    accentHex: '#8470FF',
    upHex: '#2EBD85',
    downHex: '#F6465D',
    isDark: true,
  },
  {
    id: 'paper',
    title: 'Paper',
    tagline: 'Warm Editorial Light',
    description: 'High-contrast warm editorial ivory inspired by financial broadsheets.',
    bgHex: '#F7F6F3',
    surfaceHex: '#FFFFFF',
    accentHex: '#5B3FFF',
    upHex: '#0E7A52',
    downHex: '#C4263D',
    isDark: false,
  },
  {
    id: 'mist',
    title: 'Mist',
    tagline: 'Cool Daylight Slate',
    description: 'Balanced cool grey daylight interface with reduced glare and crisp borders.',
    bgHex: '#EEF1F6',
    surfaceHex: '#FFFFFF',
    accentHex: '#5B3FFF',
    upHex: '#0E7A52',
    downHex: '#C4263D',
    isDark: false,
  },
  {
    id: 'dusk',
    title: 'Dusk',
    tagline: 'Twilight Cyber Navy',
    description: 'Deep navy twilight with vivid neon mint candlesticks and hot pink depth.',
    bgHex: '#14112B',
    surfaceHex: '#1C1840',
    accentHex: '#A594FF',
    upHex: '#3DD9A0',
    downHex: '#FF6B86',
    isDark: true,
  },
];

export default function SettingsPage() {
  const { theme, setTheme } = useTheme();

  // Local preferences states
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [confirmOrders, setConfirmOrders] = useState(false);

  return (
    <div className="min-h-screen bg-bg text-text flex flex-col font-sans">
      <Navbar />

      <AccountLayout>
        <div className="flex flex-col gap-8">
          {/* Header */}
          <div className="border-b border-line pb-4 flex flex-col gap-1">
            <h1 className="text-2xl font-bold tracking-tight text-text">Settings</h1>
            <p className="text-sm text-muted">
              Customize terminal themes, trading interface appearance, and workspace options.
            </p>
          </div>

          {/* Theme Section (Shifted from Navbar) */}
          <section className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <Palette className="w-5 h-5 text-accent" />
              <h2 className="text-lg font-semibold text-text">Color Theme & Appearance</h2>
            </div>
            <p className="text-xs text-muted">
              Select your color theme. Changes apply instantly across charts, order book ladders, and financial tables.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2">
              {THEME_CARDS.map((card) => {
                const isSelected = theme === card.id;

                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setTheme(card.id)}
                    className={`p-5 rounded-2xl border text-left transition-all relative flex flex-col gap-3 group ${
                      isSelected
                        ? 'border-accent bg-accent-soft/30 shadow-md ring-2 ring-accent/30'
                        : 'border-line bg-surface hover:border-line2 hover:bg-surface2/60'
                    }`}
                  >
                    {/* Active check pill */}
                    {isSelected && (
                      <span className="absolute top-4 right-4 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-accent text-on-accent shadow-xs">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        Active
                      </span>
                    )}

                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-base font-bold text-text group-hover:text-accent transition-colors">
                          {card.title}
                        </div>
                        <div className="text-xs text-muted font-medium">{card.tagline}</div>
                      </div>
                    </div>

                    <p className="text-xs text-muted leading-relaxed">
                      {card.description}
                    </p>

                    {/* Palette Swatches */}
                    <div className="pt-2 flex items-center gap-2 mt-auto">
                      <span
                        className="w-6 h-6 rounded-md border border-line shadow-inner flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{ backgroundColor: card.bgHex }}
                        title="Background"
                      />
                      <span
                        className="w-6 h-6 rounded-md border border-line shadow-inner flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{ backgroundColor: card.surfaceHex }}
                        title="Surface"
                      />
                      <span
                        className="w-6 h-6 rounded-md border border-line shadow-inner flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{ backgroundColor: card.accentHex }}
                        title="Accent"
                      />
                      <span
                        className="w-6 h-6 rounded-md border border-line shadow-inner flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{ backgroundColor: card.upHex }}
                        title="Candle Up"
                      />
                      <span
                        className="w-6 h-6 rounded-md border border-line shadow-inner flex items-center justify-center text-[10px] font-mono font-bold"
                        style={{ backgroundColor: card.downHex }}
                        title="Candle Down"
                      />
                      <span className="text-[11px] text-muted ml-2 font-mono">
                        {card.isDark ? 'Dark Mode' : 'Light Mode'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Terminal Preferences Section */}
          <section className="flex flex-col gap-4 pt-4 border-t border-line">
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-accent" />
              <h2 className="text-lg font-semibold text-text">Trading Preferences</h2>
            </div>

            <div className="flex flex-col divide-y divide-line/60 rounded-2xl bg-surface border border-line overflow-hidden">
              {/* Sound alerts toggle */}
              <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Volume2 className="w-5 h-5 text-accent mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-text">Order Execution Audio</div>
                    <div className="text-xs text-muted">
                      Play audio confirmation chime whenever an order matches or is filled.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((prev) => !prev)}
                  className={`w-11 h-6 rounded-full transition-colors relative focus:outline-hidden ${
                    soundEnabled ? 'bg-accent' : 'bg-surface2 border border-line'
                  }`}
                  aria-label="Toggle Sound"
                >
                  <span
                    className={`inline-block w-4 h-4 rounded-full bg-white transition-transform ${
                      soundEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Order Confirmation modal toggle */}
              <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-accent mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-text">Order Confirmation Prompt</div>
                    <div className="text-xs text-muted">
                      Prompt a confirmation modal before placing large market orders.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmOrders((prev) => !prev)}
                  className={`w-11 h-6 rounded-full transition-colors relative focus:outline-hidden ${
                    confirmOrders ? 'bg-accent' : 'bg-surface2 border border-line'
                  }`}
                  aria-label="Toggle Order Confirmation"
                >
                  <span
                    className={`inline-block w-4 h-4 rounded-full bg-white transition-transform ${
                      confirmOrders ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Engine precision info */}
              <div className="p-4 sm:p-5 flex items-center justify-between gap-4 bg-surface2/30">
                <div className="flex items-start gap-3">
                  <Monitor className="w-5 h-5 text-muted mt-0.5" />
                  <div>
                    <div className="text-sm font-medium text-text">Precision & Matching Mode</div>
                    <div className="text-xs text-muted">
                      Deterministic $10^8$ fixed-point arithmetic running under microsecond sequence engine.
                    </div>
                  </div>
                </div>
                <span className="text-xs font-mono font-semibold px-2 py-1 rounded bg-surface border border-line text-accent shrink-0">
                  Fixed-Point 8DP
                </span>
              </div>
            </div>
          </section>
        </div>
      </AccountLayout>

      <Footer />
    </div>
  );
}
