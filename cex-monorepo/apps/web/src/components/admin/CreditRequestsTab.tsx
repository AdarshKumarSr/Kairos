'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { api, type AdminCreditRequestDto, type CreditRequestStatusDto } from '../../lib/api';
import { formatQty } from '../../lib/format';
import { CheckCircle2, Clock, Search, XCircle } from 'lucide-react';

interface CreditRequestsTabProps {
  creditRequests: AdminCreditRequestDto[];
  onRefresh: () => Promise<void>;
  onFeedback: (feedback: { text: string; type: 'success' | 'error' }) => void;
}

export function CreditRequestsTab({
  creditRequests,
  onRefresh,
  onFeedback,
}: CreditRequestsTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CreditRequestStatusDto | 'ALL'>('ALL');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const [approveTarget, setApproveTarget] = useState<AdminCreditRequestDto | null>(null);
  const [approveNote, setApproveNote] = useState('');

  const [rejectTarget, setRejectTarget] = useState<AdminCreditRequestDto | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return creditRequests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.userEmail.toLowerCase().includes(q) ||
        r.asset.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        (r.adminCreditId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [creditRequests, search, statusFilter]);

  const pendingCount = useMemo(
    () => creditRequests.filter((r) => r.status === 'PENDING' || r.status === 'PROCESSING').length,
    [creditRequests]
  );

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || actionLoadingId) return;

    try {
      setActionLoadingId(approveTarget.id);
      const res = await api.admin.approveCreditRequest(
        approveTarget.id,
        approveNote.trim() || undefined
      );
      onFeedback({
        text: `Approved ${formatQty(res.creditRequest.amount)} ${res.creditRequest.asset} for ${res.creditRequest.userEmail} (Ref: ${res.credit.id})`,
        type: 'success',
      });
      setApproveTarget(null);
      setApproveNote('');
      await onRefresh();
    } catch (err: unknown) {
      onFeedback({
        text: err instanceof Error ? err.message : 'Failed to approve credit request',
        type: 'error',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || actionLoadingId) return;

    const note = rejectNote.trim();
    if (note.length < 3) {
      onFeedback({
        text: 'Please enter an administrative note (at least 3 characters) when rejecting a request.',
        type: 'error',
      });
      return;
    }

    try {
      setActionLoadingId(rejectTarget.id);
      const res = await api.admin.rejectCreditRequest(rejectTarget.id, note);
      onFeedback({
        text: `Rejected credit request for ${res.creditRequest.userEmail}.`,
        type: 'success',
      });
      setRejectTarget(null);
      setRejectNote('');
      await onRefresh();
    } catch (err: unknown) {
      onFeedback({
        text: err instanceof Error ? err.message : 'Failed to reject credit request',
        type: 'error',
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-surface border border-line rounded-xl p-6 shadow-sm flex flex-col gap-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-text">User Credit Requests</h2>
            <p className="text-xs text-muted">
              Review trader requests for simulated paper-trading funds. Approving executes an engine-backed ADMIN_CREDIT.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20 font-medium">
              {pendingCount} pending
            </span>
            <div className="relative">
              <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, asset, reason, ref..."
                className="pl-9 w-64"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CreditRequestStatusDto | 'ALL')}
              className="bg-surface2 border border-line rounded-lg px-3 py-2 text-sm text-text outline-none focus:border-accent"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="APPROVED">APPROVED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto border border-line rounded-lg">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-muted bg-surface2/30">
              <tr>
                <th className="py-3 px-4">Requested</th>
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Asset</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">User Reason</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Outcome / Ref ID</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/40">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-muted">
                    No credit requests match your filters.
                  </td>
                </tr>
              ) : (
                filteredRequests.map((req) => (
                  <tr key={req.id} className="hover:bg-surface2/20 transition-colors">
                    <td className="py-3 px-4 text-xs text-muted font-mono whitespace-nowrap">
                      {new Date(req.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-medium text-text">{req.userEmail}</td>
                    <td className="py-3 px-4 font-semibold text-text">{req.asset}</td>
                    <td className="py-3 px-4 text-right font-mono font-medium text-text">
                      {formatQty(req.amount)}
                    </td>
                    <td className="py-3 px-4 text-xs text-text max-w-xs truncate" title={req.reason}>
                      {req.reason}
                    </td>
                    <td className="py-3 px-4">
                      {req.status === 'APPROVED' && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-up-soft text-up border border-up/20">
                          <CheckCircle2 className="w-3 h-3" />
                          APPROVED
                        </span>
                      )}
                      {(req.status === 'PENDING' || req.status === 'PROCESSING') && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20">
                          <Clock className="w-3 h-3" />
                          {req.status}
                        </span>
                      )}
                      {req.status === 'REJECTED' && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-down-soft text-down border border-down/20">
                          <XCircle className="w-3 h-3" />
                          REJECTED
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-muted">
                      {req.adminCreditId ? (
                        <span className="font-mono text-text block" title={req.adminCreditId}>
                          Ref: {req.adminCreditId.slice(0, 8)}...
                        </span>
                      ) : null}
                      {req.adminNote ? <span className="block">{req.adminNote}</span> : null}
                      {!req.adminCreditId && !req.adminNote ? '—' : null}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {(req.status === 'PENDING' || req.status === 'PROCESSING') && (
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="primary"
                            isLoading={actionLoadingId === req.id}
                            disabled={actionLoadingId !== null}
                            onClick={() => {
                              setApproveTarget(req);
                              setApproveNote('');
                            }}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={actionLoadingId !== null}
                            onClick={() => {
                              setRejectTarget(req);
                              setRejectNote('');
                            }}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Approve Confirmation Modal */}
      <Modal
        isOpen={approveTarget !== null}
        onClose={() => setApproveTarget(null)}
        title="Approve Credit Request"
        description="Confirm engine-backed ADMIN_CREDIT execution for this user request."
      >
        {approveTarget && (
          <form onSubmit={handleConfirmApprove} className="flex flex-col gap-4">
            <div className="bg-surface2 border border-line rounded-lg p-4 text-xs flex flex-col gap-2">
              <div className="flex justify-between">
                <span className="text-muted">User</span>
                <span className="font-semibold text-text">{approveTarget.userEmail}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Asset & Amount</span>
                <span className="font-mono font-semibold text-up">
                  +{formatQty(approveTarget.amount)} {approveTarget.asset}
                </span>
              </div>
              <div className="flex flex-col gap-1 pt-1 border-t border-line/50">
                <span className="text-muted">User Reason</span>
                <span className="text-text">{approveTarget.reason}</span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="approve-note" className="text-xs font-medium text-muted">
                Administrative Note (optional)
              </label>
              <Input
                id="approve-note"
                value={approveNote}
                onChange={(e) => setApproveNote(e.target.value)}
                placeholder="e.g. Approved for QA testing"
              />
            </div>

            <div className="flex items-center gap-3 pt-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setApproveTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="flex-1"
                isLoading={actionLoadingId === approveTarget.id}
                disabled={actionLoadingId !== null}
              >
                Confirm & Credit
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reject Confirmation Modal */}
      <Modal
        isOpen={rejectTarget !== null}
        onClose={() => setRejectTarget(null)}
        title="Reject Credit Request"
        description="Record an administrative note explaining why this credit request is rejected."
      >
        {rejectTarget && (
          <form onSubmit={handleConfirmReject} className="flex flex-col gap-4">
            <div className="bg-surface2 border border-line rounded-lg p-4 text-xs flex flex-col gap-2">
              <div className="flex justify-between">
                <span className="text-muted">User</span>
                <span className="font-semibold text-text">{rejectTarget.userEmail}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Requested</span>
                <span className="font-mono font-semibold text-text">
                  {formatQty(rejectTarget.amount)} {rejectTarget.asset}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="reject-note" className="text-xs font-medium text-muted">
                Rejection Note (required)
              </label>
              <Input
                id="reject-note"
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                placeholder="e.g. Duplicate request / Exceeds test allocation"
                autoFocus
              />
            </div>

            <div className="flex items-center gap-3 pt-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                className="flex-1"
                isLoading={actionLoadingId === rejectTarget.id}
                disabled={actionLoadingId !== null}
              >
                Confirm Rejection
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
