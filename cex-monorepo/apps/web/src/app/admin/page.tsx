'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Navbar } from '../../components/Navbar';
import { Footer } from '../../components/Footer';
import { AuthGuard } from '../../components/auth/AuthGuard';
import { Button } from '../../components/ui/Button';
import { AssetManagementTab } from '../../components/admin/AssetManagementTab';
import { CreditRequestsTab } from '../../components/admin/CreditRequestsTab';
import { MarketManagementTab } from '../../components/admin/MarketManagementTab';
import { UserFundingTab } from '../../components/admin/UserFundingTab';
import {
  api,
  type AdminAssetDto,
  type AdminCreditDto,
  type AdminCreditRequestDto,
  type AdminUserDto,
  type AuditLogDto,
  type FeeReportDto,
  type WithdrawalDto,
} from '../../lib/api';
import { formatQty } from '../../lib/format';
import { type MarketConfig } from '@cex/types';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  DollarSign,
  Inbox,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';

type AdminTab = 'funding' | 'requests' | 'assets' | 'markets' | 'operations';

export default function AdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>('funding');

  const [assets, setAssets] = useState<AdminAssetDto[]>([]);
  const [markets, setMarkets] = useState<MarketConfig[]>([]);
  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [credits, setCredits] = useState<AdminCreditDto[]>([]);
  const [creditRequests, setCreditRequests] = useState<AdminCreditRequestDto[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalDto[]>([]);
  const [fees, setFees] = useState<FeeReportDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [actionLoadingWithdrawal, setActionLoadingWithdrawal] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'success' | 'error';
  } | null>(null);

  const loadAdminData = useCallback(async () => {
    try {
      const [assetsRes, marketsRes, usersRes, creditsRes, creditRequestsRes, withdrawalsRes, feesRes, auditRes] =
        await Promise.all([
          api.admin.getAssets().catch(() => ({ assets: [] })),
          api.admin.getMarkets().catch(() => ({ markets: [] })),
          api.admin.getUsers({ limit: 100 }).catch(() => ({ users: [] })),
          api.admin.getFundingHistory({ limit: 100 }).catch(() => ({ credits: [] })),
          api.admin.getCreditRequests({ limit: 100 }).catch(() => ({ creditRequests: [] })),
          api.admin.getPendingWithdrawals().catch(() => ({ withdrawals: [] })),
          api.admin.getFees().catch(() => ({ fees: [] })),
          api.admin.getAuditLogs().catch(() => ({ audit: [] })),
        ]);

      setAssets(assetsRes.assets || []);
      setMarkets(marketsRes.markets || []);
      setUsers(usersRes.users || []);
      setCredits(creditsRes.credits || []);
      setCreditRequests(creditRequestsRes.creditRequests || []);
      setWithdrawals(withdrawalsRes.withdrawals || []);
      setFees(feesRes.fees || []);
      setAuditLogs(auditRes.audit || []);
    } catch (err) {
      console.error('Failed to load admin console data:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    setStatusMessage(null);
    void loadAdminData();
  };

  const handleApproveWithdrawal = async (id: string) => {
    try {
      setActionLoadingWithdrawal(id);
      setStatusMessage(null);
      await api.admin.approveWithdrawal(id);
      setStatusMessage({ text: 'Withdrawal approved successfully.', type: 'success' });
      await loadAdminData();
    } catch (err: unknown) {
      setStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to approve withdrawal.',
        type: 'error',
      });
    } finally {
      setActionLoadingWithdrawal(null);
    }
  };

  const handleRejectWithdrawal = async (id: string) => {
    try {
      setActionLoadingWithdrawal(id);
      setStatusMessage(null);
      await api.admin.rejectWithdrawal(id);
      setStatusMessage({
        text: 'Withdrawal rejected. Funds unlocked back to trader.',
        type: 'success',
      });
      await loadAdminData();
    } catch (err: unknown) {
      setStatusMessage({
        text: err instanceof Error ? err.message : 'Failed to reject withdrawal.',
        type: 'error',
      });
    } finally {
      setActionLoadingWithdrawal(null);
    }
  };

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'funding', label: 'User Asset Funding', icon: <Coins className="w-4 h-4" /> },
    { id: 'requests', label: 'Credit Requests', icon: <Inbox className="w-4 h-4" /> },
    { id: 'assets', label: 'Asset Management', icon: <Layers className="w-4 h-4" /> },
    { id: 'markets', label: 'Market Management', icon: <SlidersHorizontal className="w-4 h-4" /> },
    { id: 'operations', label: 'Withdrawals & Audit', icon: <DollarSign className="w-4 h-4" /> },
  ];

  return (
    <AuthGuard requireAdmin>
      <div className="min-h-screen bg-bg text-text flex flex-col font-sans">
        <Navbar />

        <main className="flex-1 max-w-7xl w-full mx-auto px-6 lg:px-8 py-10 flex flex-col gap-8">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-6">
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded bg-accent-soft text-accent">
                  <ShieldAlert className="w-5 h-5" />
                </span>
                <h1 className="text-2xl md:text-3xl font-semibold tracking-tight">
                  Kairos Admin Dashboard
                </h1>
              </div>
              <p className="text-xs sm:text-sm text-muted max-w-2xl">
                Manage simulated exchange assets, trading pairs, administrative user funding,
                withdrawals, and immutable audit logs.
              </p>
            </div>
            <Button
              variant="outline"
              size="md"
              onClick={handleRefresh}
              leftIcon={<RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />}
            >
              Refresh Data
            </Button>
          </div>

          {/* Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wider text-muted">Active Assets</div>
              <div className="text-2xl font-bold font-mono mt-1">
                {assets.filter((a) => a.status === 'ACTIVE').length}
              </div>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wider text-muted">Active Markets</div>
              <div className="text-2xl font-bold font-mono mt-1">
                {markets.filter((m) => m.status === 'ACTIVE').length}
              </div>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wider text-muted">Registered Users</div>
              <div className="text-2xl font-bold font-mono mt-1">{users.length}</div>
            </div>
            <div className="bg-surface border border-line rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-wider text-muted">Admin Credits</div>
              <div className="text-2xl font-bold font-mono mt-1">{credits.length}</div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-line pb-3">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-accent text-white shadow-sm'
                      : 'bg-surface border border-line text-muted hover:text-text'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Status Banner */}
          {statusMessage && (
            <div
              className={`p-3.5 rounded-lg border text-xs flex items-center gap-2 ${
                statusMessage.type === 'success'
                  ? 'bg-up/10 border-up/30 text-up'
                  : 'bg-down/10 border-down/30 text-down'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 flex items-center justify-center text-muted gap-2 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-accent" />
              Loading admin console data...
            </div>
          ) : (
            <>
              {activeTab === 'funding' && (
                <UserFundingTab
                  users={users}
                  assets={assets}
                  credits={credits}
                  onRefresh={loadAdminData}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {activeTab === 'requests' && (
                <CreditRequestsTab
                  creditRequests={creditRequests}
                  onRefresh={loadAdminData}
                  onFeedback={setStatusMessage}
                />
              )}

              {activeTab === 'assets' && (
                <AssetManagementTab
                  assets={assets}
                  onRefresh={loadAdminData}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {activeTab === 'markets' && (
                <MarketManagementTab
                  markets={markets}
                  assets={assets}
                  onRefresh={loadAdminData}
                  onStatusMessage={setStatusMessage}
                />
              )}

              {activeTab === 'operations' && (
                <div className="space-y-8">
                  {/* Pending Withdrawals */}
                  <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-line">
                      <h2 className="text-sm font-semibold text-text">Pending Withdrawals</h2>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted font-medium bg-surface2">
                            <th className="py-2.5 px-5">User ID</th>
                            <th className="py-2.5 px-5">Asset</th>
                            <th className="py-2.5 px-5 text-right">Amount</th>
                            <th className="py-2.5 px-5">Requested</th>
                            <th className="py-2.5 px-5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/40 text-xs">
                          {withdrawals.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-8 text-center text-muted">
                                No pending withdrawals.
                              </td>
                            </tr>
                          ) : (
                            withdrawals.map((w) => (
                              <tr key={w.id}>
                                <td className="py-3 px-5 font-mono text-muted">{w.userId}</td>
                                <td className="py-3 px-5 font-semibold">{w.asset}</td>
                                <td className="py-3 px-5 text-right font-mono">
                                  {formatQty(w.amount, 4)}
                                </td>
                                <td className="py-3 px-5 text-muted">
                                  {new Date(w.createdAt).toLocaleString()}
                                </td>
                                <td className="py-3 px-5 text-right space-x-2">
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    isLoading={actionLoadingWithdrawal === w.id}
                                    onClick={() => handleApproveWithdrawal(w.id)}
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    isLoading={actionLoadingWithdrawal === w.id}
                                    onClick={() => handleRejectWithdrawal(w.id)}
                                  >
                                    Reject
                                  </Button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Fee Report */}
                  <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-line">
                      <h2 className="text-sm font-semibold text-text">Fee Revenue Summary</h2>
                    </div>
                    <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
                      {fees.length === 0 ? (
                        <div className="text-xs text-muted">No fees collected yet.</div>
                      ) : (
                        fees.map((f) => (
                          <div
                            key={f.market}
                            className="bg-surface2 border border-line rounded-lg p-3.5"
                          >
                            <div className="text-xs font-semibold text-text">{f.market}</div>
                            <div className="text-lg font-mono font-bold text-accent mt-1">
                              {formatQty(f.totalFees ?? f.totalFeesQuote ?? '0', 4)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Audit Trail */}
                  <div className="bg-surface border border-line rounded-xl shadow-sm overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-line">
                      <h2 className="text-sm font-semibold text-text">Administrative Audit Trail</h2>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted font-medium bg-surface2">
                            <th className="py-2.5 px-5">Time</th>
                            <th className="py-2.5 px-5">Action</th>
                            <th className="py-2.5 px-5">Actor ID</th>
                            <th className="py-2.5 px-5">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line/40 text-xs">
                          {auditLogs.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-8 text-center text-muted">
                                No audit logs recorded yet.
                              </td>
                            </tr>
                          ) : (
                            auditLogs.map((log) => (
                              <tr key={log.id} className="hover:bg-surface2/40">
                                <td className="py-2.5 px-5 font-mono text-[11px] text-muted whitespace-nowrap">
                                  {new Date(log.createdAt).toLocaleString()}
                                </td>
                                <td className="py-2.5 px-5 font-semibold text-accent">
                                  {log.action}
                                </td>
                                <td className="py-2.5 px-5 font-mono text-[11px] text-muted">
                                  {log.actorId ?? 'system'}
                                </td>
                                <td className="py-2.5 px-5 font-mono text-[11px] text-muted max-w-md truncate">
                                  {JSON.stringify(log.meta)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </main>

        <Footer />
      </div>
    </AuthGuard>
  );
}
