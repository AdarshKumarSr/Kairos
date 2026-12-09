'use client';

import React, { useState } from 'react';
import { MarketStatus, type MarketConfig } from '@cex/types';
import { api, type AdminAssetDto } from '../../lib/api';
import { formatQty, parseInputToScaled } from '../../lib/format';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import {
  Archive,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';

interface MarketManagementTabProps {
  markets: MarketConfig[];
  assets: AdminAssetDto[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
}

export function MarketManagementTab({
  markets,
  assets,
  onRefresh,
  onStatusMessage,
}: MarketManagementTabProps) {
  const [actionLoadingMarket, setActionLoadingMarket] = useState<string | null>(null);

  // Create market modal
  const [createOpen, setCreateOpen] = useState(false);
  const [baseAsset, setBaseAsset] = useState('SOL');
  const [quoteAsset, setQuoteAsset] = useState('USDT');
  const [symbol, setSymbol] = useState('SOL_USDT');
  const [tickSizeInput, setTickSizeInput] = useState('0.01');
  const [lotSizeInput, setLotSizeInput] = useState('0.01');
  const [minQtyInput, setMinQtyInput] = useState('');
  const [maxQtyInput, setMaxQtyInput] = useState('');
  const [minNotionalInput, setMinNotionalInput] = useState('5');
  const [makerFeeInput, setMakerFeeInput] = useState('8');
  const [takerFeeInput, setTakerFeeInput] = useState('10');
  const [initialStatus, setInitialStatus] = useState<'DRAFT' | 'ACTIVE'>('DRAFT');
  const [isCreating, setIsCreating] = useState(false);

  // Edit market modal
  const [editOpen, setEditOpen] = useState(false);
  const [selectedMarket, setSelectedMarket] = useState<MarketConfig | null>(null);
  const [editTickInput, setEditTickInput] = useState('');
  const [editLotInput, setEditLotInput] = useState('');
  const [editMinQtyInput, setEditMinQtyInput] = useState('');
  const [editMaxQtyInput, setEditMaxQtyInput] = useState('');
  const [editMinNotionalInput, setEditMinNotionalInput] = useState('');
  const [editMakerFee, setEditMakerFee] = useState('8');
  const [editTakerFee, setEditTakerFee] = useState('10');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Retire confirm
  const [retireTarget, setRetireTarget] = useState<MarketConfig | null>(null);

  const handleCreateMarket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsCreating(true);
      onStatusMessage(null);
      await api.admin.createMarket({
        symbol: symbol.trim().toUpperCase(),
        baseAsset: baseAsset.trim().toUpperCase(),
        quoteAsset: quoteAsset.trim().toUpperCase(),
        tickSize: parseInputToScaled(tickSizeInput).toString(),
        lotSize: parseInputToScaled(lotSizeInput).toString(),
        minQty: minQtyInput.trim() ? parseInputToScaled(minQtyInput).toString() : undefined,
        maxQty: maxQtyInput.trim() ? parseInputToScaled(maxQtyInput).toString() : undefined,
        minNotional: parseInputToScaled(minNotionalInput).toString(),
        makerFeeBps: Number(makerFeeInput),
        takerFeeBps: Number(takerFeeInput),
        status: initialStatus,
      });
      onStatusMessage({
        text: `Market ${symbol.trim().toUpperCase()} created (${initialStatus}).`,
        type: 'success',
      });
      setCreateOpen(false);
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to create market.',
        type: 'error',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const openEditMarket = (m: MarketConfig) => {
    setSelectedMarket(m);
    setEditTickInput(formatQty(m.tickSize, 8).replace(/\.?0+$/, ''));
    setEditLotInput(formatQty(m.lotSize, 8).replace(/\.?0+$/, ''));
    setEditMinQtyInput(m.minQty ? formatQty(m.minQty, 8).replace(/\.?0+$/, '') : '');
    setEditMaxQtyInput(m.maxQty ? formatQty(m.maxQty, 8).replace(/\.?0+$/, '') : '');
    setEditMinNotionalInput(formatQty(m.minNotional, 8).replace(/\.?0+$/, ''));
    setEditMakerFee(String(m.makerFeeBps));
    setEditTakerFee(String(m.takerFeeBps));
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMarket) return;
    try {
      setIsSavingEdit(true);
      onStatusMessage(null);
      await api.admin.updateMarket(selectedMarket.symbol, {
        tickSize: parseInputToScaled(editTickInput).toString(),
        lotSize: parseInputToScaled(editLotInput).toString(),
        minQty: editMinQtyInput.trim() ? parseInputToScaled(editMinQtyInput).toString() : null,
        maxQty: editMaxQtyInput.trim() ? parseInputToScaled(editMaxQtyInput).toString() : null,
        minNotional: parseInputToScaled(editMinNotionalInput).toString(),
        makerFeeBps: Number(editMakerFee),
        takerFeeBps: Number(editTakerFee),
      });
      onStatusMessage({ text: `Market ${selectedMarket.symbol} updated.`, type: 'success' });
      setEditOpen(false);
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to update market configuration.',
        type: 'error',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleLifecycle = async (
    m: MarketConfig,
    action: 'activate' | 'halt' | 'resume' | 'retire'
  ) => {
    try {
      setActionLoadingMarket(m.symbol);
      onStatusMessage(null);
      if (action === 'activate') {
        await api.admin.activateMarket(m.symbol);
        onStatusMessage({ text: `Market ${m.symbol} activated and synced with engine.`, type: 'success' });
      } else if (action === 'halt') {
        await api.admin.haltMarket(m.symbol);
        onStatusMessage({
          text: `Market ${m.symbol} halted. New orders blocked; existing open orders may still be cancelled.`,
          type: 'success',
        });
      } else if (action === 'resume') {
        await api.admin.resumeMarket(m.symbol);
        onStatusMessage({ text: `Market ${m.symbol} resumed.`, type: 'success' });
      } else {
        await api.admin.retireMarket(m.symbol);
        onStatusMessage({ text: `Market ${m.symbol} retired.`, type: 'success' });
        setRetireTarget(null);
      }
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : `Failed to ${action} market ${m.symbol}.`,
        type: 'error',
      });
    } finally {
      setActionLoadingMarket(null);
    }
  };

  return (
    <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-text">Market Configuration & Lifecycle</h2>
          <p className="text-[11px] text-muted">
            Create trading pairs, edit tick/lot/fee rules, and synchronize status with the engine.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            if (assets.length >= 2) {
              const b = assets[0]!.symbol;
              const q = assets.find((a) => a.symbol === 'USDT')?.symbol ?? assets[1]!.symbol;
              setBaseAsset(b);
              setQuoteAsset(q);
              setSymbol(`${b}_${q}`);
            }
            setCreateOpen(true);
          }}
        >
          <Plus className="w-3.5 h-3.5 mr-1" />
          New Market
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted font-medium bg-surface2">
              <th className="py-2.5 px-5">Market</th>
              <th className="py-2.5 px-5">Tick / Lot</th>
              <th className="py-2.5 px-5">Min / Max Qty</th>
              <th className="py-2.5 px-5">Min Notional</th>
              <th className="py-2.5 px-5">Fees (M / T)</th>
              <th className="py-2.5 px-5">Status</th>
              <th className="py-2.5 px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/40 text-xs">
            {markets.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-muted">
                  No markets configured.
                </td>
              </tr>
            ) : (
              markets.map((m) => (
                <tr key={m.symbol} className="hover:bg-surface2/40 transition-colors">
                  <td className="py-3 px-5">
                    <div className="font-semibold text-text">{m.symbol}</div>
                    <div className="text-[11px] text-muted">
                      {m.baseAsset}/{m.quoteAsset} {m.version ? `· v${m.version}` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-5 font-mono text-muted">
                    {formatQty(m.tickSize, 4)} / {formatQty(m.lotSize, 4)}
                  </td>
                  <td className="py-3 px-5 font-mono text-muted">
                    {m.minQty ? formatQty(m.minQty, 4) : '—'} /{' '}
                    {m.maxQty ? formatQty(m.maxQty, 4) : '∞'}
                  </td>
                  <td className="py-3 px-5 font-mono text-muted">
                    {formatQty(m.minNotional, 2)} {m.quoteAsset}
                  </td>
                  <td className="py-3 px-5 font-mono text-muted">
                    {m.makerFeeBps} / {m.takerFeeBps} bps
                  </td>
                  <td className="py-3 px-5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        m.status === MarketStatus.ACTIVE
                          ? 'bg-up/15 text-up'
                          : m.status === MarketStatus.DRAFT
                            ? 'bg-accent/15 text-accent'
                            : m.status === MarketStatus.HALTED
                              ? 'bg-amber-500/15 text-amber-400'
                              : 'bg-down/15 text-down'
                      }`}
                    >
                      {m.status}
                    </span>
                  </td>
                  <td className="py-3 px-5 text-right">
                    {m.status !== MarketStatus.RETIRED && m.status !== MarketStatus.DELISTED ? (
                      <div className="flex items-center justify-end gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openEditMarket(m)}>
                          <SlidersHorizontal className="w-3.5 h-3.5 mr-1" />
                          Edit
                        </Button>
                        {m.status === MarketStatus.DRAFT ? (
                          <Button
                            variant="primary"
                            size="sm"
                            isLoading={actionLoadingMarket === m.symbol}
                            onClick={() => handleLifecycle(m, 'activate')}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                            Activate
                          </Button>
                        ) : m.status === MarketStatus.ACTIVE ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            isLoading={actionLoadingMarket === m.symbol}
                            onClick={() => handleLifecycle(m, 'halt')}
                          >
                            <PauseCircle className="w-3.5 h-3.5 mr-1" />
                            Halt
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            isLoading={actionLoadingMarket === m.symbol}
                            onClick={() => handleLifecycle(m, 'resume')}
                          >
                            <PlayCircle className="w-3.5 h-3.5 mr-1" />
                            Resume
                          </Button>
                        )}
                        <Button variant="danger" size="sm" onClick={() => setRetireTarget(m)}>
                          <Archive className="w-3.5 h-3.5 mr-1" />
                          Retire
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted italic">Retired</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Market Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Trading Pair">
        <form onSubmit={handleCreateMarket} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Base Asset</label>
              <select
                value={baseAsset}
                onChange={(e) => {
                  const val = e.target.value;
                  setBaseAsset(val);
                  setSymbol(`${val}_${quoteAsset}`);
                }}
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text"
              >
                {assets.map((a) => (
                  <option key={a.id} value={a.symbol}>
                    {a.symbol} ({a.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Quote Asset</label>
              <select
                value={quoteAsset}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuoteAsset(val);
                  setSymbol(`${baseAsset}_${val}`);
                }}
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text"
              >
                {assets.map((a) => (
                  <option key={a.id} value={a.symbol}>
                    {a.symbol} ({a.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Input
            label="Market Symbol"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            required
          />
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Tick Size"
              value={tickSizeInput}
              onChange={(e) => setTickSizeInput(e.target.value)}
              required
            />
            <Input
              label="Lot Size"
              value={lotSizeInput}
              onChange={(e) => setLotSizeInput(e.target.value)}
              required
            />
            <Input
              label="Min Notional"
              value={minNotionalInput}
              onChange={(e) => setMinNotionalInput(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Min Qty (optional)"
              value={minQtyInput}
              onChange={(e) => setMinQtyInput(e.target.value)}
            />
            <Input
              label="Max Qty (optional)"
              value={maxQtyInput}
              onChange={(e) => setMaxQtyInput(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Maker Fee (bps)"
              type="number"
              min={0}
              max={1000}
              value={makerFeeInput}
              onChange={(e) => setMakerFeeInput(e.target.value)}
              required
            />
            <Input
              label="Taker Fee (bps)"
              type="number"
              min={0}
              max={1000}
              value={takerFeeInput}
              onChange={(e) => setTakerFeeInput(e.target.value)}
              required
            />
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Initial Status</label>
              <select
                value={initialStatus}
                onChange={(e) => setInitialStatus(e.target.value as 'DRAFT' | 'ACTIVE')}
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="ACTIVE">ACTIVE</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isCreating}>
              Create Market
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Market Modal */}
      <Modal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        title={`Edit Market (${selectedMarket?.symbol ?? ''})`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Tick Size"
              value={editTickInput}
              onChange={(e) => setEditTickInput(e.target.value)}
              required
            />
            <Input
              label="Lot Size"
              value={editLotInput}
              onChange={(e) => setEditLotInput(e.target.value)}
              required
            />
            <Input
              label="Min Notional"
              value={editMinNotionalInput}
              onChange={(e) => setEditMinNotionalInput(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Min Qty (optional)"
              value={editMinQtyInput}
              onChange={(e) => setEditMinQtyInput(e.target.value)}
            />
            <Input
              label="Max Qty (optional)"
              value={editMaxQtyInput}
              onChange={(e) => setEditMaxQtyInput(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Maker Fee (bps)"
              type="number"
              min={0}
              max={1000}
              value={editMakerFee}
              onChange={(e) => setEditMakerFee(e.target.value)}
              required
            />
            <Input
              label="Taker Fee (bps)"
              type="number"
              min={0}
              max={1000}
              value={editTakerFee}
              onChange={(e) => setEditTakerFee(e.target.value)}
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isSavingEdit}>
              Save & Sync
            </Button>
          </div>
        </form>
      </Modal>

      {/* Retire Confirmation */}
      <Modal
        isOpen={retireTarget !== null}
        onClose={() => setRetireTarget(null)}
        title={`Retire Market ${retireTarget?.symbol ?? ''}`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-muted">
            Retiring <strong className="text-text">{retireTarget?.symbol}</strong> permanently
            stops new orders on this market while keeping historical trades and allowing any open
            orders to be cancelled.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRetireTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={actionLoadingMarket === retireTarget?.symbol}
              onClick={() => retireTarget && handleLifecycle(retireTarget, 'retire')}
            >
              Confirm Retire
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
