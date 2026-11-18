'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { User, Settings, LogOut, Shield } from 'lucide-react';
import { useAuth } from '../../stores/useAuth';

interface AccountLayoutProps {
  children: React.ReactNode;
}

export function AccountLayout({ children }: AccountLayoutProps) {
  const pathname = usePathname();
  const { user, isAuthenticated, signout } = useAuth();

  const navItems = [
    {
      label: 'Profile',
      description: 'Account identity & credentials',
      href: '/profile',
      icon: User,
      active: pathname === '/profile',
    },
    {
      label: 'Settings',
      description: 'Theme & workspace preferences',
      href: '/settings',
      icon: Settings,
      active: pathname === '/settings',
    },
  ];

  const userInitial = user?.email ? user.email.charAt(0).toUpperCase() : 'U';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 w-full flex-1">
      <div className="flex flex-col md:flex-row gap-8 items-start">
        {/* Left Sidebar Panel */}
        <aside className="w-full md:w-64 shrink-0 flex flex-col gap-4">
          {/* User mini-card if authenticated */}
          {isAuthenticated && (
            <div className="p-4 rounded-xl bg-surface border border-line flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-accent/20 border border-accent/40 text-accent font-semibold flex items-center justify-center text-sm shrink-0">
                {userInitial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-text truncate">
                  {user?.email}
                </div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface2 text-muted border border-line/60">
                    KYC L{user?.kycLevel ?? 1}
                  </span>
                  {user?.role === 'ADMIN' && (
                    <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/30 flex items-center gap-0.5">
                      <Shield className="w-2.5 h-2.5" />
                      ADMIN
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Navigation Panel */}
          <nav className="p-2 rounded-xl bg-surface border border-line flex flex-col gap-1 w-full">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all ${
                    item.active
                      ? 'bg-accent/15 text-accent font-semibold border border-accent/30 shadow-xs'
                      : 'text-muted hover:text-text hover:bg-surface2/60 font-medium'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${item.active ? 'text-accent' : 'text-muted'}`} />
                  <div className="flex flex-col min-w-0">
                    <span>{item.label}</span>
                    <span className="text-[11px] text-muted font-normal truncate hidden sm:block">
                      {item.description}
                    </span>
                  </div>
                </Link>
              );
            })}

            {/* Sign out link inside left panel */}
            {isAuthenticated && (
              <div className="pt-2 mt-2 border-t border-line/60">
                <button
                  type="button"
                  onClick={() => signout()}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-down hover:bg-down-soft/30 transition-colors font-medium text-left"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </nav>
        </aside>

        {/* Right Main Content Area */}
        <main className="flex-1 w-full min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
