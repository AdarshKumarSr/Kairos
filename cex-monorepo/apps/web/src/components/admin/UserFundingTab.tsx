'use client';

import React, { useMemo, useState } from 'react';
import {
  api,
  type AdminAssetDto,
  type AdminCreditDto,
  type AdminUserDto,
} from '../../lib/api';
import { formatQty, parseInputToScaled } from '../../lib/format';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { CheckCircle2, Coins, Search, Send } from 'lucide-react';

interface UserFundingTabProps {
  users: AdminUserDto[];
  assets: AdminAssetDto[];
  credits: AdminCreditDto[];
  onRefresh: () => Promise<void>;
  onStatusMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
}

export function UserFundingTab({
  users,
  assets,
  credits,
  onRefresh,
  onStatusMessage,
}: UserFundingTabProps) {
  const activeAssets = useMemo(
    () => assets.filter((a) => a.status === 'ACTIVE' && a.isActive),
    [assets]
  );

  const [userSearch, setUserSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedAssetSymbol, setSelectedAssetSymbol] = useState('USDT');
  const [amountInput, setAmountInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `fund-${Date.now()}`
  );

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<{
    creditId: string;
    userEmail: string;
    asset: string;
    amount: string;
    newAvailable: string;
    replay: boolean;
  } | null>(null);

  const [historySearch, setHistorySearch] = useState('');
  const [historyAssetFilter, setHistoryAssetFilter] = useState('');

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) ?? null,
    [users, selectedUserId]
  );

  const selectedAsset = useMemo(
    () =>
      activeAssets.find((a) => a.symbol === selectedAssetSymbol) ?? activeAssets[0] ?? null,
    [activeAssets, selectedAssetSymbol]
  );

  const currentBalanceScaled = useMemo(() => {
    if (!selectedUser || !selectedAsset) return 0n;
    const match = selectedUser.balances.find((b) => b.asset === selectedAsset.symbol);
    return match ? BigInt(match.available) : 0n;
  }, [selectedUser, selectedAsset]);

  const parsedAmount = useMemo(() => {
    if (!amountInput.trim()) return { valid: false, scaled: 0n, error: 'Enter an amount' };
    try {
      const scaled = parseInputToScaled(amountInput);
      if (scaled <= 0n) {
        return { valid: false, scaled: 0n, error: 'Amount must be greater than zero' };
      }
      if (selectedAsset && selectedAsset.decimals < 8) {
        const minStep = 10n ** BigInt(8 - selectedAsset.decimals);
        if (scaled % minStep !== 0n) {
          return {
            valid: false,
            scaled: 0n,
            error: `Max ${selectedAsset.decimals} decimal places allowed for ${selectedAsset.symbol}`,
          };
        }
      }
      return { valid: true, scaled, error: null };
    } catch {
      return {
        valid: false,
        scaled: 0n,
        error: 'Invalid decimal number (max 8 decimal places)',
      };
    }
  }, [amountInput, selectedAsset]);

  const expectedBalanceScaled = currentBalanceScaled + (parsedAmount.valid ? parsedAmount.scaled : 0n);

  const filteredCredits = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return credits.filter((c) => {
      if (historyAssetFilter && c.asset !== historyAssetFilter) return false;
      if (!q) return true;
      return (
        c.id.toLowerCase().includes(q) ||
        c.reason.toLowerCase().includes(q) ||
        c.asset.toLowerCase().includes(q) ||
        (c.userEmail ?? c.userId).toLowerCase().includes(q) ||
        (c.adminEmail ?? c.adminId).toLowerCase().includes(q)
      );
    });
  }, [credits, historySearch, historyAssetFilter]);

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    onStatusMessage(null);
    if (!selectedUser) {
      onStatusMessage({ text: 'Please select a target user.', type: 'error' });
      return;
    }
    if (!selectedAsset) {
      onStatusMessage({ text: 'No ACTIVE asset selected.', type: 'error' });
      return;
    }
    if (!parsedAmount.valid) {
      onStatusMessage({ text: parsedAmount.error ?? 'Invalid amount.', type: 'error' });
      return;
    }
    if (reasonInput.trim().length < 3) {
      onStatusMessage({ text: 'Administrative reason must be at least 3 characters.', type: 'error' });
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmCredit = async () => {
    if (!selectedUser || !selectedAsset || !parsedAmount.valid) return;
    try {
      setIsSubmitting(true);
      onStatusMessage(null);
      const res = await api.admin.creditUserAsset({
        userId: selectedUser.id,
        asset: selectedAsset.symbol,
        amount: parsedAmount.scaled.toString(),
        reason: reasonInput.trim(),
        idempotencyKey,
      });

      setLastResult({
        creditId: res.credit.id,
        userEmail: selectedUser.email,
        asset: selectedAsset.symbol,
        amount: formatQty(parsedAmount.scaled, Math.min(selectedAsset.decimals, 8)),
        newAvailable: formatQty(res.balance.available, Math.min(selectedAsset.decimals, 8)),
        replay: res.idempotentReplay,
      });

      onStatusMessage({
        text: `Credited ${formatQty(parsedAmount.scaled, Math.min(selectedAsset.decimals, 8))} ${selectedAsset.symbol} to ${selectedUser.email} (Ref: ${res.credit.id}).`,
        type: 'success',
      });

      setConfirmOpen(false);
      setAmountInput('');
      setReasonInput('');
      setIdempotencyKey(
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `fund-${Date.now()}`
      );
      await onRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to credit user asset.';
      onStatusMessage({ text: msg, type: 'error' });
      setConfirmOpen(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Funding Form & Preview */}
      <div className="bg-surface border border-line rounded-xl shadow-sm p-6">
        <div className="flex items-center gap-2 mb-4">
          <Coins className="w-4 h-4 text-accent" />
          <h2 className="text-sm font-semibold text-text">Credit Demo Assets to User Account</h2>
        </div>

        <form onSubmit={handleOpenConfirm} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            {/* 1. User search & selection */}
            <div>
              <label className="block text-xs font-medium text-muted mb-1">
                1. Search & Select Target User
              </label>
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search by user email or ID..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
                />
              </div>
              <select
                aria-label="Target User"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
                required
              >
                <option value="">-- Select a user ({filteredUsers.length} found) --</option>
                {filteredUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email} ({u.role}) {!u.isActive ? '[INACTIVE]' : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Asset selection */}
            <div>
              <label className="block text-xs font-medium text-muted mb-1">
                2. Select Active Asset
              </label>
              <select
                aria-label="Asset"
                value={selectedAsset?.symbol ?? ''}
                onChange={(e) => setSelectedAssetSymbol(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
                required
              >
                {activeAssets.length === 0 ? (
                  <option value="">No active assets available</option>
                ) : (
                  activeAssets.map((a) => (
                    <option key={a.id} value={a.symbol}>
                      {a.symbol} — {a.name} ({a.decimals} decimals)
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* 3. Amount input */}
            <Input
              label={`3. Credit Amount (${selectedAsset?.symbol ?? 'Asset'})`}
              type="text"
              placeholder="e.g. 10000"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              error={amountInput && !parsedAmount.valid ? parsedAmount.error ?? undefined : undefined}
              required
            />

            {/* 4. Mandatory administrative reason */}
            <div>
              <label className="block text-xs font-medium text-muted mb-1">
                4. Mandatory Administrative Reason
              </label>
              <input
                type="text"
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="e.g. Initial QA paper-trading allocation"
                className="w-full px-3 py-2 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
                required
                minLength={3}
                maxLength={280}
              />
            </div>
          </div>

          {/* Right Column: Live Balance Preview */}
          <div className="flex flex-col justify-between bg-surface2 border border-line rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
                Balance & Audit Preview
              </h3>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-muted">Target User:</dt>
                  <dd className="font-mono text-text font-medium">
                    {selectedUser ? selectedUser.email : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Asset:</dt>
                  <dd className="font-mono text-text font-medium">
                    {selectedAsset ? `${selectedAsset.symbol} (${selectedAsset.name})` : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Current Available Balance:</dt>
                  <dd className="font-mono tabular-nums text-text">
                    {selectedUser && selectedAsset
                      ? `${formatQty(currentBalanceScaled, Math.min(selectedAsset.decimals, 8))} ${selectedAsset.symbol}`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Credit Amount:</dt>
                  <dd className="font-mono tabular-nums text-up font-semibold">
                    {parsedAmount.valid && selectedAsset
                      ? `+${formatQty(parsedAmount.scaled, Math.min(selectedAsset.decimals, 8))} ${selectedAsset.symbol}`
                      : '—'}
                  </dd>
                </div>
                <div className="border-t border-line pt-2.5 flex justify-between text-sm">
                  <dt className="font-semibold text-text">Expected Resulting Available:</dt>
                  <dd className="font-mono tabular-nums font-bold text-accent">
                    {selectedUser && selectedAsset && parsedAmount.valid
                      ? `${formatQty(expectedBalanceScaled, Math.min(selectedAsset.decimals, 8))} ${selectedAsset.symbol}`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between pt-1">
                  <dt className="text-muted">Idempotency Key:</dt>
                  <dd className="font-mono text-[11px] text-muted truncate max-w-[200px]">
                    {idempotencyKey}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="pt-2">
              <Button
                type="submit"
                variant="primary"
                className="w-full"
                disabled={!selectedUser || !selectedAsset || !parsedAmount.valid || reasonInput.trim().length < 3}
              >
                <Send className="w-3.5 h-3.5 mr-2" />
                Review & Confirm Credit
              </Button>
            </div>
          </div>
        </form>

        {lastResult && (
          <div className="mt-5 p-4 rounded-lg border border-up/30 bg-up/10 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-up font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {lastResult.replay ? 'Idempotent Replay: ' : 'Credit Confirmed: '}
                +{lastResult.amount} {lastResult.asset} to {lastResult.userEmail} (New Available:{' '}
                {lastResult.newAvailable} {lastResult.asset})
              </span>
            </div>
            <span className="font-mono text-[11px] text-muted">Ref ID: {lastResult.creditId}</span>
          </div>
        )}
      </div>

      {/* Funding History */}
      <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-text">Administrative Funding History</h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search user, admin, reason, ref..."
                className="pl-7 pr-3 py-1.5 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
              />
            </div>
            <select
              aria-label="Filter History Asset"
              value={historyAssetFilter}
              onChange={(e) => setHistoryAssetFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-surface2 border border-line rounded-lg text-text focus:outline-none focus:border-accent"
            >
              <option value="">All Assets</option>
              {assets.map((a) => (
                <option key={a.id} value={a.symbol}>
                  {a.symbol}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted font-medium bg-surface2">
                <th className="py-2.5 px-5">Time</th>
                <th className="py-2.5 px-5">Ref ID</th>
                <th className="py-2.5 px-5">Target User</th>
                <th className="py-2.5 px-5">Admin</th>
                <th className="py-2.5 px-5 text-right">Amount</th>
                <th className="py-2.5 px-5">Reason</th>
                <th className="py-2.5 px-5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/40 text-xs">
              {filteredCredits.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-muted">
                    No funding operations found.
                  </td>
                </tr>
              ) : (
                filteredCredits.map((c) => (
                  <tr key={c.id} className="hover:bg-surface2/40 transition-colors">
                    <td className="py-2.5 px-5 font-mono text-[11px] text-muted whitespace-nowrap">
                      {new Date(c.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-5 font-mono text-[11px] text-muted" title={c.id}>
                      {c.id.slice(0, 8)}…
                    </td>
                    <td className="py-2.5 px-5 text-text">{c.userEmail ?? c.userId}</td>
                    <td className="py-2.5 px-5 text-muted">{c.adminEmail ?? c.adminId}</td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums text-up font-semibold">
                      +{formatQty(c.amount, 4)} {c.asset}
                    </td>
                    <td className="py-2.5 px-5 text-text max-w-xs truncate" title={c.reason}>
                      {c.reason}
                    </td>
                    <td className="py-2.5 px-5">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          c.status === 'COMPLETED'
                            ? 'bg-up/15 text-up'
                            : c.status === 'FAILED'
                              ? 'bg-down/15 text-down'
                              : 'bg-surface2 text-muted'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Explicit Confirmation Modal */}
      <Modal
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Administrative Asset Credit"
      >
        <div className="space-y-4 text-xs">
          <p className="text-muted">
            Please verify the details below. This action will submit an authoritative{' '}
            <code className="text-text font-mono">ADMIN_CREDIT</code> command to the matching engine
            and record a permanent ledger entry.
          </p>
          <div className="bg-surface2 border border-line rounded-lg p-3.5 space-y-2">
            <div className="flex justify-between">
              <span className="text-muted">Target User:</span>
              <span className="font-mono font-semibold text-text">{selectedUser?.email}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Asset:</span>
              <span className="font-mono font-semibold text-text">{selectedAsset?.symbol}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Current Balance:</span>
              <span className="font-mono text-text">
                {selectedAsset ? formatQty(currentBalanceScaled, Math.min(selectedAsset.decimals, 8)) : '0'}{' '}
                {selectedAsset?.symbol}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Credit Amount:</span>
              <span className="font-mono font-semibold text-up">
                +{selectedAsset && parsedAmount.valid ? formatQty(parsedAmount.scaled, Math.min(selectedAsset.decimals, 8)) : '0'}{' '}
                {selectedAsset?.symbol}
              </span>
            </div>
            <div className="flex justify-between border-t border-line pt-2">
              <span className="font-semibold text-text">Expected Resulting Balance:</span>
              <span className="font-mono font-bold text-accent">
                {selectedAsset ? formatQty(expectedBalanceScaled, Math.min(selectedAsset.decimals, 8)) : '0'}{' '}
                {selectedAsset?.symbol}
              </span>
            </div>
            <div className="flex justify-between pt-1">
              <span className="text-muted">Reason:</span>
              <span className="text-text text-right max-w-[220px]">{reasonInput.trim()}</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setConfirmOpen(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              isLoading={isSubmitting}
              onClick={handleConfirmCredit}
            >
              Confirm Credit
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
