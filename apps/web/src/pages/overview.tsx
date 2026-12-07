import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Download,
  Files,
  FlaskConical,
  FolderPlus,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserRound,
  Wrench,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useHealing } from '../components/app/healing';
import { BarList, ChartCard, Legend, SegmentBar, Sparkline, TimeSeries, timeTick, useHidden } from '../components/charts/chart-kit';
import { Topology } from '../components/figures/topology';
import { buttonStyles } from '../components/ui/button';
import { Segmented } from '../components/ui/overlays';
import { Bytes, Card, CardHeader, EmptyState, Num, RelativeTime, Skeleton } from '../components/ui/primitives';
import { http, type AnalyticsOverview, type Range, type SecuritySummary, type UptimeData } from '../lib/api';
import { cx, formatBytes, formatCompact, formatNumber, humanizeAction, plural } from '../lib/format';
import { useDashboard, useMe, useNodes, usePollInterval } from '../lib/queries';

export const RANGE_OPTIONS: { value: Range; label: string }[] = [
  { value: '1h', label: '1h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

export function useAnalytics(range: Range) {
  const refetchInterval = usePollInterval(15_000, 60_000);
  return useQuery({
    queryKey: ['analytics', range],
    queryFn: () => http.get<AnalyticsOverview>(`/api/analytics/overview?range=${range}`),
    placeholderData: keepPreviousData,
    refetchInterval,
  });
}

// ---------------------------------------------------------------------------- activity styling
const tint = (v: string) => `bg-[color-mix(in_srgb,var(${v})_14%,transparent)] text-[var(${v})]`;
function activityStyle(a: string): { icon: LucideIcon; cls: string } {
  if (a.includes('integrity') || a.startsWith('security')) return { icon: ShieldAlert, cls: 'bg-bad-soft text-bad-text' };
  if (a.includes('upload') || a.startsWith('multipart')) return { icon: Upload, cls: tint('--series-1') };
  if (a.includes('download')) return { icon: Download, cls: tint('--series-3') };
  if (a.includes('delete') || a.includes('purge')) return { icon: Trash2, cls: tint('--series-2') };
  if (a.startsWith('replica') || a.includes('restore')) return { icon: Wrench, cls: 'bg-good-soft text-good-text' };
  if (a.startsWith('node')) return { icon: HardDrive, cls: 'bg-warn-soft text-warn-text' };
  if (a.startsWith('bucket') || a.startsWith('grant')) return { icon: FolderPlus, cls: tint('--series-4') };
  if (a.startsWith('apikey') || a.startsWith('share')) return { icon: KeyRound, cls: 'bg-surface-2 text-fg-2' };
  if (a.startsWith('auth') || a.startsWith('user')) return { icon: UserRound, cls: 'bg-surface-2 text-fg-2' };
  return { icon: Activity, cls: 'bg-surface-2 text-fg-2' };
}

// ------------------------------------------------------------------------------------ pieces
/** 0-100 health score, drawn as a ring with the brand gradient. */
function HealthRing({ score, size = 132 }: { score: number | null; size?: number }) {
  const r = 52, c = 2 * Math.PI * r;
  const pct = score === null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" className="size-full -rotate-90">
        <defs>
          <linearGradient id="health-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--brand)" />
            <stop offset="100%" stopColor="var(--brand-2)" />
          </linearGradient>
        </defs>
        <circle cx="60" cy="60" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="9" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="url(#health-grad)"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          className="transition-[stroke-dashoffset] duration-700 ease-[var(--ease-out)]"
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-[34px] leading-none font-semibold tracking-[-0.04em]">{score === null ? '–' : <Num value={Math.round(pct)} />}</div>
          <div className="mt-1 text-[11px] font-medium tracking-wide text-fg-3 uppercase">Health</div>
        </div>
      </div>
    </div>
  );
}

function Delta({ from, to, label }: { from: number; to: number; label: string }) {
  if (!from && !to) return null;
  const pct = from ? ((to - from) / from) * 100 : 100;
  const flat = Math.abs(pct) < 0.5;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-fg-2">
      <span className={cx('inline-flex items-center rounded-md px-1.5 py-0.5 font-medium tabular-nums', flat ? 'bg-surface-2 text-fg-2' : 'bg-brand-soft text-brand-text')}>
        {flat ? '±0%' : `${pct > 0 ? '+' : ''}${pct >= 100 || pct <= -100 ? Math.round(pct) : pct.toFixed(1)}%`}
      </span>
      {label}
    </span>
  );
}

function KpiCard({ icon: Icon, label, value, sub, trend, delta, to }: { icon: LucideIcon; label: string; value: ReactNode; sub?: ReactNode; trend?: number[]; delta?: ReactNode; to?: string }) {
  const body = (
    <Card className={cx('flex h-full flex-col p-5', to && 'hover-raise press-subtle pressable')}>
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-lg bg-brand-soft text-brand-text">
          <Icon className="size-4" />
        </span>
        <p className="text-[13px] font-medium text-fg-2">{label}</p>
        {to && <ArrowUpRight className="ml-auto size-4 text-fg-3" />}
      </div>
      <div className="mt-4 text-[30px] leading-none font-semibold tracking-[-0.03em]">{value}</div>
      {delta && <div className="mt-2.5">{delta}</div>}
      {trend && trend.length > 1 ? <Sparkline values={trend} className="mt-4" height={34} /> : null}
      {sub && <p className="mt-auto pt-3 text-xs text-fg-2">{sub}</p>}
    </Card>
  );
  return to ? (
    <Link to={to} className="block h-full rounded-xl">
      {body}
    </Link>
  ) : (
    body
  );
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

// ------------------------------------------------------------------------------------ page
export function OverviewPage() {
  const [range, setRange] = useState<Range>('7d');
  const dash = useDashboard();
  const nodes = useNodes();
  const an = useAnalytics(range);
  const { hidden, toggle } = useHidden();
  const me = useMe().data;
  const isAdmin = me?.role === 'ADMIN';
  const security = useQuery({ queryKey: ['security', 'summary'], queryFn: () => http.get<SecuritySummary>('/api/security/summary'), enabled: isAdmin, refetchInterval: 30_000 });
  const uptime = useQuery({ queryKey: ['uptime', '7d'], queryFn: () => http.get<UptimeData>('/api/nodes/uptime?range=7d'), staleTime: 60_000 });
  const healing = useHealing();
  const d = dash.data;
  const a = an.data;
  const sec = security.data;
  const hq = healing.data?.queue;
  const tick = timeTick(range);

  const requests = (a?.totals.uploads ?? 0) + (a?.totals.downloads ?? 0);
  const integrityTotal = a ? a.integrity.healthy + a.integrity.degraded + a.integrity.unavailable : 0;
  const healthyPct = integrityTotal ? (a!.integrity.healthy / integrityTotal) * 100 : 100;
  const nodesOk = d ? d.nodes.healthy / Math.max(1, d.nodes.total) : null;
  const openAlerts = sec?.open ?? 0;
  const score = d && a ? 45 * nodesOk! + 40 * (healthyPct / 100) + (isAdmin ? (openAlerts ? 5 : 15) : 15) : null;
  const up = uptime.data?.nodes.filter((n) => n.uptimePct !== null) ?? [];
  const uptimePct = up.length ? up.reduce((s, n) => s + (n.uptimePct ?? 0), 0) / up.length : null;
  const half = (xs: number[]) => {
    const m = Math.floor(xs.length / 2);
    return [xs.slice(0, m).reduce((s, v) => s + v, 0), xs.slice(m).reduce((s, v) => s + v, 0)] as const;
  };
  const reqSeries = a?.activity.map((p) => p.uploads + p.downloads) ?? [];
  const [reqA, reqB] = half(reqSeries);
  const series = [
    { key: 'uploads', label: 'Uploads', color: 'var(--series-1)' },
    { key: 'downloads', label: 'Downloads', color: 'var(--series-2)' },
  ];
  const summary = !d
    ? 'Loading your cluster…'
    : [
        d.nodes.atRisk ? `${plural(d.nodes.atRisk, 'node needs', 'nodes need')} attention` : `all ${d.nodes.total} storage nodes are healthy`,
        `${formatNumber(d.logical.objectCount)} objects are ${healthyPct >= 99.95 ? 'fully replicated' : `${healthyPct.toFixed(1)}% fully replicated`}`,
        isAdmin ? (openAlerts ? `${plural(openAlerts, 'security alert is', 'security alerts are')} open` : 'no security alerts are open') : null,
      ]
        .filter(Boolean)
        .join(', ');

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------------ hero */}
      <section className="hero-wash relative overflow-hidden rounded-2xl p-6 shadow-card md:p-8">
        <div aria-hidden className="dot-grid absolute inset-0 opacity-50 [mask-image:linear-gradient(to_left,black,transparent_60%)]" />
        <div className="relative flex flex-col gap-6 md:flex-row md:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-brand-text">{new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</p>
            <h1 className="mt-1.5 text-[28px] leading-tight font-semibold tracking-[-0.03em] md:text-[32px]">
              {greeting()}, {me?.name?.split(' ')[0] ?? me?.email.split('@')[0] ?? 'there'}
            </h1>
            <p className="mt-2 max-w-xl text-[15px] text-fg-2">{summary.charAt(0).toUpperCase() + summary.slice(1)}.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/buckets" className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                <Upload /> Upload files
              </Link>
              <Link to="/buckets?new=1" className={buttonStyles({ size: 'lg' })}>
                <Plus /> New bucket
              </Link>
              {isAdmin && (
                <Link to="/lab" className={buttonStyles({ variant: 'ghost', size: 'lg' })}>
                  <FlaskConical /> Simulation Lab
                </Link>
              )}
            </div>
          </div>
          <div className="flex items-center gap-6">
            <HealthRing score={score} />
            <dl className="grid gap-3 text-[13px]">
              <div>
                <dt className="text-fg-3">Uptime · 7 days</dt>
                <dd className="font-semibold tabular-nums">{uptimePct === null ? '–' : `${uptimePct.toFixed(2)}%`}</dd>
              </div>
              <div>
                <dt className="text-fg-3">Fully replicated</dt>
                <dd className="font-semibold tabular-nums">{a ? `${healthyPct.toFixed(1)}%` : '–'}</dd>
              </div>
              {isAdmin && (
                <div>
                  <dt className="text-fg-3">Protection</dt>
                  <dd className={cx('inline-flex items-center gap-1 font-semibold', openAlerts ? 'text-bad-text' : 'text-good-text')}>
                    {openAlerts ? <ShieldAlert className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
                    {openAlerts ? `${openAlerts} open` : 'Active'}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      </section>

      {isAdmin && openAlerts > 0 && (
        <Link to="/security" className="flex items-center gap-3 rounded-xl bg-bad-soft px-4 py-3 text-[13px] text-bad-text transition-opacity duration-150 hover:opacity-90">
          <ShieldAlert className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{plural(openAlerts, 'open security alert', 'open security alerts')}</span>
            <span className="opacity-90">
              {' '}
              · {formatNumber(sec!.protectedVersions)} versions protected{sec!.lockedBuckets.length ? ` · ${plural(sec!.lockedBuckets.length, 'bucket', 'buckets')} locked` : ''}
            </span>
          </span>
          <span className="shrink-0 font-medium">Review →</span>
        </Link>
      )}

      {/* ------------------------------------------------------------------ KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <h2 className="text-[15px] font-semibold tracking-tight">Cluster at a glance</h2>
        <Segmented label="Time range" value={range} onChange={setRange} options={RANGE_OPTIONS} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          icon={Database}
          label="Stored data"
          to="/analytics"
          value={d ? <Bytes value={d.logical.bytes} /> : <Skeleton className="h-8 w-28" />}
          delta={a && a.storage.length > 1 ? <Delta from={a.storage[0]!.bytes} to={a.storage.at(-1)!.bytes} label={`in ${range}`} /> : undefined}
          trend={a?.storage.map((s) => s.bytes)}
          sub={d ? `${formatBytes(d.storage.usedBytes)} on disk across replicas · ${d.storage.usedPct}% of capacity` : undefined}
        />
        <KpiCard
          icon={Files}
          label="Objects"
          to="/buckets"
          value={d ? <Num value={d.logical.objectCount} /> : <Skeleton className="h-8 w-20" />}
          delta={a && a.storage.length > 1 ? <Delta from={a.storage[0]!.objects} to={a.storage.at(-1)!.objects} label={`in ${range}`} /> : undefined}
          trend={a?.storage.map((s) => s.objects)}
          sub={d ? `in ${plural(d.logical.bucketCount, 'bucket', 'buckets')}` : undefined}
        />
        <KpiCard
          icon={Activity}
          label={`Requests · ${range}`}
          to="/analytics"
          value={a ? <Num value={requests} /> : <Skeleton className="h-8 w-20" />}
          delta={reqSeries.length > 3 ? <Delta from={reqA} to={reqB} label="vs first half" /> : undefined}
          trend={reqSeries}
          sub={a ? `${formatCompact(a.totals.uploads)} uploads · ${formatCompact(a.totals.downloads)} downloads · ${formatBytes(a.totals.downloadBytes)} served` : undefined}
        />
        <KpiCard
          icon={Server}
          label="Storage nodes"
          to="/nodes"
          value={
            d ? (
              <span>
                <Num value={d.nodes.healthy} />
                <span className="text-lg font-medium text-fg-3"> / {d.nodes.total} healthy</span>
              </span>
            ) : (
              <Skeleton className="h-8 w-16" />
            )
          }
          sub={
            d ? (
              d.nodes.atRisk ? (
                <span className="inline-flex items-center gap-1 font-medium text-bad-text">
                  <AlertTriangle className="size-3.5" /> {plural(d.nodes.atRisk, 'node needs', 'nodes need')} attention
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-good-text">
                  <CheckCircle2 className="size-3.5" /> All nodes operational
                </span>
              )
            ) : undefined
          }
          delta={
            <div className="flex gap-1">
              {(nodes.data?.items ?? []).map((n) => (
                <span key={n.id} className={cx('h-1.5 flex-1 rounded-full', n.status === 'HEALTHY' ? 'bg-good' : n.status === 'WARNING' ? 'bg-warn' : 'bg-bad')} />
              ))}
            </div>
          }
        />
      </div>

      {/* ------------------------------------------------------------------ charts + protection */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ChartCard
          className="lg:col-span-2"
          title="Requests"
          description="Uploads and downloads per interval"
          fetching={an.isFetching && !!a}
          legend={<Legend series={series} hidden={hidden} onToggle={toggle} mark="rect" />}
          table={a ? { columns: ['Time', 'Uploads', 'Downloads'], rows: a.activity.filter((p) => p.uploads || p.downloads).map((p) => [tick(p.t), p.uploads, p.downloads]) } : undefined}
        >
          {a ? <TimeSeries kind="bar" stacked data={a.activity} series={series} hidden={hidden} format={formatNumber} labelFormat={tick} height={250} /> : <Skeleton className="m-3 h-[238px]" />}
        </ChartCard>

        <Card className="flex flex-col">
          <CardHeader
            title={isAdmin ? 'Protection' : 'Data integrity'}
            description={isAdmin ? 'Integrity, self-healing and ransomware defence' : 'Current objects by available replicas'}
            action={
              isAdmin ? (
                <Link to="/security" className="text-[13px] text-fg-2 hover:text-fg">
                  Security
                </Link>
              ) : undefined
            }
          />
          <div className="space-y-4 px-5 pb-5">
            {a ? (
              <div>
                <p className="mb-3 text-[26px] leading-none font-semibold tracking-tight">
                  <Num value={Math.round(healthyPct * 10) / 10} suffix="%" />
                  <span className="ml-2 text-[13px] font-normal text-fg-2">of objects fully replicated</span>
                </p>
                <SegmentBar
                  parts={[
                    { key: 'h', label: 'Healthy', value: a.integrity.healthy, color: 'var(--good)', icon: <CheckCircle2 className="size-3.5 text-good" /> },
                    { key: 'd', label: 'Degraded', value: a.integrity.degraded, color: 'var(--warn)', icon: <AlertTriangle className="size-3.5 text-warn" /> },
                    { key: 'u', label: 'Unavailable', value: a.integrity.unavailable, color: 'var(--bad)', icon: <XCircle className="size-3.5 text-bad" /> },
                  ]}
                />
              </div>
            ) : (
              <Skeleton className="h-16" />
            )}
            <ul className="divide-y divide-line rounded-lg shadow-[inset_0_0_0_1px_var(--border)]">
              <li className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                <Wrench className="size-4 shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 text-fg-2">Self-healing</span>
                <span className="font-medium">{hq ? (hq.running + hq.queued > 0 ? `${hq.running + hq.queued} jobs running` : `${formatNumber(hq.repaired24h)} repaired · 24 h`) : '–'}</span>
              </li>
              {isAdmin && (
                <>
                  <li className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                    <ShieldCheck className="size-4 shrink-0 text-fg-3" />
                    <span className="min-w-0 flex-1 text-fg-2">Protected versions</span>
                    <span className="font-medium tabular-nums">{sec ? formatNumber(sec.protectedVersions) : '–'}</span>
                  </li>
                  <li className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                    <Lock className="size-4 shrink-0 text-fg-3" />
                    <span className="min-w-0 flex-1 text-fg-2">Locked buckets</span>
                    <span className="font-medium tabular-nums">{sec ? sec.lockedBuckets.length : '–'}</span>
                  </li>
                  <li className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
                    <ShieldAlert className="size-4 shrink-0 text-fg-3" />
                    <span className="min-w-0 flex-1 text-fg-2">Alerts · 30 days</span>
                    <span className="font-medium tabular-nums">{sec ? formatNumber(sec.daily.reduce((s, x) => s + x.n, 0)) : '–'}</span>
                  </li>
                </>
              )}
            </ul>
          </div>
        </Card>

        <ChartCard
          className="lg:col-span-2"
          title="Storage growth"
          description="Bytes stored across all versions you can access"
          fetching={an.isFetching && !!a}
          table={a ? { columns: ['Time', 'Stored', 'Objects'], rows: a.storage.map((s) => [tick(s.t), formatBytes(s.bytes), s.objects]) } : undefined}
        >
          {a ? (
            <TimeSeries kind="area" data={a.storage} series={[{ key: 'bytes', label: 'Stored', color: 'var(--series-1)' }]} format={(v) => formatBytes(v)} axisFormat={(v) => formatBytes(v, 0)} labelFormat={tick} height={230} />
          ) : (
            <Skeleton className="m-3 h-[218px]" />
          )}
        </ChartCard>

        <Card className="flex flex-col">
          <CardHeader title="Cluster" description="Live heartbeats from every storage node" action={<Link to="/nodes" className="text-[13px] text-fg-2 hover:text-fg">View nodes</Link>} />
          <div className="flex flex-1 items-center px-3 pb-3">{nodes.data ? <Topology nodes={nodes.data.items} /> : <Skeleton className="h-48 w-full" />}</div>
          <div className="border-t border-line px-5 py-3.5">
            <ul className="space-y-2.5">
              {(d?.perNode ?? []).map((n) => (
                <li key={n.id} className="flex items-center gap-3 text-[13px]">
                  <span className={cx('size-2 shrink-0 rounded-full', n.status === 'HEALTHY' ? 'bg-good' : n.status === 'WARNING' ? 'bg-warn' : 'bg-bad')} />
                  <span className="min-w-0 flex-1 truncate">{n.name}</span>
                  <span className="text-fg-3 tabular-nums">{formatCompact(n.blobCount)} blobs</span>
                  <span className="w-16 text-right font-medium tabular-nums">{formatBytes(n.usedBytes)}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        {/* ------------------------------------------------------------------ activity + buckets */}
        <Card className="lg:col-span-2">
          <CardHeader title="Recent activity" description="Latest storage, healing and security events" action={<Link to="/audit" className="text-[13px] text-fg-2 hover:text-fg">View all</Link>} />
          {d && d.recentActivity.length === 0 ? (
            <EmptyState icon={<Activity />} title="No activity yet" description="Create a bucket and upload a file to see it here." />
          ) : (
            <ul className="divide-y divide-line">
              {(d?.recentActivity ?? []).slice(0, 8).map((ev) => {
                const { icon: Icon, cls } = activityStyle(ev.action);
                const m = ev.metadata as Record<string, string | number | undefined>;
                const what = m.key ?? m.bucket ?? m.name;
                return (
                  <li key={ev.id} className="flex items-center gap-3 px-5 py-3">
                    <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg', cls)}>
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px]">
                        <span className="font-medium">{humanizeAction(ev.action)}</span>
                        {what !== undefined && <span className="text-fg-2"> · {String(what)}</span>}
                      </p>
                      <p className="truncate text-xs text-fg-3">
                        {ev.actor ?? 'system'}
                        {m.bucket && m.key ? ` · ${m.bucket}` : ''}
                      </p>
                    </div>
                    <RelativeTime iso={ev.createdAt} className="shrink-0 text-xs text-fg-3" />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Largest buckets" description="By bytes stored" action={<Link to="/buckets" className="text-[13px] text-fg-2 hover:text-fg">All buckets</Link>} />
          <BarList
            empty="No buckets yet"
            format={(v) => formatBytes(v)}
            items={(a?.byBucket ?? []).slice(0, 8).map((b) => ({
              key: b.bucket,
              label: (
                <Link to={`/buckets/${b.bucket}`} className="flex items-center gap-2 hover:underline">
                  <Database className="size-3.5 text-fg-3" />
                  {b.bucket}
                </Link>
              ),
              value: b.bytes,
              sub: `${formatCompact(b.objects)} obj`,
            }))}
          />
        </Card>
      </div>
    </div>
  );
}
