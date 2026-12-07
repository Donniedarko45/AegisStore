/**
 * DEMO DATABASES ONLY. Run after scripts/seed-demo.mjs on a fresh install: spreads the seeded
 * data over the last 30 days and backfills the history a real cluster would have collected, so
 * every chart, timeline and list has something to show.
 *
 *   - users, nodes, buckets, objects and versions get realistic creation times (log files and
 *     daily backups land on the day in their name)
 *   - the seeded Simulation Lab runs (traffic, bit rot, ransomware drill) move back to past days
 *   - 30 days of downloads, logins and per-object access counts (diurnal, weekly pattern)
 *   - node metrics every 5 min (every minute for the last day), with two incidents:
 *     storage-node-2 went offline for 4 minutes (5 days ago) and was healed, storage-node-3 had a latency spike
 *   - the self-healing jobs, scrubber verifications and a false-positive security alert that
 *     those incidents would have produced
 *
 * The audit log is re-sequenced by time and its hash chain recomputed, so "Verify integrity"
 * still passes. This rewrites history by design, which is why it refuses to run without --demo.
 *
 *   DATABASE_URL=postgres://... pnpm --filter @aegis/db seed-history -- --demo
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { rowHash } from './audit';

if (!process.argv.includes('--demo')) {
  console.error('seed-history rewrites timestamps and the audit chain. It is for demo databases only: pass --demo.');
  process.exit(2);
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
pg.types.setTypeParser(20, (v) => Number(v));
const pool = new pg.Pool({ connectionString: url, max: 1 });
// one transaction for everything: if any step fails nothing changes. It also holds the audit-chain
// lock, so the API and worker wait (rather than append to a chain that is being rebuilt).
const client = await pool.connect();
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await client.query(text, params)).rows as T[];
await q('BEGIN');
await q('SELECT pg_advisory_xact_lock(7243001)');
if ((await q(`SELECT 1 FROM settings WHERE key = 'demo.history_seeded'`)).length) {
  console.log('history was already seeded on this database');
  await q('ROLLBACK');
  process.exit(0);
}

const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const NOW = Date.now();
let s = 7;
const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const between = (a: number, b: number) => a + rand() * (b - a);
const pick = <T>(a: T[]): T => a[Math.floor(rand() * a.length)]!;
const at = (ms: number) => new Date(Math.round(ms));
/** 0..1 activity level for a moment: office hours (IST, UTC+5:30) and quieter weekends */
const diurnal = (ms: number) => {
  const d = new Date(ms + 5.5 * HOUR);
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  const day = Math.exp(-((h - 13) ** 2) / 18);
  const weekend = [0, 6].includes(d.getUTCDay()) ? 0.45 : 1;
  return (0.12 + 0.88 * day) * weekend;
};

// ------------------------------------------------------------------ load what the live seed made
const users = await q<{ id: string; email: string; name: string | null }>(`SELECT id, email, name FROM users`);
const nodes = await q<{ id: string; name: string; used_bytes: number; blob_count: number | null }>(`SELECT id, name, used_bytes, 0 AS blob_count FROM storage_nodes ORDER BY name`);
const buckets = await q<{ id: string; name: string; owner_id: string; created_at: Date }>(`SELECT id, name, owner_id, created_at FROM buckets`);
const runs = await q<{ id: string; kind: string; started_at: Date; finished_at: Date | null; scope: { buckets?: string[]; keys?: string[] } }>(`SELECT id, kind, started_at, finished_at, scope FROM simulation_runs ORDER BY started_at`);
if (!buckets.some((b) => b.name === 'finance-reports')) throw new Error('run scripts/seed-demo.mjs first');
const seedStart = (await q<{ min: Date }>(`SELECT min(created_at) AS min FROM audit_logs`))[0]!.min;
const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
const userById = Object.fromEntries(users.map((u) => [u.id, u]));

const USER_AGE: Record<string, number> = { 'admin@aegis.local': 30, 'rahul@aegis.local': 29.6, 'priya@aegis.local': 29, 'neha@aegis.local': 28.2, 'ananya@aegis.local': 27.5, 'vikram@aegis.local': 27 };
const BUCKET_AGE: Record<string, number> = {
  'backups': 29.4, 'logs-archive': 29.3, 'research-data': 28.6, 'ml-datasets': 27.9, 'marketing-assets': 27.2, 'product-images': 26.8,
  'finance-reports': 26.5, 'legal-contracts': 25.9, 'mobile-builds': 24.1, 'customer-uploads': 21.7,
};
// the Lab runs move back to these moments (days ago, hour of day IST)
const RUN_AT = { TRAFFIC: [11, 15.2], CORRUPT: [4, 10.4], RANSOMWARE: [6, 16.75], CHAOS: [9, 14] } as Record<string, [number, number]> & { RANSOMWARE: [number, number] };
const istAt = (daysAgo: number, hour: number) => {
  const d = new Date(NOW - daysAgo * DAY);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + (hour - 5.5) * HOUR;
};

// ------------------------------------------------------------------ 1. people, nodes, buckets
const userCreated: Record<string, number> = {};
for (const u of users) {
  const ms = u.email.startsWith('simulated-attacker') ? istAt(RUN_AT.RANSOMWARE[0], RUN_AT.RANSOMWARE[1]) - 2 * MIN : NOW - (USER_AGE[u.email] ?? 20) * DAY;
  userCreated[u.id] = ms;
  await q(`UPDATE users SET created_at = $2 WHERE id = $1`, [u.id, at(ms)]);
}
const nodeBorn = NOW - 30 * DAY + 2 * HOUR;
await q(`UPDATE storage_nodes SET created_at = $1`, [at(nodeBorn)]);

// run windows in real (seed) time, and where each run goes
const runShift = new Map<string, number>(); // run id -> offset ms
const windows = runs.map((r, i) => {
  const from = r.started_at.getTime() - 2000;
  // the last window ends shortly after the run (the seed contains and recovers the drill right after it)
  const to = i + 1 < runs.length ? runs[i + 1]!.started_at.getTime() - 2000 : (r.finished_at ?? r.started_at).getTime() + 2 * MIN;
  const [d, h] = RUN_AT[r.kind] ?? [8, 12];
  const offset = istAt(d, h) - r.started_at.getTime();
  runShift.set(r.id, offset);
  return { run: r, from, to, offset, buckets: (r.scope.buckets ?? []).filter((b) => b.startsWith('sim-')), keys: r.scope.keys ?? [], scopeBuckets: r.scope.buckets ?? [] };
});
// A run aimed at specific keys (bit rot) owns everything that later happens to those keys, e.g. the scrubber's
// repair, even when it lands after the next run started; otherwise the heal would move with the wrong run.
const keyShift = (bucket: string | undefined, key: unknown, ms: number) => {
  if (!bucket || typeof key !== 'string') return null;
  const w = [...windows].reverse().find((x) => ms >= x.from && x.keys.includes(key) && x.scopeBuckets.includes(bucket));
  return w?.offset ?? null;
};
const labStart = windows[0]?.from ?? Infinity;
const shiftFor = (ms: number, bucket?: string) => {
  if (bucket) { const w = windows.find((x) => x.buckets.includes(bucket)); if (w) return w.offset; }
  const w = windows.find((x) => ms >= x.from && ms < x.to);
  return w?.offset ?? null;
};

const bucketCreated: Record<string, number> = {};
for (const b of buckets) {
  const off = b.name.startsWith('sim-') ? shiftFor(b.created_at.getTime(), b.name) : null;
  const ms = off !== null ? b.created_at.getTime() + off : NOW - (BUCKET_AGE[b.name] ?? 20) * DAY;
  bucketCreated[b.name] = ms;
  await q(`UPDATE buckets SET created_at = $2 WHERE id = $1`, [b.id, at(ms)]);
}
console.log(`people, nodes and ${buckets.length} buckets dated`);

// ------------------------------------------------------------------ 2. objects and versions
const versions = await q<{
  id: string; object_id: string; bucket: string; key: string; version_no: number; state: string; is_delete_marker: boolean;
  created_at: Date; deleted_at: Date | null; size: number; created_by: string | null;
}>(`SELECT v.id, v.object_id, b.name AS bucket, o.key, v.version_no, v.state, v.is_delete_marker, v.created_at, v.deleted_at, v.size, v.created_by
      FROM object_versions v JOIN objects o ON o.id = v.object_id JOIN buckets b ON b.id = o.bucket_id ORDER BY o.id, v.version_no`);
const versionAt = new Map<string, number>(); // version id -> created ms
const objectFirst = new Map<string, number>(), objectLast = new Map<string, number>();
const byObject = new Map<string, typeof versions>();
for (const v of versions) byObject.set(v.object_id, [...(byObject.get(v.object_id) ?? []), v]);
const recent = (d: Date | null) => !!d && d.getTime() >= seedStart.getTime();
for (const [oid, vs] of byObject) {
  const bucket = vs[0]!.bucket, key = vs[0]!.key;
  let t: number;
  const off = bucket.startsWith('sim-') ? shiftFor(vs[0]!.created_at.getTime(), bucket) : null;
  if (off !== null) {
    for (const v of vs) {
      const ms = v.created_at.getTime() + off;
      versionAt.set(v.id, ms);
      await q(`UPDATE object_versions SET created_at = $2, deleted_at = CASE WHEN deleted_at IS NULL THEN NULL ELSE deleted_at + $3 * interval '1 millisecond' END WHERE id = $1`, [v.id, at(ms), off]);
    }
    objectFirst.set(oid, vs[0]!.created_at.getTime() + off);
    objectLast.set(oid, vs.at(-1)!.created_at.getTime() + off);
    continue;
  }
  const lo = bucketCreated[bucket]! + HOUR, hi = NOW - 2 * DAY;
  const dated = key.match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
  const hour = Number(key.match(/-(\d{2})00\.log$/)?.[1] ?? between(8, 19));
  if (dated) t = Date.UTC(+dated[1]!, +dated[2]! - 1, +dated[3]!) + (hour - 5.5) * HOUR + between(5, 50) * MIN;
  else t = lo + (hi - lo) * rand() ** 1.6; // most content arrives early in a bucket's life
  t = Math.min(Math.max(t, lo), NOW - 3 * HOUR);
  objectFirst.set(oid, t);
  for (const v of vs) {
    if (v.version_no > 1) t = Math.min(t + between(8 * HOUR, 4 * DAY), NOW - HOUR * between(3, 20));
    // a delete done by the seed stays "recently deleted" (it is restorable for RETENTION_HOURS)
    if (recent(v.deleted_at) || (v.is_delete_marker && recent(v.created_at))) {
      const del = NOW - between(2, 18) * HOUR;
      if (v.is_delete_marker) t = del;
      versionAt.set(v.id, t);
      await q(`UPDATE object_versions SET created_at = $2, deleted_at = CASE WHEN deleted_at IS NULL THEN NULL ELSE $3::timestamptz END,
                purge_after = CASE WHEN purge_after IS NULL THEN NULL ELSE $3::timestamptz + interval '24 hours' END WHERE id = $1`, [v.id, at(t), at(del)]);
      continue;
    }
    versionAt.set(v.id, t);
    await q(`UPDATE object_versions SET created_at = $2 WHERE id = $1`, [v.id, at(t)]);
  }
  objectLast.set(oid, t);
}
for (const [oid, first] of objectFirst) await q(`UPDATE objects SET created_at = $2, updated_at = $3 WHERE id = $1`, [oid, at(first), at(objectLast.get(oid) ?? first)]);
console.log(`${byObject.size} objects and ${versions.length} versions dated`);

// ------------------------------------------------------------------ 3. move the seed's own audit rows
// The live seed uploads ~200 files in under a minute, which the anomaly detector rightly flags as a
// rate anomaly. In the 30-day story those uploads are spread out, so that alert never happened.
const bulk = await q<{ id: string }>(
  `SELECT e.id FROM security_events e LEFT JOIN buckets b ON b.id = e.bucket_id
    WHERE e.attack_start < $1 AND coalesce(b.name, '') NOT LIKE 'sim-%'`, [at(labStart === Infinity ? NOW : labStart)]);
if (bulk.length) {
  const ids = bulk.map((e) => e.id);
  await q(`DELETE FROM audit_logs WHERE action LIKE 'security.%' AND (metadata->>'eventId' = ANY($1::text[]) OR resource_id = ANY($1::text[]))`, [ids]);
  await q(`DELETE FROM security_events WHERE id = ANY($1::uuid[])`, [ids]);
  console.log(`${ids.length} alert(s) raised by the seed's own upload burst removed`);
}
const rows = await q<{ id: string; action: string; created_at: Date; metadata: Record<string, unknown>; actor_id: string | null; actor_label: string | null; resource_id: string | null }>(
  `SELECT id, action, created_at, metadata, actor_id, actor_label, resource_id FROM audit_logs ORDER BY seq`);
const versionByKey = new Map<string, number>();
for (const v of versions) versionByKey.set(`${v.bucket}\u0000${v.key}\u0000${v.version_no}`, versionAt.get(v.id) ?? v.created_at.getTime());
const lastVersionAt = (bucket: string, key: string) => {
  let best = 0;
  for (const v of versions) if (v.bucket === bucket && v.key === key) best = Math.max(best, versionAt.get(v.id) ?? 0);
  return best;
};
const moved: [string, Date][] = [];
for (const r of rows) {
  const m = r.metadata ?? {};
  const bucket = (m.bucket as string | undefined) ?? (m.name as string | undefined);
  const real = r.created_at.getTime();
  let ms: number | null = null;
  const off = keyShift(bucket, m.key, real) ?? (real >= labStart || (bucket?.startsWith('sim-') ?? false) ? shiftFor(real, bucket?.startsWith('sim-') ? bucket : undefined) : null);
  if (off !== null) ms = real + off;
  else if (r.action === 'object.upload') ms = versionByKey.get(`${bucket}\u0000${m.key}\u0000${m.versionNo}`) ?? null;
  else if (r.action === 'object.delete') ms = NOW - between(2, 18) * HOUR;
  else if (r.action === 'auth.register') ms = userCreated[r.actor_id ?? r.resource_id ?? ''] ?? null;
  else if (r.action === 'auth.login' && r.actor_id && userCreated[r.actor_id] && !String(r.actor_label).startsWith('admin@')) ms = userCreated[r.actor_id]! + between(5, 50) * MIN;
  else if (r.action === 'user.update') ms = (r.resource_id && userCreated[r.resource_id] ? userCreated[r.resource_id]! + 12 * MIN : null);
  else if (r.action === 'bucket.create') ms = bucket ? bucketCreated[bucket] ?? null : null;
  else if (r.action.startsWith('bucket.') || r.action.startsWith('grant.')) ms = bucket ? (bucketCreated[bucket] ?? NOW - 20 * DAY) + between(2, 40) * MIN : null;
  else if (r.action === 'node.registered') ms = nodeBorn - between(1, 5) * MIN;
  else if (r.action.startsWith('apikey.')) ms = NOW - between(8, 20) * DAY;
  else if (r.action.startsWith('share.')) ms = NOW - between(4, 30) * HOUR;
  else if (r.action === 'object.download') ms = between(Math.max(lastVersionAt(bucket ?? '', String(m.key)) + HOUR, NOW - 8 * DAY), NOW - 30 * MIN);
  if (ms === null) ms = NOW - between(10, 60) * MIN; // worker bookkeeping right before "now"
  ms = Math.min(ms, NOW - 5 * MIN);
  moved.push([r.id, at(ms)]);
}
for (let i = 0; i < moved.length; i += 500) {
  const chunk = moved.slice(i, i + 500);
  await q(`UPDATE audit_logs a SET created_at = v.t FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::timestamptz[]) AS t) v WHERE a.id = v.id`,
    [chunk.map((c) => c[0]), chunk.map((c) => c[1])]);
}
// the Lab's own tables move with their audit rows; jobs on a run's keys follow that run (see keyShift)
const keyedJobs: { id: string; offset: number }[] = [];
for (const w of windows) {
  if (!w.keys.length) continue;
  const ids = await q<{ id: string }>(`SELECT id FROM jobs WHERE payload->>'bucket' = ANY($1) AND payload->>'key' = ANY($2) AND created_at >= $3`, [w.scopeBuckets, w.keys, at(w.from)]);
  for (const { id } of ids) {
    const i = keyedJobs.findIndex((k) => k.id === id);
    if (i >= 0) keyedJobs[i] = { id, offset: w.offset };
    else keyedJobs.push({ id, offset: w.offset });
  }
}
const keyedIds = keyedJobs.map((k) => k.id);
for (const w of windows) {
  await q(`UPDATE simulation_runs SET started_at = started_at + $2 * interval '1 millisecond', finished_at = finished_at + $2 * interval '1 millisecond' WHERE id = $1`, [w.run.id, w.offset]);
  for (const b of w.buckets) {
    await q(`UPDATE security_events SET created_at = created_at + $2 * interval '1 millisecond', updated_at = updated_at + $2 * interval '1 millisecond',
               attack_start = attack_start + $2 * interval '1 millisecond', last_seen_at = last_seen_at + $2 * interval '1 millisecond',
               resolved_at = resolved_at + $2 * interval '1 millisecond' WHERE bucket_id = (SELECT id FROM buckets WHERE name = $1)`, [b, w.offset]);
    await q(`UPDATE security_events SET recovery = jsonb_set(recovery, '{at}', to_jsonb(to_char(((recovery->>'at')::timestamptz + $2 * interval '1 millisecond') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
              WHERE recovery ? 'at' AND bucket_id = (SELECT id FROM buckets WHERE name = $1)`, [b, w.offset]);
  }
  await q(`UPDATE jobs SET created_at = created_at + $3 * interval '1 millisecond', started_at = started_at + $3 * interval '1 millisecond',
             finished_at = finished_at + $3 * interval '1 millisecond', run_after = run_after + $3 * interval '1 millisecond'
            WHERE created_at >= $1 AND created_at < $2 AND NOT (id = ANY($4::uuid[]))`, [at(w.from), at(Math.min(w.to, NOW)), w.offset, keyedIds]);
}
for (const k of keyedJobs) {
  await q(`UPDATE jobs SET created_at = created_at + $2 * interval '1 millisecond', started_at = started_at + $2 * interval '1 millisecond',
             finished_at = finished_at + $2 * interval '1 millisecond', run_after = run_after + $2 * interval '1 millisecond' WHERE id = $1`, [k.id, k.offset]);
}
await q(`UPDATE api_keys SET created_at = now() - (random() * 12 + 8) * interval '1 day', last_used_at = now() - random() * interval '20 hours' WHERE revoked_at IS NULL`);
await q(`UPDATE share_links SET created_at = created_at - (random() * 20 + 4) * interval '1 hour'`);
console.log(`${moved.length} audit rows from the seed moved into place`);

// ------------------------------------------------------------------ 4. 30 days of traffic
interface Audit { actor_id: string | null; actor_type: string; actor_label: string | null; action: string; resource_type: string | null; resource_id: string | null; metadata: Record<string, unknown>; ip: string | null; created_at: Date }
const synth: Audit[] = [];
const live = await q<{ object_id: string; bucket: string; owner_id: string; key: string; size: number; created_at: Date; version_id: string }>(`
  SELECT o.id AS object_id, b.name AS bucket, b.owner_id, o.key, v.size, v.created_at, v.id AS version_id
    FROM objects o JOIN object_versions v ON v.id = o.current_version_id JOIN buckets b ON b.id = o.bucket_id
   WHERE b.deleted_at IS NULL AND v.state = 'ACTIVE' AND b.name NOT LIKE 'sim-%'`);
// popularity: a few objects get most of the reads (Zipf-like), images and reports more than logs
const weight = (o: (typeof live)[number]) => {
  let w = o.key.endsWith('.log') ? 0.15 : o.key.endsWith('.png') ? 2.2 : /report|deck|invoice|embeddings|catalog/.test(o.key) ? 1.6 : 1;
  if (/hero@2x|aurora-lamp\/hero|board-deck|embeddings\/v3|invoice-018/.test(o.key)) w *= 9;
  return w * (0.4 + rand());
};
const weighted = live.map((o) => ({ o, w: weight(o) }));
const ipFor = (id: string) => `10.20.${(id.charCodeAt(0) * 7) % 250}.${(id.charCodeAt(1) * 13) % 250}`;
const keys = await q<{ id: string; user_id: string; name: string }>(`SELECT id, user_id, name FROM api_keys WHERE revoked_at IS NULL`);
const access = new Map<string, { reads: number; bytes: number }>();
const lastAccess = new Map<string, number>();
let downloads = 0;
for (let h = NOW - 30 * DAY; h < NOW - 20 * MIN; h += HOUR) {
  const growth = 0.55 + 0.45 * ((h - (NOW - 30 * DAY)) / (30 * DAY));
  const n = Math.round(diurnal(h) * growth * between(14, 30));
  const pool2 = weighted.filter((x) => x.o.created_at.getTime() < h);
  if (!pool2.length) continue;
  const total = pool2.reduce((a, x) => a + x.w, 0);
  for (let i = 0; i < n; i++) {
    let r = rand() * total, o = pool2[0]!.o;
    for (const x of pool2) { r -= x.w; if (r <= 0) { o = x.o; break; } }
    const t = Math.min(h + rand() * HOUR, NOW - 20 * MIN);
    const viaKey = rand() < 0.3 && keys.length ? pick(keys) : null;
    const actor = viaKey ? userById[viaKey.user_id] : userById[o.owner_id] ?? pick(users);
    synth.push({
      actor_id: viaKey?.id ?? actor?.id ?? null, actor_type: viaKey ? 'API_KEY' : 'USER', actor_label: viaKey ? `${actor?.email} (${viaKey.name})` : actor?.email ?? null,
      action: 'object.download', resource_type: 'object', resource_id: o.object_id,
      metadata: { key: o.key, size: o.size, bucket: o.bucket, servedBy: pick(nodes).name, fallbacks: 0, versionId: o.version_id },
      ip: ipFor(actor?.id ?? 'xx'), created_at: at(t),
    });
    const hk = `${o.object_id}|${Math.floor(t / HOUR) * HOUR}`;
    const a = access.get(hk) ?? { reads: 0, bytes: 0 };
    a.reads++; a.bytes += o.size; access.set(hk, a);
    lastAccess.set(o.object_id, Math.max(lastAccess.get(o.object_id) ?? 0, t));
    downloads++;
  }
}
// sign-ins: most people on most weekdays, mid-morning
for (let d = 29; d >= 0; d--) for (const u of users.filter((x) => USER_AGE[x.email] && USER_AGE[x.email]! > d)) {
  const t = istAt(d, between(9, 11.5));
  if (t > NOW - 30 * MIN || diurnal(t) < 0.5 && rand() < 0.6 || rand() < 0.15) continue;
  synth.push({ actor_id: u.id, actor_type: 'USER', actor_label: u.email, action: 'auth.login', resource_type: 'user', resource_id: u.id, metadata: {}, ip: ipFor(u.id), created_at: at(t) });
}
console.log(`${downloads} downloads over 30 days`);

// ------------------------------------------------------------------ 5. incidents and their healing
const nodeBy = Object.fromEntries(nodes.map((n) => [n.name, n]));
const sys = (label: string, action: string, node: { id: string; name: string } | null, metadata: Record<string, unknown>, t: number): Audit =>
  ({ actor_id: null, actor_type: 'SYSTEM', actor_label: label, action, resource_type: node ? 'node' : 'replica', resource_id: node?.id ?? null, metadata: { ...(node && { name: node.name }), ...metadata }, ip: null, created_at: at(t) });
const jobsOut: Record<string, unknown>[] = [];
// storage-node-2 crashed for ~4 minutes, five days ago
const n2 = nodeBy['storage-node-2']!, n3 = nodeBy['storage-node-3']!, n1 = nodeBy['storage-node-1']!;
const crash = istAt(5, 14.2), back = crash + 4.4 * MIN;
synth.push(sys('health-sweeper', 'node.offline', n2, { offlineAfterMs: 15000, lastHeartbeatAt: at(crash - 15_000).toISOString() }, crash));
synth.push(sys('risk-scorer', 'node.high_risk', n2, { from: 'HEALTHY', to: 'HIGH_RISK', score: 0.74, top: 'heartbeat' }, crash + 40_000));
const onN2 = live.filter(() => rand() < 0.45).slice(0, 70);
let tt = crash + 75_000;
for (const o of onN2) {
  tt += between(0.6, 2.4) * 1000;
  const to = rand() < 0.5 ? n1.name : n3.name;
  synth.push(sys('healer', 'replica.repaired', null, { key: o.key, bucket: o.bucket, from: to === n1.name ? n3.name : n1.name, to, bytes: o.size, reason: 'storage-node-2 offline', inPlace: false, versionId: o.version_id }, tt));
  jobsOut.push({ type: 'REPAIR_REPLICA', payload: { bucket: o.bucket, key: o.key, versionId: o.version_id, targetNode: to }, result: { from: to === n1.name ? n3.name : n1.name, to }, reason: 'storage-node-2 offline', bytes: o.size, created: tt - 900, started: tt - 600, finished: tt });
}
synth.push({ actor_id: null, actor_type: 'SYSTEM', actor_label: n2.name, action: 'node.online', resource_type: 'node', resource_id: n2.id, metadata: { name: n2.name, from: 'OFFLINE', to: 'HEALTHY' }, ip: null, created_at: at(back) });
synth.push(sys('risk-scorer', 'node.risk_cleared', n2, { from: 'HIGH_RISK', to: 'HEALTHY', score: 0.18, top: 'heartbeat' }, back + 52 * MIN));
tt = back + 2 * MIN;
for (const o of onN2) {
  tt += between(0.3, 1.2) * 1000;
  synth.push(sys('healer', 'replica.trimmed', null, { key: o.key, bucket: o.bucket, node: rand() < 0.5 ? n1.name : n3.name, state: 'HEALTHY', reason: 'over-replicated', versionId: o.version_id }, tt));
  jobsOut.push({ type: 'TRIM_REPLICA', payload: { bucket: o.bucket, key: o.key, versionId: o.version_id }, result: {}, reason: 'over-replicated', bytes: 0, created: tt - 500, started: tt - 300, finished: tt });
}
// storage-node-3: a latency spike three days ago (WARNING, then cleared)
const spike = istAt(3, 11.3), spikeEnd = spike + 26 * MIN;
synth.push(sys('risk-scorer', 'node.warning', n3, { from: 'HEALTHY', to: 'WARNING', score: 0.52, top: 'latency' }, spike + 3 * MIN));
synth.push(sys('risk-scorer', 'node.risk_cleared', n3, { from: 'WARNING', to: 'HEALTHY', score: 0.21, top: 'latency' }, spikeEnd + 4 * MIN));
// scrubber: re-verifies every replica within 7 days
for (let d = 29; d >= 0; d--) for (let i = 0; i < 40; i++) {
  const t = NOW - d * DAY - between(0, 23) * HOUR;
  if (t > NOW - 30 * MIN) continue;
  const o = pick(live);
  jobsOut.push({ type: 'VERIFY_REPLICA', payload: { bucket: o.bucket, key: o.key, versionId: o.version_id, node: pick(nodes).name }, result: { state: 'HEALTHY' }, reason: 'scrub', bytes: o.size, created: t - 2000, started: t - 1200, finished: t });
}
// a false positive: log rotation deleted many old files at once, 13 days ago
const rot = istAt(13, 2.1), rahul = byEmail['rahul@aegis.local'], shipper = keys.find((k) => k.name === 'log-shipper');
const logs = buckets.find((b) => b.name === 'logs-archive')!;
for (let i = 0; i < 64; i++) {
  synth.push({ actor_id: shipper?.id ?? rahul?.id ?? null, actor_type: 'API_KEY', actor_label: `rahul@aegis.local (log-shipper)`, action: 'object.delete', resource_type: 'object', resource_id: randomUUID(),
    metadata: { bucket: 'logs-archive', key: `app/${new Date(rot - 45 * DAY).toISOString().slice(0, 10)}/api-${String(i % 24).padStart(2, '0')}00.log`, versioned: false }, ip: '10.20.4.11', created_at: at(rot + i * 1400) });
}
const fpId = randomUUID();
await q(`INSERT INTO security_events (id, kind, severity, status, bucket_id, actor_id, actor_label, actor_type, signals, counts, attack_start, last_seen_at, notes, resolved_by, resolved_at, created_at, updated_at)
         VALUES ($1, 'MASS_DELETE', 'HIGH', 'FALSE_POSITIVE', $2, $3, 'rahul@aegis.local (log-shipper)', 'API_KEY', $4, $5, $6, $7, $8, $9, $10, $11, $10)`,
  [fpId, logs.id, shipper?.id ?? null, JSON.stringify([{ signal: 'DELETE_BURST', value: 64, threshold: 50, severity: 'HIGH', detail: '64 deletes in 10 min (38% of the bucket)' }]),
   JSON.stringify({ deletes: 64, overwrites60s: 0, entropyShifts: 0, suspiciousKeys: 0, opsLastMinute: 43 }), at(rot), at(rot + 63 * 1400),
   'Scheduled log rotation (45-day policy) by the log-shipper key. Expected; no action needed.', rahul?.id ?? null, at(rot + 3.2 * HOUR), at(rot + 70_000)]);
synth.push(sys('anomaly-detector', 'security.alert', null, { eventId: fpId, bucket: 'logs-archive', actor: 'rahul@aegis.local (log-shipper)', severity: 'HIGH', kind: 'MASS_DELETE', signals: ['DELETE_BURST'], protectedVersions: 0, bucketLocked: false }, rot + 70_000));
synth.push({ actor_id: rahul?.id ?? null, actor_type: 'USER', actor_label: 'rahul@aegis.local', action: 'security.event_updated', resource_type: 'security_event', resource_id: fpId, metadata: { from: 'OPEN', to: 'FALSE_POSITIVE' }, ip: ipFor(rahul?.id ?? 'xx'), created_at: at(rot + 3.2 * HOUR) });

// ------------------------------------------------------------------ 6. node metrics every 5 minutes (1 minute for the last day)
const firstReal = (await q<{ first: Date | null }>(`SELECT min(ts) AS first FROM node_metrics`))[0]?.first ?? null;
const metricsEnd = Math.min(firstReal?.getTime() ?? NOW, NOW) - MIN;
const metricRows: unknown[][] = [];
nodes.forEach((n, ni) => {
  let uptime = 0, prev = nodeBorn;
  for (let t = nodeBorn; t < metricsEnd; t += t < NOW - DAY ? 5 * MIN : MIN) {
    if (n.id === n2.id && t >= crash - 15_000 && t < back) { uptime = 0; prev = t; continue; } // no heartbeats while down
    uptime += (t - prev) / 1000; prev = t;
    const d = diurnal(t), noise = () => between(-1, 1);
    const inSpike = n.id === n3.id && t >= spike && t < spikeEnd;
    const life = (t - nodeBorn) / (NOW - nodeBorn);
    const p95 = inSpike ? between(260, 420) : 9 + 26 * d + 4 * noise() + ni * 1.5;
    const probe = inSpike ? between(38, 70) : 2 + 1.4 * d + 0.5 * Math.abs(noise()) + (rand() < 0.004 ? between(6, 14) : 0);
    const risk = inSpike ? between(0.45, 0.56) : n.id === n2.id && t > back && t < back + 52 * MIN ? between(0.66, 0.74) : 0.02 + 0.05 * d + 0.02 * Math.abs(noise());
    metricRows.push([n.id, at(t), +(16 + 34 * d + 5 * noise() + ni * 3).toFixed(1), +(38 + 12 * d + 3 * noise()).toFixed(1), +(0.4 + 1.6 * life).toFixed(2),
      +(p95 * 0.35).toFixed(2), +p95.toFixed(2), inSpike ? +between(0.01, 0.04).toFixed(3) : rand() < 0.01 ? 0.002 : 0, Math.round(40 + 160 * life + ni * 9),
      +probe.toFixed(2), +risk.toFixed(3), Math.round(uptime)]);
  }
});
for (let i = 0; i < metricRows.length; i += 2000) {
  const chunk = metricRows.slice(i, i + 2000);
  const cols = ['node_id', 'ts', 'cpu_pct', 'mem_pct', 'disk_used_pct', 'latency_ms_p50', 'latency_ms_p95', 'error_rate', 'blob_count', 'probe_ms', 'risk_score', 'uptime_sec'];
  await q(`INSERT INTO node_metrics (${cols.join(', ')}) SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::real[], $4::real[], $5::real[], $6::real[], $7::real[], $8::real[], $9::int[], $10::real[], $11::real[], $12::real[])`,
    cols.map((_, c) => chunk.map((r) => r[c])));
}
console.log(`${metricRows.length} node metric samples`);

// ------------------------------------------------------------------ 7. access counts, jobs, synthetic audit rows
const acc = [...access].map(([k, v]) => { const [id, hour] = k.split('|'); return [id!, at(Number(hour)), v.reads, v.bytes] as const; });
for (let i = 0; i < acc.length; i += 2000) {
  const c = acc.slice(i, i + 2000);
  await q(`INSERT INTO object_access (object_id, hour, reads, bytes) SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::int[], $4::bigint[])
           ON CONFLICT (object_id, hour) DO UPDATE SET reads = object_access.reads + excluded.reads, bytes = object_access.bytes + excluded.bytes`,
    [c.map((x) => x[0]), c.map((x) => x[1]), c.map((x) => x[2]), c.map((x) => x[3])]);
}
for (const [id, t] of lastAccess) await q(`UPDATE objects SET last_accessed_at = greatest(coalesce(last_accessed_at, $2), $2) WHERE id = $1`, [id, at(t)]);
for (let i = 0; i < jobsOut.length; i += 1000) {
  const c = jobsOut.slice(i, i + 1000) as { type: string; payload: unknown; result: unknown; reason: string; bytes: number; created: number; started: number; finished: number }[];
  await q(`INSERT INTO jobs (type, status, priority, payload, result, reason, attempts, bytes, created_at, started_at, finished_at, run_after)
           SELECT t, 'DONE', 50, p::jsonb, r::jsonb, why, 1, b, c, s, f, c FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::bigint[], $6::timestamptz[], $7::timestamptz[], $8::timestamptz[]) AS x(t, p, r, why, b, c, s, f)`,
    [c.map((j) => j.type), c.map((j) => JSON.stringify(j.payload)), c.map((j) => JSON.stringify(j.result)), c.map((j) => j.reason), c.map((j) => j.bytes),
     c.map((j) => at(j.created)), c.map((j) => at(j.started)), c.map((j) => at(j.finished))]);
}
console.log(`${acc.length} hourly access rows, ${jobsOut.length} healing jobs`);

// ------------------------------------------------------------------ 8. append, re-sequence and re-chain the audit log
try {
  for (let i = 0; i < synth.length; i += 1000) {
    const c = synth.slice(i, i + 1000);
    await client.query(`INSERT INTO audit_logs (actor_id, actor_type, actor_label, action, resource_type, resource_id, metadata, ip, created_at, prev_hash, row_hash)
                        SELECT a, b, c, d, e, f, g::jsonb, h, i, '', '' FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::timestamptz[]) AS x(a, b, c, d, e, f, g, h, i)`,
      [c.map((r) => r.actor_id), c.map((r) => r.actor_type), c.map((r) => r.actor_label), c.map((r) => r.action), c.map((r) => r.resource_type),
       c.map((r) => r.resource_id), c.map((r) => JSON.stringify(r.metadata)), c.map((r) => r.ip), c.map((r) => r.created_at)]);
  }
  await client.query(`UPDATE audit_logs SET seq = seq + 1000000000000`);
  await client.query(`UPDATE audit_logs a SET seq = o.rn FROM (SELECT id, row_number() OVER (ORDER BY created_at, seq) AS rn FROM audit_logs) o WHERE a.id = o.id`);
  await client.query(`SELECT setval(pg_get_serial_sequence('audit_logs', 'seq'), (SELECT max(seq) FROM audit_logs))`);
  const all = (await client.query(`SELECT id, actor_id, actor_type, action, resource_type, resource_id, metadata, request_id, created_at FROM audit_logs ORDER BY seq`)).rows as {
    id: string; actor_id: string | null; actor_type: string; action: string; resource_type: string | null; resource_id: string | null; metadata: Record<string, unknown>; request_id: string | null; created_at: Date;
  }[];
  let prev = '0'.repeat(64);
  const hashes: [string, string, string][] = [];
  for (const r of all) {
    const h = rowHash(prev, { actorId: r.actor_id, actorType: r.actor_type, action: r.action, resourceType: r.resource_type, resourceId: r.resource_id, metadata: r.metadata, requestId: r.request_id, createdAt: r.created_at });
    hashes.push([r.id, prev, h]);
    prev = h;
  }
  for (let i = 0; i < hashes.length; i += 2000) {
    const c = hashes.slice(i, i + 2000);
    await client.query(`UPDATE audit_logs a SET prev_hash = v.p, row_hash = v.h FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::text[]) AS p, unnest($3::text[]) AS h) v WHERE a.id = v.id`,
      [c.map((x) => x[0]), c.map((x) => x[1]), c.map((x) => x[2])]);
  }
  // "last sign-in" follows the (now dated) sign-in history; the admin keeps their real, current session
  await client.query(`UPDATE users u SET last_login_at = l.t
                        FROM (SELECT actor_id, max(created_at) AS t FROM audit_logs WHERE action = 'auth.login' GROUP BY 1) l
                       WHERE l.actor_id = u.id AND u.email <> 'admin@aegis.local'`);
  await client.query(`INSERT INTO settings (key, value) VALUES ('demo.history_seeded', $1::jsonb)`, [JSON.stringify({ at: new Date().toISOString() })]);
  await client.query('COMMIT');
  console.log(`audit log: ${synth.length} history rows added, ${all.length} rows re-chained`);
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  client.release();
}
await pool.end();
console.log('history seeded: the dashboard now shows 30 days of activity');
