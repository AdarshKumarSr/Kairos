'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandLogo } from './BrandLogo';
import { Button } from './ui/Button';
import { useAuth } from '../stores/useAuth';
import { Menu, X, Settings, User } from 'lucide-react';

interface NavbarProps {
  fluid?: boolean;
}

interface NavLinkItem {
  label: string;
  href: string;
  activeCheck?: (p: string) => boolean;
}

export function Navbar({ fluid = false }: NavbarProps) {
  const pathname = usePathname();
  const { isAuthenticated, user, signout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinks: NavLinkItem[] = [
    { label: 'Trade', href: '/trade/SOL_USDT', activeCheck: (p: string) => p.startsWith('/trade') },
  ];

  if (isAuthenticated) {
    navLinks.push(
      { label: 'Wallet', href: '/wallet' },
      { label: 'Orders', href: '/orders' }
    );
    if (user?.role === 'ADMIN') {
      navLinks.push({ label: 'Admin', href: '/admin' });
    }
  }

  const isLinkActive = (item: (typeof navLinks)[0]) => {
    if (item.activeCheck) return item.activeCheck(pathname);
    return pathname === item.href;
  };

  const userInitial = user?.email ? user.email.charAt(0).toUpperCase() : 'U';

  return (
    <header className="sticky top-0 z-40 w-full border-b border-line bg-bg/95 backdrop-blur-md select-none transition-colors">
      <div
        className={`${
          fluid ? 'px-4 sm:px-6' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'
        } h-14 flex items-center justify-between gap-4`}
      >
        {/* Left: Brand + Desktop Links */}
        <div className="flex items-center gap-8">
          <BrandLogo size="md" />

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navLinks.map((item) => {
              const active = isLinkActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`relative py-4 transition-colors ${
                    active
                      ? 'text-text font-semibold'
                      : 'text-muted hover:text-text'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-accent rounded-full" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right: Settings Icon + Profile / Auth Actions */}
        <div className="hidden md:flex items-center gap-3">
          {/* Settings Icon Button */}
          <Link
            href="/settings"
            title="Settings & Appearance"
            aria-label="Settings"
            className={`p-2 rounded-lg border transition-colors ${
              pathname === '/settings'
                ? 'bg-accent/15 border-accent/40 text-accent shadow-xs'
                : 'bg-surface border-line text-muted hover:text-text hover:bg-surface2'
            }`}
          >
            <Settings className="w-4 h-4" />
          </Link>

          {isAuthenticated ? (
            /* Profile Icon Button */
            <Link
              href="/profile"
              title="Account Profile"
              aria-label="Profile"
              className={`flex items-center gap-2 p-1.5 px-2.5 rounded-lg border transition-colors ${
                pathname === '/profile'
                  ? 'bg-accent/15 border-accent/40 text-accent font-semibold shadow-xs'
                  : 'bg-surface border-line text-muted hover:text-text hover:bg-surface2'
              }`}
            >
              <div className="w-5 h-5 rounded-full bg-accent/20 border border-accent/30 text-accent text-xs font-bold flex items-center justify-center shrink-0">
                {userInitial}
              </div>
              <User className="w-3.5 h-3.5" />
              {user?.role === 'ADMIN' && (
                <span className="w-1.5 h-1.5 rounded-full bg-accent" title="Admin account" />
              )}
            </Link>
          ) : (
            <div className="flex items-center gap-2">
              <Link href="/signin">
                <Button variant="ghost" size="sm" className="h-8 text-xs font-medium">
                  Sign in
                </Button>
              </Link>
              <Link href="/signup">
                <Button variant="primary" size="sm" className="h-8 text-xs font-medium">
                  Get started
                </Button>
              </Link>
            </div>
          )}
        </div>

        {/* Mobile menu trigger */}
        <div className="flex md:hidden items-center gap-2">
          <Link
            href="/settings"
            title="Settings"
            aria-label="Settings"
            className="p-1.5 rounded-lg border border-line text-muted hover:text-text transition-colors"
          >
            <Settings className="w-4 h-4" />
          </Link>

          {isAuthenticated && (
            <Link
              href="/profile"
              title="Profile"
              aria-label="Profile"
              className="p-1.5 rounded-lg border border-line text-muted hover:text-text transition-colors"
            >
              <User className="w-4 h-4" />
            </Link>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="p-1.5 rounded-lg border border-line text-muted hover:text-text transition-colors"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile dropdown drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-b border-line bg-surface/98 px-5 py-4 flex flex-col gap-3 shadow-lg">
          <nav className="flex flex-col gap-1">
            {navLinks.map((item) => {
              const active = isLinkActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'bg-accent/10 text-accent font-semibold'
                      : 'text-muted hover:text-text hover:bg-surface2/60'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}

            <Link
              href="/settings"
              onClick={() => setMobileMenuOpen(false)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                pathname === '/settings'
                  ? 'bg-accent/10 text-accent font-semibold'
                  : 'text-muted hover:text-text hover:bg-surface2/60'
              }`}
            >
              <Settings className="w-4 h-4" />
              Settings
            </Link>

            {isAuthenticated && (
              <Link
                href="/profile"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  pathname === '/profile'
                    ? 'bg-accent/10 text-accent font-semibold'
                    : 'text-muted hover:text-text hover:bg-surface2/60'
                }`}
              >
                <User className="w-4 h-4" />
                Profile
              </Link>
            )}
          </nav>

          <div className="pt-3 border-t border-line/60 flex flex-col gap-2">
            {isAuthenticated ? (
              <>
                <div className="px-3 py-1.5 text-xs text-muted font-mono truncate">
                  {user?.email}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    signout();
                    setMobileMenuOpen(false);
                  }}
                  className="w-full text-xs text-down hover:bg-down-soft/30"
                >
                  Sign out
                </Button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Link href="/signin" onClick={() => setMobileMenuOpen(false)}>
                  <Button variant="ghost" size="sm" className="w-full text-xs">
                    Sign in
                  </Button>
                </Link>
                <Link href="/signup" onClick={() => setMobileMenuOpen(false)}>
                  <Button variant="primary" size="sm" className="w-full text-xs">
                    Register
                  </Button>
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
