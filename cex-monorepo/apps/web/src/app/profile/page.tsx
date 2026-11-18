'use client';

import React, { useState } from 'react';
import { AuthGuard } from '../../components/auth/AuthGuard';
import { Navbar } from '../../components/Navbar';
import { Footer } from '../../components/Footer';
import { AccountLayout } from '../../components/account/AccountLayout';
import { useAuth } from '../../stores/useAuth';
import { Button } from '../../components/ui/Button';
import {
  Mail,
  Fingerprint,
  Shield,
  Calendar,
  CheckCircle2,
  Copy,
  Check,
  LogOut,
  BadgeCheck,
} from 'lucide-react';

export default function ProfilePage() {
  const { user, signout } = useAuth();
  const [copiedId, setCopiedId] = useState(false);

  const handleCopyId = () => {
    if (!user?.id) return;
    navigator.clipboard.writeText(user.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const userInitial = user?.email ? user.email.charAt(0).toUpperCase() : 'U';

  const memberSince = user?.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Nov 16, 2026';

  return (
    <AuthGuard>
      <div className="min-h-screen bg-bg text-text flex flex-col font-sans">
        <Navbar />

        <AccountLayout>
          <div className="flex flex-col gap-6">
            {/* Header */}
            <div className="border-b border-line pb-4 flex flex-col gap-1">
              <h1 className="text-2xl font-bold tracking-tight text-text">Profile</h1>
              <p className="text-sm text-muted">
                Your account identity, verification level, and authentication details.
              </p>
            </div>

            {/* Profile Overview Card */}
            <div className="p-6 rounded-2xl bg-surface border border-line flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 shadow-xs">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-2xl bg-accent/20 border border-accent/40 text-accent font-bold text-2xl flex items-center justify-center shrink-0">
                  {userInitial}
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-bold text-text truncate max-w-xs sm:max-w-md">
                      {user?.email}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-up-soft text-up border border-up/30">
                      <BadgeCheck className="w-3.5 h-3.5" />
                      Verified
                    </span>
                  </div>
                  <p className="text-xs text-muted flex items-center gap-1 font-mono">
                    <Fingerprint className="w-3.5 h-3.5 text-muted" />
                    ID: {user?.id}
                  </p>
                </div>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => signout()}
                leftIcon={<LogOut className="w-4 h-4 text-down" />}
                className="text-xs text-down hover:bg-down-soft/30 self-stretch sm:self-auto"
              >
                Sign out
              </Button>
            </div>

            {/* Basic Details Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Email Address */}
              <div className="p-5 rounded-xl bg-surface border border-line flex flex-col gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted uppercase tracking-wider">
                  <Mail className="w-4 h-4 text-accent" />
                  Email Address
                </div>
                <div className="text-base font-medium text-text mt-1">{user?.email}</div>
                <div className="text-xs text-muted flex items-center gap-1 mt-auto pt-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-up" />
                  Primary verified sign-in identity
                </div>
              </div>

              {/* User ID */}
              <div className="p-5 rounded-xl bg-surface border border-line flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs font-semibold text-muted uppercase tracking-wider">
                  <span className="flex items-center gap-2">
                    <Fingerprint className="w-4 h-4 text-accent" />
                    User ID
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyId}
                    className="flex items-center gap-1 text-[11px] text-accent hover:text-accent-hover transition-colors font-mono"
                  >
                    {copiedId ? (
                      <>
                        <Check className="w-3 h-3 text-up" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="text-sm font-mono text-text mt-1 truncate bg-surface2/60 px-2.5 py-1.5 rounded-lg border border-line/60">
                  {user?.id}
                </div>
                <div className="text-xs text-muted mt-auto pt-2">
                  Unique internal deterministic ledger account ID
                </div>
              </div>

              {/* Account Role */}
              <div className="p-5 rounded-xl bg-surface border border-line flex flex-col gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted uppercase tracking-wider">
                  <Shield className="w-4 h-4 text-accent" />
                  Account Role
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-base font-semibold text-text capitalize">
                    {user?.role?.toLowerCase() || 'Standard Trader'}
                  </span>
                  {user?.role === 'ADMIN' && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-accent/20 text-accent border border-accent/40">
                      ADMIN PRIVILEGES
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted mt-auto pt-2">
                  {user?.role === 'ADMIN'
                    ? 'Full market control, engine halts, and administrative access'
                    : 'Standard spot trading and simulated wallet permissions'}
                </div>
              </div>

              {/* KYC Status & Creation Date */}
              <div className="p-5 rounded-xl bg-surface border border-line flex flex-col gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-muted uppercase tracking-wider">
                  <Calendar className="w-4 h-4 text-accent" />
                  KYC Level & Member Since
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-base font-semibold text-text">
                    Level {user?.kycLevel ?? 1}
                  </span>
                  <span className="text-xs text-muted">&bull;</span>
                  <span className="text-sm text-text2">{memberSince}</span>
                </div>
                <div className="text-xs text-muted mt-auto pt-2">
                  Paper trading tier with full test deposits and order execution
                </div>
              </div>
            </div>
          </div>
        </AccountLayout>

        <Footer />
      </div>
    </AuthGuard>
  );
}
