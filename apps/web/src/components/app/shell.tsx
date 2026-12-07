import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Database,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Monitor,
  Moon,
  ScrollText,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Component, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { http, type SecuritySummary } from '../../lib/api';
import { cx, formatBytes, plural } from '../../lib/format';
import { useLive } from '../../lib/live';
import { useDashboard, useMe, useNodes } from '../../lib/queries';
import { useTheme } from '../../lib/theme';
import { Button } from '../ui/button';
import { DropdownMenu, MenuItem, MenuLabel, MenuRadio, MenuSeparator, Tip } from '../ui/overlays';
import { Avatar, Badge, Kbd, Meter, StatusDot, nodeTone } from '../ui/primitives';
import { Spinner } from '../ui/spinner';
import { CommandMenu, useCommandMenu } from './command-menu';
import { UploadPanel } from './uploads';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean; admin?: boolean; badge?: 'security' | 'nodes' }
const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Storage',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/buckets', label: 'Buckets', icon: Database },
      { to: '/analytics', label: 'Analytics', icon: LineChart },
    ],
  },
  {
    label: 'Cluster',
    items: [
      { to: '/nodes', label: 'Nodes', icon: Server, badge: 'nodes' },
      { to: '/lab', label: 'Simulation Lab', icon: FlaskConical, admin: true },
    ],
  },
  {
    label: 'Protection',
    items: [
      { to: '/security', label: 'Security', icon: ShieldCheck, admin: true, badge: 'security' },
      { to: '/audit', label: 'Audit log', icon: ScrollText },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/users', label: 'Users', icon: Users, admin: true },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];
const TITLES: Record<string, string> = Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.to, i.label])));
const SETTINGS_TITLES: Record<string, string> = { security: 'Security', 'api-keys': 'API keys', appearance: 'Appearance', system: 'System' };

export function Logo({ className, size = 28 }: { className?: string; size?: number }) {
  return (
    <span
      className={cx('brand-gradient relative grid shrink-0 place-items-center rounded-[9px] text-white shadow-[0_1px_2px_rgb(0_0_0/0.2),inset_0_1px_0_rgb(255_255_255/0.25)]', className)}
      style={{ width: size, height: size }}
    >
      <ShieldCheck style={{ width: size * 0.56, height: size * 0.56 }} strokeWidth={2.25} />
    </span>
  );
}

function useSecuritySummary(enabled: boolean) {
  return useQuery({ queryKey: ['security', 'summary'], queryFn: () => http.get<SecuritySummary>('/api/security/summary'), enabled, refetchInterval: 30_000 });
}

// ------------------------------------------------------------------------------------ sidebar
const COLLAPSE_KEY = 'sidebar-collapsed';
function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function NavRow({ item, collapsed, count, onNavigate }: { item: NavItem; collapsed: boolean; count?: { n: number; tone: 'bad' | 'warn' } | null; onNavigate?: () => void }) {
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cx(
          'group pressable press-subtle relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] transition-colors duration-150',
          isActive ? 'bg-surface-2 font-medium text-fg shadow-[inset_0_0_0_1px_var(--border)]' : 'text-fg-2 hover:bg-surface-2/70 hover:text-fg',
          collapsed && 'justify-center px-0',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span aria-hidden className="brand-gradient absolute top-2 bottom-2 -left-3 w-[3px] rounded-r-full" />}
          <item.icon className={cx('size-[17px] shrink-0', isActive ? 'text-brand' : 'text-fg-3 group-hover:text-fg-2')} strokeWidth={isActive ? 2.2 : 2} />
          {!collapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
          {count && count.n > 0 && (
            <span
              className={cx(
                'grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-semibold tabular-nums text-white',
                count.tone === 'bad' ? 'bg-bad' : 'bg-warn',
                collapsed && 'absolute -top-0.5 -right-0.5 h-4 min-w-4 text-[10px]',
              )}
            >
              {count.n}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
  return collapsed ? <Tip content={item.label} side="right">{link}</Tip> : link;
}

function ClusterCard({ collapsed }: { collapsed: boolean }) {
  const nodes = useNodes().data?.items ?? [];
  const live = useLive((s) => s.status);
  const down = nodes.filter((n) => n.status !== 'HEALTHY').length;
  const tone = !nodes.length ? 'neutral' : down === 0 ? 'good' : down === nodes.length ? 'bad' : 'warn';
  const label = !nodes.length ? 'No nodes' : down === 0 ? 'All systems normal' : `${plural(down, 'node needs', 'nodes need')} attention`;
  if (collapsed)
    return (
      <Tip content={label} side="right">
        <Link to="/nodes" className="mx-auto grid size-9 place-items-center rounded-lg hover:bg-surface-2">
          <StatusDot tone={tone} pulse={live === 'live' && tone === 'good'} />
        </Link>
      </Tip>
    );
  return (
    <Link to="/nodes" className="pressable press-subtle block rounded-xl bg-surface px-3 py-2.5 shadow-card transition-colors duration-150 hover:bg-surface-2/60">
      <div className="flex items-center gap-2 text-[12.5px]">
        <StatusDot tone={tone} pulse={live === 'live' && tone === 'good'} />
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="text-[11px] text-fg-3">{live === 'live' ? 'Live' : live === 'connecting' ? '…' : 'Polling'}</span>
      </div>
      <div className="mt-2 flex gap-1">
        {nodes.map((n) => (
          <Tip key={n.id} content={`${n.name}: ${n.status.toLowerCase().replace('_', ' ')}`}>
            <span className={cx('h-1.5 flex-1 rounded-full', { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', info: 'bg-info', neutral: 'bg-fg-3' }[nodeTone(n.status)])} />
          </Tip>
        ))}
      </div>
      <p className="mt-1.5 text-[11.5px] text-fg-3">{nodes.length ? `${nodes.length - down} of ${nodes.length} storage nodes healthy` : 'Waiting for heartbeats'}</p>
    </Link>
  );
}

function StorageMeter() {
  const d = useDashboard().data;
  if (!d) return null;
  return (
    <div className="rounded-xl px-3 py-2.5">
      <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
        <span className="font-medium text-fg-2">Storage</span>
        <span className="text-fg-3 tabular-nums">
          {formatBytes(d.storage.usedBytes)} / {formatBytes(d.storage.capacityBytes, 0)}
        </span>
      </div>
      <Meter value={Math.max(d.storage.usedPct, 0.8)} label="Cluster storage used" />
      <p className="mt-1.5 text-[11.5px] text-fg-3">
        {formatBytes(d.logical.bytes)} stored · {plural(d.logical.objectCount, 'object', 'objects')}
      </p>
    </div>
  );
}

function UserMenu({ collapsed }: { collapsed: boolean }) {
  const me = useMe().data;
  const { theme = 'system', setTheme } = useTheme();
  const qc = useQueryClient();
  const navigate = useNavigate();
  if (!me) return null;
  return (
    <DropdownMenu
      width="w-64"
      side="top"
      trigger={
        <button className={cx('pressable press-subtle flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left outline-none hover:bg-surface-2', collapsed && 'justify-center')} aria-label="Account menu">
          <Avatar name={me.name} email={me.email} size={30} />
          {!collapsed && (
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{me.name ?? me.email.split('@')[0]}</span>
              <span className="block truncate text-[11.5px] text-fg-3">{me.role === 'ADMIN' ? 'Administrator' : 'Member'}</span>
            </span>
          )}
        </button>
      }
    >
      <div className="px-2 pt-1.5 pb-2">
        <p className="truncate text-sm font-medium">{me.name ?? me.email.split('@')[0]}</p>
        <p className="truncate text-xs text-fg-2">{me.email}</p>
        <div className="mt-1.5">{me.role === 'ADMIN' ? <Badge tone="info">Administrator</Badge> : <Badge>Member</Badge>}</div>
      </div>
      <MenuSeparator />
      <MenuItem onClick={() => navigate('/settings')}>
        <Settings /> Settings
      </MenuItem>
      <MenuItem onClick={() => navigate('/settings/api-keys')}>
        <KeyRound /> API keys
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>Theme</MenuLabel>
      <MenuRadio
        value={theme as 'light' | 'dark' | 'system'}
        onChange={setTheme}
        options={[
          { value: 'light', label: 'Light', icon: <Sun /> },
          { value: 'dark', label: 'Dark', icon: <Moon /> },
          { value: 'system', label: 'System', icon: <Monitor /> },
        ]}
      />
      <MenuSeparator />
      <MenuItem
        onClick={async () => {
          await http.post('/api/auth/logout').catch(() => undefined);
          qc.clear();
          navigate('/login');
        }}
      >
        <LogOut /> Sign out
      </MenuItem>
    </DropdownMenu>
  );
}

function SidebarBody({ collapsed, onNavigate, onToggle }: { collapsed: boolean; onNavigate?: () => void; onToggle?: () => void }) {
  const me = useMe().data;
  const isAdmin = me?.role === 'ADMIN';
  const sec = useSecuritySummary(isAdmin).data;
  const nodes = useNodes().data?.items ?? [];
  const atRisk = nodes.filter((n) => n.status !== 'HEALTHY').length;
  const setOpen = useCommandMenu((s) => s.setOpen);
  const counts = {
    security: sec && sec.open > 0 ? { n: sec.open, tone: 'bad' as const } : null,
    nodes: atRisk > 0 ? { n: atRisk, tone: nodes.some((n) => n.status === 'OFFLINE' || n.status === 'HIGH_RISK') ? ('bad' as const) : ('warn' as const) } : null,
  };
  return (
    <div className="flex h-full flex-col">
      <div className={cx('flex h-14 shrink-0 items-center gap-2.5 px-4', collapsed && 'justify-center px-0')}>
        <Link to="/" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5" aria-label="AegisStore home">
          <Logo />
          {!collapsed && (
            <span className="min-w-0">
              <span className="block truncate text-[15px] leading-tight font-semibold tracking-tight">AegisStore</span>
              <span className="block truncate text-[11px] leading-tight text-fg-3">Self-healing object storage</span>
            </span>
          )}
        </Link>
        {onToggle && !collapsed && (
          <Tip content="Collapse sidebar">
            <button onClick={onToggle} className="pressable ml-auto grid size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg" aria-label="Collapse sidebar">
              <ChevronsLeft className="size-4" />
            </button>
          </Tip>
        )}
      </div>

      <div className={cx('px-3', collapsed && 'px-2')}>
        {collapsed ? (
          <Tip content="Search" side="right">
            <button onClick={() => setOpen(true)} className="pressable mx-auto grid size-9 place-items-center rounded-lg text-fg-2 hover:bg-surface-2" aria-label="Search">
              <Search className="size-4" />
            </button>
          </Tip>
        ) : (
          <button
            onClick={() => setOpen(true)}
            className="pressable press-subtle flex h-9 w-full items-center gap-2 rounded-lg bg-surface px-2.5 text-[13px] text-fg-3 shadow-[0_0_0_1px_var(--border-2)] hover:text-fg-2"
          >
            <Search className="size-3.5" /> Search or jump to…
            <span className="ml-auto flex gap-0.5">
              <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
        )}
      </div>

      <nav aria-label="Main" className={cx('mt-4 flex-1 space-y-5 overflow-y-auto px-3 pb-4', collapsed && 'px-2')}>
        {GROUPS.map((g) => {
          const items = g.items.filter((i) => !i.admin || isAdmin);
          if (!items.length) return null;
          return (
            <div key={g.label}>
              {!collapsed ? <p className="mb-1.5 px-2.5 text-[11px] font-medium tracking-[0.06em] text-fg-3 uppercase">{g.label}</p> : <div className="mx-auto mb-2 h-px w-6 bg-line" />}
              <div className="space-y-0.5">
                {items.map((i) => (
                  <NavRow key={i.to} item={i} collapsed={collapsed} count={i.badge ? counts[i.badge] : null} onNavigate={onNavigate} />
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      <div className={cx('shrink-0 space-y-2 border-t border-line p-3', collapsed && 'p-2')}>
        <ClusterCard collapsed={collapsed} />
        {!collapsed && <StorageMeter />}
        <UserMenu collapsed={collapsed} />
        {onToggle && collapsed && (
          <Tip content="Expand sidebar" side="right">
            <button onClick={onToggle} className="pressable mx-auto grid size-8 place-items-center rounded-md text-fg-3 hover:bg-surface-2 hover:text-fg" aria-label="Expand sidebar">
              <ChevronsRight className="size-4" />
            </button>
          </Tip>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------ top bar
function Breadcrumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split('/').filter(Boolean);
  const crumbs: { label: string; to?: string }[] = [];
  if (!parts.length) crumbs.push({ label: 'Overview' });
  else if (parts[0] === 'buckets') {
    crumbs.push({ label: 'Buckets', to: parts[1] ? '/buckets' : undefined });
    if (parts[1]) crumbs.push({ label: decodeURIComponent(parts[1]) });
  } else if (parts[0] === 'settings') {
    crumbs.push({ label: 'Settings', to: parts[1] ? '/settings' : undefined });
    if (parts[1]) crumbs.push({ label: SETTINGS_TITLES[parts[1]] ?? parts[1] });
  } else crumbs.push({ label: TITLES[`/${parts[0]}`] ?? 'Not found' });
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
      <span className="hidden text-fg-3 sm:inline">AegisStore</span>
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1.5">
          <ChevronRight className={cx('size-3.5 shrink-0 text-fg-3', i === 0 && 'hidden sm:block')} />
          {c.to ? (
            <Link to={c.to} className="truncate text-fg-2 hover:text-fg">
              {c.label}
            </Link>
          ) : (
            <span className="truncate font-medium text-fg">{c.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  return (
    <Tip content={dark ? 'Switch to light' : 'Switch to dark'}>
      <Button variant="ghost" size="icon" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label="Toggle theme">
        {dark ? <Sun /> : <Moon />}
      </Button>
    </Tip>
  );
}

function AlertsButton() {
  const isAdmin = useMe().data?.role === 'ADMIN';
  const sec = useSecuritySummary(isAdmin).data;
  if (!isAdmin) return null;
  const open = sec?.open ?? 0;
  return (
    <Tip content={open ? plural(open, 'open security alert', 'open security alerts') : 'No open security alerts'}>
      <Link to="/security" className="pressable relative grid size-8 place-items-center rounded-md text-fg-2 hover:bg-surface-2 hover:text-fg" aria-label="Security alerts">
        <Bell className="size-4" />
        {open > 0 && (
          <span className="absolute top-1 right-1 flex size-2">
            <span className="motion-safe-only absolute inset-0 animate-[pulse-ring_1.6s_var(--ease-out)_infinite] rounded-full bg-bad" />
            <span className="relative size-2 rounded-full bg-bad ring-2 ring-surface" />
          </span>
        )}
      </Link>
    </Tip>
  );
}

// ------------------------------------------------------------------------------------ shell
export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const setOpen = useCommandMenu((s) => s.setOpen);
  const loc = useLocation();
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  const toggle = () =>
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* private mode */
      }
      return !c;
    });

  return (
    <div className="min-h-dvh lg:flex">
      {/* desktop sidebar */}
      <aside
        className={cx(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-line bg-sidebar transition-[width] duration-200 ease-[var(--ease-out)] lg:block',
          collapsed ? 'w-[68px]' : 'w-[264px]',
        )}
      >
        <SidebarBody collapsed={collapsed} onToggle={toggle} />
      </aside>

      {/* mobile drawer */}
      <div className={cx('fixed inset-0 z-40 lg:hidden', mobileOpen ? 'pointer-events-auto' : 'pointer-events-none')} aria-hidden={!mobileOpen}>
        <div onClick={() => setMobileOpen(false)} className={cx('absolute inset-0 bg-black/40 transition-opacity duration-200', mobileOpen ? 'opacity-100' : 'opacity-0')} />
        <aside
          className={cx(
            'absolute inset-y-0 left-0 w-[280px] border-r border-line bg-sidebar shadow-popover transition-transform duration-300 ease-[var(--ease-drawer)]',
            mobileOpen ? 'translate-x-0' : '-translate-x-full',
          )}
        >
          <button onClick={() => setMobileOpen(false)} className="pressable absolute top-3.5 right-3 grid size-7 place-items-center rounded-md text-fg-2 hover:bg-surface-2" aria-label="Close menu">
            <X className="size-4" />
          </button>
          <SidebarBody collapsed={false} onNavigate={() => setMobileOpen(false)} />
        </aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-bg/80 backdrop-blur-xl backdrop-saturate-150">
          <div className="mx-auto flex h-14 w-full max-w-[1360px] items-center gap-3 px-4 md:px-8">
            <Button variant="ghost" size="icon" className="-ml-1.5 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Menu />
            </Button>
            <Link to="/" className="lg:hidden" aria-label="AegisStore home">
              <Logo size={26} />
            </Link>
            <Breadcrumbs />
            <div className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Search">
                <Search />
              </Button>
              <AlertsButton />
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 pt-8 pb-24 md:px-8">
          <ErrorBoundary>
            {/* the shell stays put while a page chunk loads */}
            <Suspense
              fallback={
                <div className="grid min-h-[40vh] place-items-center text-fg-3">
                  <Spinner className="size-5" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <CommandMenu />
      <UploadPanel />
    </div>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <p className="text-lg font-semibold">Something went wrong</p>
        <p className="mt-2 text-sm text-fg-2">This view crashed while rendering. Your data is safe.</p>
        <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-surface-2 p-3 text-left font-mono text-xs text-fg-2">{this.state.error.message}</pre>
        <Button className="mt-5" onClick={() => location.reload()}>
          Reload page
        </Button>
      </div>
    );
  }
}
