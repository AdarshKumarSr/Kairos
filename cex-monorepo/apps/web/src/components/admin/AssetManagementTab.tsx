'use client';

import React, { useMemo, useState } from 'react';
import { api, type AdminAssetDto, type AssetStatusDto } from '../../lib/api';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { Archive, Edit3, PauseCircle, PlayCircle, Plus, Search } from 'lucide-react';

interface AssetManagementTabProps {
  assets: AdminAssetDto[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
}

export function AssetManagementTab({
  assets,
  onRefresh,
  onStatusMessage,
}: AssetManagementTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | AssetStatusDto>('');
  const [actionLoadingSymbol, setActionLoadingSymbol] = useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newSymbol, setNewSymbol] = useState('');
  const [newName, setNewName] = useState('');
  const [newDecimals, setNewDecimals] = useState('8');
  const [newDescription, setNewDescription] = useState('');
  const [newStatus, setNewStatus] = useState<'ACTIVE' | 'SUSPENDED'>('ACTIVE');
  const [isCreating, setIsCreating] = useState(false);

  // Edit modal
  const [editOpen, setEditOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AdminAssetDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editDecimals, setEditDecimals] = useState('8');
  const [editDescription, setEditDescription] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Retire confirm modal
  const [retireTarget, setRetireTarget] = useState<AdminAssetDto | null>(null);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.symbol.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        (a.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [assets, search, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsCreating(true);
      onStatusMessage(null);
      await api.admin.createAsset({
        symbol: newSymbol.trim().toUpperCase(),
        name: newName.trim(),
        decimals: Number(newDecimals),
        description: newDescription.trim() || undefined,
        status: newStatus,
      });
      onStatusMessage({ text: `Asset ${newSymbol.trim().toUpperCase()} created.`, type: 'success' });
      setCreateOpen(false);
      setNewSymbol('');
      setNewName('');
      setNewDecimals('8');
      setNewDescription('');
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to create asset.',
        type: 'error',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const openEdit = (asset: AdminAssetDto) => {
    setEditingAsset(asset);
    setEditName(asset.name);
    setEditDecimals(String(asset.decimals));
    setEditDescription(asset.description ?? '');
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAsset) return;
    try {
      setIsSavingEdit(true);
      onStatusMessage(null);
      await api.admin.updateAsset(editingAsset.symbol, {
        name: editName.trim(),
        decimals: Number(editDecimals),
        description: editDescription.trim() ? editDescription.trim() : null,
      });
      onStatusMessage({ text: `Asset ${editingAsset.symbol} updated.`, type: 'success' });
      setEditOpen(false);
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to update asset.',
        type: 'error',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleStatusChange = async (
    asset: AdminAssetDto,
    action: 'activate' | 'suspend' | 'retire'
  ) => {
    try {
      setActionLoadingSymbol(asset.symbol);
      onStatusMessage(null);
      if (action === 'activate') {
        await api.admin.activateAsset(asset.symbol);
        onStatusMessage({ text: `Asset ${asset.symbol} activated.`, type: 'success' });
      } else if (action === 'suspend') {
        await api.admin.suspendAsset(asset.symbol);
        onStatusMessage({ text: `Asset ${asset.symbol} suspended.`, type: 'success' });
      } else {
        await api.admin.retireAsset(asset.symbol);
        onStatusMessage({
          text: `Asset ${asset.symbol} retired (historical records preserved).`,
          type: 'success',
        });
        setRetireTarget(null);
      }
      await onRefresh();
    } catch (err: unknown) {
      onStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to update asset lifecycle.',
        type: 'error',
      });
    } finally {
      setActionLoadingSymbol(null);
    }
  };

  return (
    <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-text">Exchange Assets</h2>
          <p className="text-[11px] text-muted">
            Configure supported assets, decimal precision, and lifecycle state.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search symbol or name..."
              className="pl-7 pr-3 py-1.5 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
            />
          </div>
          <select
            aria-label="Filter Asset Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as '' | AssetStatusDto)}
            className="px-2.5 py-1.5 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
          >
            <option value="">All Statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="SUSPENDED">SUSPENDED</option>
            <option value="RETIRED">RETIRED</option>
          </select>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="w-3.5 h-3.5 mr-1" />
            New Asset
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted font-medium bg-surface2">
              <th className="py-2.5 px-5">Symbol</th>
              <th className="py-2.5 px-5">Name</th>
              <th className="py-2.5 px-5">Decimals</th>
              <th className="py-2.5 px-5">Description</th>
              <th className="py-2.5 px-5">Status</th>
              <th className="py-2.5 px-5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/40 text-xs">
            {filteredAssets.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-muted">
                  No matching assets found.
                </td>
              </tr>
            ) : (
              filteredAssets.map((a) => (
                <tr key={a.id} className="hover:bg-surface2/40 transition-colors">
                  <td className="py-3 px-5 font-mono font-semibold text-text">{a.symbol}</td>
                  <td className="py-3 px-5 text-text">{a.name}</td>
                  <td className="py-3 px-5 font-mono text-muted">{a.decimals}</td>
                  <td className="py-3 px-5 text-muted max-w-xs truncate">
                    {a.description ?? '—'}
                  </td>
                  <td className="py-3 px-5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        a.status === 'ACTIVE'
                          ? 'bg-up/15 text-up'
                          : a.status === 'SUSPENDED'
                            ? 'bg-amber-500/15 text-amber-400'
                            : 'bg-down/15 text-down'
                      }`}
                    >
                      {a.status}
                    </span>
                  </td>
                  <td className="py-3 px-5 text-right">
                    {a.status !== 'RETIRED' ? (
                      <div className="flex items-center justify-end gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openEdit(a)}>
                          <Edit3 className="w-3.5 h-3.5 mr-1" />
                          Edit
                        </Button>
                        {a.status === 'ACTIVE' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            isLoading={actionLoadingSymbol === a.symbol}
                            onClick={() => handleStatusChange(a, 'suspend')}
                          >
                            <PauseCircle className="w-3.5 h-3.5 mr-1" />
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            size="sm"
                            isLoading={actionLoadingSymbol === a.symbol}
                            onClick={() => handleStatusChange(a, 'activate')}
                          >
                            <PlayCircle className="w-3.5 h-3.5 mr-1" />
                            Activate
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setRetireTarget(a)}
                        >
                          <Archive className="w-3.5 h-3.5 mr-1" />
                          Retire
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted italic">Historical only</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Asset Modal */}
      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create Exchange Asset">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Symbol (e.g. ETH, USDC)"
            value={newSymbol}
            onChange={(e) => setNewSymbol(e.target.value.toUpperCase())}
            required
          />
          <Input
            label="Asset Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            required
          />
          <Input
            label="Decimals (0-18)"
            type="number"
            min={0}
            max={18}
            value={newDecimals}
            onChange={(e) => setNewDecimals(e.target.value)}
            required
          />
          <Input
            label="Description (optional)"
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
          />
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Initial Status</label>
            <select
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as 'ACTIVE' | 'SUSPENDED')}
              className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text"
            >
              <option value="ACTIVE">ACTIVE</option>
              <option value="SUSPENDED">SUSPENDED</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isCreating}>
              Create Asset
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Asset Modal */}
      <Modal
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        title={`Edit Asset (${editingAsset?.symbol ?? ''})`}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <Input
            label="Asset Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />
          <Input
            label="Decimals (locked if asset has balances, markets, or transactions)"
            type="number"
            min={0}
            max={18}
            value={editDecimals}
            onChange={(e) => setEditDecimals(e.target.value)}
            required
          />
          <Input
            label="Description"
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isSavingEdit}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Retire Confirmation Modal */}
      <Modal
        isOpen={retireTarget !== null}
        onClose={() => setRetireTarget(null)}
        title={`Retire Asset ${retireTarget?.symbol ?? ''}`}
      >
        <div className="space-y-4 text-xs">
          <p className="text-muted">
            Retiring <strong className="text-text">{retireTarget?.symbol}</strong> permanently
            disables new funding and trading for this asset while preserving all historical
            balances, orders, and ledger records.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRetireTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              isLoading={actionLoadingSymbol === retireTarget?.symbol}
              onClick={() => retireTarget && handleStatusChange(retireTarget, 'retire')}
            >
              Confirm Retire
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
