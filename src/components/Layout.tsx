import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import {
  Award,
  ExternalLink,
  Hexagon,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  PenLine,
  Shield,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { PHASE_LABELS, ROLE_LABELS, type ContestPhase } from '../shared/types';
import { useSession } from '../lib/session';

const PHASE_BADGE_STYLES: Record<ContestPhase, string> = {
  PREP: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
  SUBMISSION: 'bg-brand-soft text-brand border-brand-border',
  VOTING: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  ARCHIVED: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
};

export function Layout() {
  const { config, identity, logout } = useSession();
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('hexathon-theme', dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [dark]);

  const phase = config?.phase ?? 'PREP';
  const navItems = [
    { to: '/', label: '首页', icon: Hexagon, end: true },
    { to: '/submit', label: '投稿', icon: PenLine },
    { to: '/entries', label: '广场', icon: LayoutGrid },
    { to: '/verify', label: '核验', icon: Award },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-surface text-ink">
      <header className="sticky top-0 z-40 border-b border-border bg-surface-elevated/90 backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link to="/" className="flex items-center gap-2 font-bold tracking-tight text-ink hover:opacity-90">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-white shadow-xs">
                <Hexagon className="h-4.5 w-4.5" />
              </span>
              <span className="text-base">Hexathon</span>
            </Link>
            <span
              className={`hidden sm:inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PHASE_BADGE_STYLES[phase]}`}
            >
              {PHASE_LABELS[phase]}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-1" aria-label="主导航">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-brand-soft text-brand'
                        : 'text-ink-muted hover:bg-surface-soft hover:text-ink'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {identity ? (
              <div className="hidden sm:flex items-center gap-2 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-xs">
                <UserCheck className="h-3.5 w-3.5 text-brand" />
                <span className="font-semibold text-ink max-w-[120px] truncate">{identity.nickname}</span>
                <span className="text-ink-muted">· {ROLE_LABELS[identity.role]}</span>
                <button
                  type="button"
                  onClick={logout}
                  title="退出登录"
                  className="ml-0.5 rounded p-0.5 text-ink-muted hover:text-rose-500 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Link
                to="/submit"
                className="hidden sm:inline-flex items-center rounded-lg border border-border bg-surface-soft px-3 py-1.5 text-xs font-medium text-ink-muted hover:border-brand-border hover:text-ink transition-colors"
              >
                登录 / 绑定
              </Link>
            )}

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-elevated text-ink-muted hover:bg-surface-soft hover:text-ink transition-colors"
              aria-label={dark ? '浅色主题' : '深色主题'}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="flex md:hidden h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface-elevated text-ink-muted"
              aria-label="导航菜单"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden border-t border-border bg-surface-elevated px-4 py-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
                      isActive ? 'bg-brand-soft text-brand' : 'text-ink-muted hover:bg-surface-soft'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </NavLink>
              );
            })}
            {identity && (
              <div className="pt-2 border-t border-border flex items-center justify-between text-xs text-ink-muted">
                <span>{identity.nickname} · {ROLE_LABELS[identity.role]}</span>
                <button type="button" onClick={logout} className="text-rose-500 font-medium">
                  退出
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="mt-16 border-t border-border bg-surface-elevated/60">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-3 px-4 py-5 sm:px-6 text-xs text-ink-muted">
          <span>{config?.rules.edition || 'Hexathon #1'} · Hex Casting 中文社区</span>
          <div className="flex items-center gap-4">
            <a
              href={config?.rules.editor_url || 'https://hexcasting.cn/editor/'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:text-brand transition-colors"
            >
              教程编辑器 <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="https://hexcasting.cn/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:text-brand transition-colors"
            >
              hexcasting.cn <ExternalLink className="h-3 w-3" />
            </a>
            <Link
              to="/admin"
              className="inline-flex items-center gap-1 text-ink-faint hover:text-ink transition-colors"
            >
              <Shield className="h-3 w-3" /> 管理
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
