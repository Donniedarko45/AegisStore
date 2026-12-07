import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Ban, CheckCheck, FileLock2, FileWarning, Lock, LockOpen, Repeat, RotateCcw, ShieldAlert, ShieldCheck, ShieldX, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChartCard, Legend, TimeSeries, useHidden } from '../components/charts/chart-kit';
import { Button } from '../components/ui/button';
import { ConfirmDialog, Modal, Segmented, Sheet, SwitchField } from '../components/ui/overlays';
import { Badge, Card, CardHeader, EmptyState, ErrorNote, Mono, PageHeader, RelativeTime, Skeleton, Th, Td, type Tone } from '../components/ui/primitives';
import { http, type RecoveryPlan, type SecurityEvent, type SecurityEventDetail, type SecuritySignal, type SecuritySummary, type Severity } from '../lib/api';
import { cx, formatDateTime, formatNumber, formatTime, plural, relativeTime } from '../lib/format';

export const severityTone = (s: Severity): Tone => (s === 'CRITICAL' || s === 'HIGH' ? 'bad' : s === 'MEDIUM' ? 'warn' : 'neutral');
const KIND: Record<SecurityEvent['kind'], string> = { RANSOMWARE: 'Possible ransomware', MASS_DELETE: 'Mass deletion', ANOMALY: 'Unusual activity' };
const SIGNAL: Record<string, string> = {
  DELETE_BURST: 'Delete burst',
  OVERWRITE_BURST: 'Overwrite burst',
  ENTROPY_SHIFT: 'Encrypted overwrites',
  EXTENSION_CHURN: 'Ransomware file names',
  RATE_ANOMALY: 'Request-rate spike',
};
const STATUS: Record<SecurityEvent['status'], { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'bad' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'warn' },
  RESOLVED: { label: 'Resolved', tone: 'good' },
  FALSE_POSITIVE: { label: 'False positive', tone: 'neutral' },
};

const ACTIVITY_SERIES = [
  { key: 'uploads', label: 'Writes', color: 'var(--series-1)' },
  { key: 'suspicious', label: 'Encrypted overwrites', color: 'var(--series-2)' },
  { key: 'deletes', label: 'Deletes', color: 'var(--series-3)' },
];

export function SeverityBadge({ s }: { s: Severity }) {
  return (
    <Badge tone={severityTone(s)} icon>
      {s.charAt(0) + s.slice(1).toLowerCase()}
    </Badge>
  );
}

const DETECTORS: { signal: SecuritySignal['signal']; icon: typeof ShieldAlert; title: string; text: string }[] = [
  { signal: 'ENTROPY_SHIFT', icon: FileLock2, title: 'Encrypted overwrites', text: 'A file is replaced by near-random bytes (entropy jump), the signature of encryption.' },
  { signal: 'EXTENSION_CHURN', icon: FileWarning, title: 'Ransomware file names', text: 'Known ransom extensions (.locked, .crypt…) and ransom-note files appear.' },
  { signal: 'DELETE_BURST', icon: Trash2, title: 'Mass deletion', text: 'Far more deletes from one principal than its normal rate, inside a short window.' },
  { signal: 'OVERWRITE_BURST', icon: Repeat, title: 'Overwrite burst', text: 'Many existing objects rewritten in seconds by the same principal.' },
  { signal: 'RATE_ANOMALY', icon: Activity, title: 'Request-rate spike', text: 'Request rate far above this principal’s 7-day baseline.' },
];

const SEV_SERIES = [
  { key: 'CRITICAL', label: 'Critical', color: 'var(--bad)' },
  { key: 'HIGH', label: 'High', color: 'var(--serious)' },
  { key: 'MEDIUM', label: 'Medium', color: 'var(--warn)' },
  { key: 'LOW', label: 'Low', color: 'var(--fg-3)' },
];

/** Big status ring: green shield when calm, red when something is open. */
function PostureRing({ ok }: { ok: boolean }) {
  return (
    <div className="relative grid size-[112px] shrink-0 place-items-center">
      <span className={cx('absolute inset-0 rounded-full opacity-20 blur-xl', ok ? 'bg-good' : 'bg-bad')} />
      <span className={cx('absolute inset-0 rounded-full', ok ? 'bg-good-soft' : 'bg-bad-soft')} />
      <span className={cx('absolute inset-[10px] rounded-full border-2 border-dashed opacity-40 [animation:spin-slow_40s_linear_infinite]', ok ? 'border-good' : 'border-bad')} />
      <span className={cx('relative grid size-14 place-items-center rounded-2xl text-white shadow-lg', ok ? 'bg-good' : 'bg-bad')}>
        {ok ? <ShieldCheck className="size-7" /> : <ShieldAlert className="size-7" />}
      </span>
    </div>
  );
}

function Posture({ s, events }: { s: SecuritySummary; events: SecurityEvent[] }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<string | null>(null);
  const unlock = useMutation({
    mutationFn: (bucket: string) => http.patch(`/api/buckets/${encodeURIComponent(bucket)}`, { protectedMode: false }),
    onSuccess: (_r, bucket) => {
      setConfirm(null);
      void qc.invalidateQueries({ queryKey: ['security'] });
      toast.success(`${bucket} unlocked`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Unlock failed'),
  });
  const ok = s.open === 0;
  const month = Date.now() - 30 * 86_400_000;
  const recent = events.filter((e) => Date.parse(e.createdAt) >= month && e.status !== 'FALSE_POSITIVE');
  const recovered = recent.reduce((a, e) => a + (e.recovery?.restored ?? 0), 0);
  const last = [...events].filter((e) => e.status !== 'FALSE_POSITIVE').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const headline = ok ? 'Protected' : `${plural(s.open, 'open alert', 'open alerts')}`;
  const sentence = ok
    ? last
      ? `No active threats. The last incident (${KIND[last.kind].toLowerCase()} in ${last.bucket ?? 'a bucket'}) was ${last.contained ? 'contained' : 'detected'} ${relativeTime(last.createdAt)}${last.recovery ? ` and ${plural(last.recovery.restored, 'file', 'files')} restored` : ''}.`
      : 'No incidents yet. Every write and delete is scored in real time.'
    : `Review ${s.open === 1 ? 'it' : 'them'} below: pre-attack versions are already protected${s.lockedBuckets.length ? ` and ${plural(s.lockedBuckets.length, 'bucket is', 'buckets are')} locked` : ''}.`;
  const stats = [
    { label: 'Open alerts', value: formatNumber(s.open), tone: s.open ? 'text-bad-text' : '' },
    { label: 'Protected versions', value: formatNumber(s.protectedVersions), tone: '' },
    { label: 'Incidents · 30 days', value: formatNumber(recent.length), tone: '' },
    { label: 'Files restored · 30 days', value: formatNumber(recovered), tone: '' },
  ];
  return (
    <>
      <section className={cx('relative overflow-hidden rounded-2xl p-6 shadow-card md:p-7', ok ? 'hero-wash' : 'bg-[radial-gradient(80%_120%_at_0%_0%,var(--bad-soft),transparent_60%)] bg-surface')}>
        <div aria-hidden className="dot-grid absolute inset-0 opacity-40 [mask-image:linear-gradient(to_left,black,transparent_55%)]" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-5">
            <PostureRing ok={ok} />
            <div className="min-w-0">
              <p className={cx('text-[13px] font-medium', ok ? 'text-good-text' : 'text-bad-text')}>Ransomware defence · {ok ? 'all clear' : 'action needed'}</p>
              <h2 className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.03em]">{headline}</h2>
              <p className="mt-1.5 max-w-xl text-sm text-fg-2">{sentence}</p>
            </div>
          </div>
          <dl className="grid shrink-0 grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-4 lg:grid-cols-2">
            {stats.map((x) => (
              <div key={x.label}>
                <dt className="text-xs text-fg-2">{x.label}</dt>
                <dd className={cx('mt-0.5 text-xl font-semibold tabular-nums', x.tone)}>{x.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {s.lockedBuckets.length > 0 && (
        <div className="mt-4 rounded-xl bg-bad-soft p-4 text-[13px] text-bad-text">
          <p className="flex items-center gap-2 font-medium"><Lock className="size-4" /> {plural(s.lockedBuckets.length, 'bucket is', 'buckets are')} locked</p>
          <p className="mt-0.5 opacity-90">Locked buckets refuse deletes and overwrites. Unlock once the incident is resolved and the attacker’s credentials are revoked.</p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {s.lockedBuckets.map((b) => (
              <li key={b} className="flex items-center gap-1 rounded-lg bg-surface py-1 pr-1 pl-2.5 text-fg shadow-card">
                <Link to={`/buckets/${encodeURIComponent(b)}`} className="font-mono text-xs hover:underline">{b}</Link>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(b)}><LockOpen /> Unlock</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="primary"
        title={`Unlock ${confirm}?`}
        description="Deletes and overwrites will be accepted again. Only unlock once the incident is resolved and the attacker's credentials are revoked."
        confirmLabel="Unlock bucket"
        onConfirm={() => confirm && unlock.mutate(confirm)}
        busy={unlock.isPending}
      />
    </>
  );
}

function Detectors({ events }: { events: SecurityEvent[] }) {
  const month = Date.now() - 30 * 86_400_000;
  const hits = new Map<string, number>();
  for (const e of events) if (Date.parse(e.createdAt) >= month) for (const sg of e.signals) hits.set(sg.signal, (hits.get(sg.signal) ?? 0) + 1);
  return (
    <Card>
      <CardHeader title="Detectors" description="Scored on every write and delete, per principal and bucket" />
      <ul className="divide-y divide-line border-t border-line">
        {DETECTORS.map((d) => {
          const n = hits.get(d.signal) ?? 0;
          return (
            <li key={d.signal} className="flex items-start gap-3 px-5 py-3">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-text"><d.icon className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-[13px] font-medium">
                  {d.title}
                  <span className="inline-flex items-center gap-1 text-[11px] font-normal text-good-text"><span className="size-1.5 rounded-full bg-good" /> Armed</span>
                </p>
                <p className="text-xs text-fg-2">{d.text}</p>
              </div>
              <span className="shrink-0 text-right">
                <span className={cx('block text-sm font-semibold tabular-nums', n === 0 && 'text-fg-3')}>{n}</span>
                <span className="block text-[11px] text-fg-3">30 d</span>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function AlertsChart({ s }: { s: SecuritySummary }) {
  const { hidden, toggle } = useHidden();
  const data = useMemo(() => {
    const days: Record<string, number | string>[] = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(start.getTime() - i * 86_400_000);
      days.push({ t: d.toISOString(), CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 });
    }
    for (const r of s.daily) {
      const day = new Date(r.day);
      day.setHours(0, 0, 0, 0);
      const row = days.find((x) => new Date(x.t as string).getTime() === day.getTime());
      if (row) row[r.severity] = ((row[r.severity] as number) ?? 0) + r.n;
    }
    return days;
  }, [s.daily]);
  const total = s.daily.reduce((a, r) => a + r.n, 0);
  return (
    <ChartCard
      title="Alerts, last 30 days"
      description={total ? `${plural(total, 'alert', 'alerts')} raised, by severity` : 'No alerts raised in the last 30 days'}
      legend={<Legend series={SEV_SERIES} hidden={hidden} onToggle={toggle} mark="rect" />}
      table={{ columns: ['Day', ...SEV_SERIES.map((x) => x.label)], rows: data.filter((d) => SEV_SERIES.some((x) => d[x.key])).map((d) => [formatDateTime(d.t as string).split(',')[0]!, ...SEV_SERIES.map((x) => d[x.key] as number)]) }}
    >
      <TimeSeries kind="bar" stacked data={data as never} series={SEV_SERIES} hidden={hidden} format={formatNumber} labelFormat={(v) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(v))} height={232} />
    </ChartCard>
  );
}

function RecoveryModal({ event, open, onOpenChange }: { event: SecurityEvent; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ['security', 'plan', event.id], queryFn: () => http.get<RecoveryPlan>(`/api/security/events/${event.id}/recovery`), enabled: open });
  const apply = useMutation({
    mutationFn: () => http.post<{ restored: number; removed: number; failed: string[] }>(`/api/security/events/${event.id}/recover`),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['security'] });
      void qc.invalidateQueries({ queryKey: ['objects'] });
      onOpenChange(false);
      toast.success(`Recovered ${plural(r.restored, 'object', 'objects')}`, { description: `${r.removed} attacker-created ${r.removed === 1 ? 'object' : 'objects'} removed${r.failed.length ? `, ${r.failed.length} failed` : ''}.` });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Recovery failed'),
  });
  const p = plan.data;
  const actionLabel = { restore: 'Restore', remove: 'Remove', unchanged: 'Unchanged', unrecoverable: 'No clean copy' } as const;
  const actionTone = { restore: 'good', remove: 'warn', unchanged: 'neutral', unrecoverable: 'bad' } as const;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      width="max-w-[680px]"
      title="Recover pre-attack data"
      description={
        <>
          Every key the actor touched since <span className="font-medium text-fg">{formatDateTime(event.attackStart)}</span> goes back to its last clean version. Nothing is copied: the new
          current version points at the protected bytes, and the attack's versions are kept until the retention purge.
        </>
      }
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" loading={apply.isPending} disabled={!p || p.summary.restore + p.summary.remove === 0} onClick={() => apply.mutate()}>
            <RotateCcw /> Recover {p ? p.summary.restore + p.summary.remove : ''} objects
          </Button>
        </>
      }
    >
      {plan.isLoading ? (
        <Skeleton className="h-48" />
      ) : plan.error ? (
        <ErrorNote error={plan.error} />
      ) : p ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(['restore', 'remove', 'unchanged', 'unrecoverable'] as const).map((k) => (
              <div key={k} className="rounded-lg p-3 shadow-[inset_0_0_0_1px_var(--border)]">
                <p className="text-xs text-fg-2">{actionLabel[k]}</p>
                <p className="text-lg font-semibold tabular-nums">{p.summary[k]}</p>
              </div>
            ))}
          </div>
          <div className="relative max-h-72 overflow-auto rounded-lg shadow-[inset_0_0_0_1px_var(--border)]">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-surface">
                <tr>
                  <Th>Key</Th>
                  <Th>Action</Th>
                  <Th align="right">Version</Th>
                  <Th align="right">Entropy</Th>
                </tr>
              </thead>
              <tbody>
                {p.items.map((i) => (
                  <tr key={i.key} className="border-t border-line">
                    <Td className="max-w-[260px] truncate font-mono text-xs">{i.key}</Td>
                    <Td>
                      <Badge tone={actionTone[i.action]}>{actionLabel[i.action]}</Badge>
                    </Td>
                    <Td align="right" className="text-fg-2 tabular-nums">
                      {i.action === 'restore' ? `v${i.currentVersionNo ?? '–'} → v${i.cleanVersionNo}` : i.currentVersionNo ? `v${i.currentVersionNo}` : '—'}
                    </Td>
                    <Td align="right" className="text-fg-2 tabular-nums">
                      {i.currentEntropy !== null ? i.currentEntropy.toFixed(1) : '—'}
                      {i.action === 'restore' && i.cleanEntropy !== null && <span className="text-fg-3"> → {i.cleanEntropy.toFixed(1)}</span>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-fg-3">Entropy is in bits per byte: text and documents sit around 4–6, encrypted data near 8.</p>
        </>
      ) : null}
    </Modal>
  );
}

function EventSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['security', 'event', id], queryFn: () => http.get<SecurityEventDetail>(`/api/security/events/${id}`), enabled: !!id, refetchInterval: 10_000 });
  const [recover, setRecover] = useState(false);
  const [contain, setContain] = useState(false);
  const [revokeSessions, setRevokeSessions] = useState(false);
  const ev = q.data?.event;
  const update = useMutation({
    mutationFn: (status: SecurityEvent['status']) => http.patch(`/api/security/events/${id}`, { status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['security'] }),
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Update failed'),
  });
  const containM = useMutation({
    mutationFn: () => http.post<{ bucketLocked?: boolean; apiKeysRevoked?: number; sessionsRevoked?: number }>(`/api/security/events/${id}/contain`, { lockBucket: true, revokeApiKeys: true, revokeSessions }),
    onSuccess: (r) => {
      setContain(false);
      void qc.invalidateQueries({ queryKey: ['security'] });
      toast.success('Contained', { description: `Bucket locked · ${r.apiKeysRevoked ?? 0} API keys revoked${r.sessionsRevoked ? ` · ${r.sessionsRevoked} sessions ended` : ''}` });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Containment failed'),
  });
  const timeline = (q.data?.timeline ?? []).map((t) => ({ t: t.t, uploads: t.uploads - t.suspicious, suspicious: t.suspicious, deletes: t.deletes }));
  const active = ev && (ev.status === 'OPEN' || ev.status === 'ACKNOWLEDGED');

  return (
    <Sheet
      open={!!id}
      onOpenChange={(o) => !o && onClose()}
      title={ev ? KIND[ev.kind] : 'Alert'}
      description={ev ? <span className="font-mono">{ev.bucket}</span> : undefined}
      actions={ev && <SeverityBadge s={ev.severity} />}
    >
      <div className="space-y-4 p-5">
        {q.isLoading ? (
          <Skeleton className="h-60" />
        ) : q.error ? (
          <ErrorNote error={q.error} />
        ) : ev ? (
          <>
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              {[
                ['Status', <Badge key="s" tone={STATUS[ev.status].tone}>{STATUS[ev.status].label}</Badge>],
                ['Actor', <span key="a" className="truncate">{ev.actor ?? 'anonymous'}{ev.actorType === 'API_KEY' && <span className="text-fg-3"> · API key</span>}</span>],
                ['Attack started', formatDateTime(ev.attackStart)],
                ['Last activity', <RelativeTime key="l" iso={ev.lastSeenAt} />],
                ['Versions protected', formatNumber(ev.protectedVersions)],
                ['Containment', ev.contained ? <span key="b" className="inline-flex items-center gap-1 text-warn-text"><Lock className="size-3.5" /> Bucket locked</span> : 'None yet'],
              ].map(([l, v]) => (
                <div key={l as string} className="rounded-lg p-3 shadow-[inset_0_0_0_1px_var(--border)]">
                  <dt className="text-xs text-fg-2">{l}</dt>
                  <dd className="mt-1 min-w-0 font-medium">{v}</dd>
                </div>
              ))}
            </dl>

            <Card>
              <CardHeader title="Why this was flagged" />
              <ul className="divide-y divide-line px-5 pb-2">
                {ev.signals.map((s) => (
                  <li key={s.signal} className="flex items-start gap-3 py-2.5 text-[13px]">
                    <FileWarning className="mt-0.5 size-4 shrink-0 text-fg-3" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{SIGNAL[s.signal] ?? s.signal}</p>
                      <p className="text-fg-2">{s.detail}</p>
                    </div>
                    <SeverityBadge s={s.severity} />
                  </li>
                ))}
              </ul>
            </Card>

            {timeline.length > 0 && (
              <ChartCard title="Actor activity" description="Writes per minute in this bucket around the attack" legend={<Legend series={ACTIVITY_SERIES} mark="rect" />} table={{ columns: ['Minute', 'Writes', 'Encrypted', 'Deletes'], rows: timeline.map((t) => [formatTime(t.t), t.uploads, t.suspicious, t.deletes]) }}>
                <TimeSeries
                  kind="bar"
                  stacked
                  data={timeline}
                  series={ACTIVITY_SERIES}
                  format={(v) => formatNumber(v)}
                  labelFormat={(t) => formatTime(t)}
                  height={180}
                />
              </ChartCard>
            )}

            {(q.data?.actions.length ?? 0) > 0 && (
              <Card>
                <CardHeader title="Recent actions" description="Newest first. Entropy jumping to ~8 bits per byte means the content was encrypted." />
                <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                  {q.data!.actions.map((a, i) => (
                    <li key={i} className="flex items-center gap-3 px-5 py-2 text-[13px]">
                      <Badge tone={a.action === 'object.delete' ? 'warn' : a.entropy !== null && a.entropy >= 7.5 && (a.prev ?? 8) < 6 ? 'bad' : 'neutral'}>{a.action === 'object.delete' ? 'Delete' : 'Write'}</Badge>
                      <Mono className="min-w-0 flex-1 truncate text-fg-2">{a.key}</Mono>
                      {a.entropy !== null && (
                        <span className="shrink-0 text-xs text-fg-3 tabular-nums">
                          {a.prev !== null && `${a.prev.toFixed(1)} → `}
                          {a.entropy.toFixed(1)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {ev.recovery && (
              <div className="rounded-lg bg-good-soft p-3.5 text-[13px] text-good-text">
                <p className="font-medium">Recovered {formatDateTime(ev.recovery.at)} by {ev.recovery.by}</p>
                <p className="mt-0.5 opacity-90">
                  {ev.recovery.restored} restored · {ev.recovery.removed} removed · {ev.recovery.unchanged} unchanged{ev.recovery.failed.length ? ` · ${ev.recovery.failed.length} failed` : ''}
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              {ev.bucket && active && (
                <Button variant="primary" onClick={() => setRecover(true)}>
                  <RotateCcw /> Recover data
                </Button>
              )}
              {active && !ev.contained && (
                <Button onClick={() => setContain(true)}>
                  <Ban /> Contain
                </Button>
              )}
              {ev.status === 'OPEN' && (
                <Button loading={update.isPending && update.variables === 'ACKNOWLEDGED'} onClick={() => update.mutate('ACKNOWLEDGED')}>
                  <CheckCheck /> Acknowledge
                </Button>
              )}
              {active && (
                <Button variant="ghost" loading={update.isPending && update.variables === 'FALSE_POSITIVE'} onClick={() => update.mutate('FALSE_POSITIVE')}>
                  <ShieldX /> False positive
                </Button>
              )}
              {active && (
                <Button variant="ghost" loading={update.isPending && update.variables === 'RESOLVED'} onClick={() => update.mutate('RESOLVED')}>
                  <ShieldCheck /> Resolve
                </Button>
              )}
            </div>

            <RecoveryModal event={ev} open={recover} onOpenChange={setRecover} />
            <ConfirmDialog
              open={contain}
              onOpenChange={setContain}
              title="Contain this actor?"
              description={
                <>
                  Locks <span className="font-mono text-fg">{ev.bucket}</span> (deletes and overwrites are refused) and revokes every API key of <span className="font-medium text-fg">{ev.actor}</span>.
                </>
              }
              confirmLabel="Contain"
              onConfirm={() => containM.mutate()}
              busy={containM.isPending}
            >
              <SwitchField checked={revokeSessions} onChange={setRevokeSessions} label="Also sign the actor out everywhere" description="Ends their browser sessions too." />
            </ConfirmDialog>
          </>
        ) : null}
      </div>
    </Sheet>
  );
}

export function SecurityPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'ACTIVE' | 'ALL' | 'RESOLVED' | null>(null);
  const summary = useQuery({ queryKey: ['security', 'summary'], queryFn: () => http.get<SecuritySummary>('/api/security/summary'), refetchInterval: 15_000 });
  const all = useQuery({ queryKey: ['security', 'events', 'ALL'], queryFn: () => http.get<{ items: SecurityEvent[] }>('/api/security/events'), refetchInterval: 15_000 });
  // with nothing open, lead with the incident history rather than an empty list
  const view = filter ?? (summary.data && summary.data.open === 0 ? 'ALL' : 'ACTIVE');
  const events = useQuery({
    queryKey: ['security', 'events', view],
    queryFn: () => http.get<{ items: SecurityEvent[] }>(`/api/security/events${view === 'ACTIVE' ? '?status=ACTIVE' : view === 'RESOLVED' ? '?status=RESOLVED' : ''}`),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
  });
  const items = events.data?.items ?? [];
  const openId = params.get('event');

  return (
    <>
      <PageHeader
        title="Security"
        description="Ransomware and anomaly detection over every write and delete. On a high-severity alert, pre-attack versions are frozen automatically and opted-in buckets are locked."
      />
      {summary.data && all.data ? <Posture s={summary.data} events={all.data.items} /> : <Skeleton className="h-44 rounded-2xl" />}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {summary.data ? <AlertsChart s={summary.data} /> : <Skeleton className="h-80 rounded-xl" />}
        {all.data ? <Detectors events={all.data.items} /> : <Skeleton className="h-80 rounded-xl" />}
      </div>

      <Card className="mt-4">
        <CardHeader
          title={view === 'ACTIVE' ? 'Active alerts' : view === 'RESOLVED' ? 'Resolved incidents' : 'Incident history'}
          description="Open one for its timeline, the files it touched and one-click recovery"
          action={<Segmented size="sm" label="Show" value={view} onChange={setFilter} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'RESOLVED', label: 'Resolved' }, { value: 'ALL', label: 'All' }]} />}
        />
        {events.isLoading ? (
          <Skeleton className="mx-5 mb-5 h-32" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck />}
            title={view === 'ACTIVE' ? 'No active alerts' : 'Nothing here yet'}
            description="Run the ransomware drill in the Simulation Lab to see detection, protection and recovery end to end."
            action={<Link to="/lab" className="text-[13px] font-medium underline-offset-2 hover:underline">Open the Simulation Lab</Link>}
          />
        ) : (
          <ul className={cx('divide-y divide-line border-t border-line transition-opacity duration-200', events.isPlaceholderData && 'opacity-60')}>
            {items.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => setParams({ event: e.id })} className="flex w-full items-start gap-3 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-surface-2/60">
                  <span
                    className={cx(
                      'mt-0.5 grid size-8 shrink-0 place-items-center rounded-full',
                      e.status === 'RESOLVED' ? 'bg-good-soft text-good-text' : e.status === 'FALSE_POSITIVE' ? 'bg-surface-2 text-fg-3' : severityTone(e.severity) === 'bad' ? 'bg-bad-soft text-bad-text' : 'bg-warn-soft text-warn-text',
                    )}
                  >
                    {e.status === 'RESOLVED' ? <ShieldCheck className="size-4" /> : e.status === 'FALSE_POSITIVE' ? <ShieldX className="size-4" /> : <ShieldAlert className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-[13px]">
                      <span className="font-medium">{KIND[e.kind]}</span>
                      <span className="font-mono text-xs text-fg-2">{e.bucket}</span>
                      <SeverityBadge s={e.severity} />
                      <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
                      {e.contained && (
                        <Badge tone="info">
                          <Lock className="size-3" /> Contained
                        </Badge>
                      )}
                      {e.recovery && (
                        <Badge tone="good">
                          <RotateCcw className="size-3" /> {plural(e.recovery.restored, 'file', 'files')} recovered
                        </Badge>
                      )}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-fg-2">
                      {e.actor ?? 'anonymous'} · {e.signals.map((s) => SIGNAL[s.signal] ?? s.signal).join(', ')} · {formatNumber(e.protectedVersions)} versions protected
                    </p>
                  </div>
                  <RelativeTime iso={e.createdAt} className="shrink-0 text-xs text-fg-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <EventSheet id={openId} onClose={() => setParams({})} />
    </>
  );
}
