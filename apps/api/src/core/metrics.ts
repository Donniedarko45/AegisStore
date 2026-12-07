import { sql } from '@aegis/db';
import { NODE_STATUSES, REPLICA_STATES } from '@aegis/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import { rowsOf } from './http';

/**
 * Prometheus exposition (text format 0.0.4) without a client library: a handful of in-process
 * request metrics plus cluster gauges read from Postgres at scrape time, so the worker needs no
 * HTTP server of its own (its state - jobs, risk, alerts - lives in the database).
 */

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export interface Sample { name: string; labels?: Record<string, string | number>; value: number }
export interface Family { name: string; help: string; type: 'counter' | 'gauge' | 'histogram'; samples: Sample[] }

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const fmtLabels = (l?: Record<string, string | number>) => {
  const e = Object.entries(l ?? {});
  return e.length ? `{${e.map(([k, v]) => `${k}="${esc(String(v))}"`).join(',')}}` : '';
};
const fmtValue = (v: number) => (Number.isFinite(v) ? String(v) : v > 0 ? '+Inf' : v < 0 ? '-Inf' : 'NaN');

/** Pure: render metric families in the Prometheus text format. */
export function renderMetrics(families: Family[]): string {
  const out: string[] = [];
  for (const f of families) {
    out.push(`# HELP ${f.name} ${f.help.replace(/\n/g, ' ')}`, `# TYPE ${f.name} ${f.type}`);
    for (const s of f.samples) out.push(`${s.name}${fmtLabels(s.labels)} ${fmtValue(s.value)}`);
  }
  return out.join('\n') + '\n';
}

/** In-process request metrics, keyed by method, route pattern and status class. */
export class RequestMetrics {
  private counts = new Map<string, number>();
  private hist = new Map<string, { buckets: number[]; sum: number; count: number }>();

  observe(method: string, route: string, status: number, seconds: number) {
    const key = JSON.stringify([method, route, `${Math.floor(status / 100)}xx`]);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    const hk = JSON.stringify([method, route]);
    let h = this.hist.get(hk);
    if (!h) this.hist.set(hk, (h = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }));
    BUCKETS.forEach((b, i) => { if (seconds <= b) h!.buckets[i]!++; });
    h.sum += seconds;
    h.count++;
  }

  families(): Family[] {
    const requests: Family = { name: 'aegis_http_requests_total', help: 'HTTP requests served by the API.', type: 'counter', samples: [] };
    for (const [k, v] of this.counts) {
      const [method, route, status] = JSON.parse(k) as string[];
      requests.samples.push({ name: requests.name, labels: { method: method!, route: route!, status: status! }, value: v });
    }
    const duration: Family = { name: 'aegis_http_request_duration_seconds', help: 'API request latency.', type: 'histogram', samples: [] };
    for (const [k, h] of this.hist) {
      const [method, route] = JSON.parse(k) as string[];
      const base = { method: method!, route: route! };
      BUCKETS.forEach((b, i) => duration.samples.push({ name: `${duration.name}_bucket`, labels: { ...base, le: b }, value: h.buckets[i]! }));
      duration.samples.push({ name: `${duration.name}_bucket`, labels: { ...base, le: '+Inf' }, value: h.count });
      duration.samples.push({ name: `${duration.name}_sum`, labels: base, value: +h.sum.toFixed(6) });
      duration.samples.push({ name: `${duration.name}_count`, labels: base, value: h.count });
    }
    return [requests, duration];
  }
}

const gauge = (name: string, help: string, samples: Sample[]): Family => ({ name, help, type: 'gauge', samples });

/** Cluster state from Postgres: nodes, objects, replicas, the healing queue and security. */
async function clusterFamilies(ctx: AppContext): Promise<Family[]> {
  const nodes = rowsOf<{ name: string; status: string; risk_score: number; used_bytes: number; capacity_bytes: number; fresh: boolean }>(
    await ctx.db.execute(sql`
      SELECT name, status, risk_score, used_bytes, capacity_bytes,
             coalesce(last_heartbeat_at > now() - make_interval(secs => ${ctx.cfg.OFFLINE_AFTER_MS / 1000}), false) AS fresh
        FROM storage_nodes ORDER BY name`),
  );
  const [obj] = rowsOf<{ objects: number; bytes: number }>(
    await ctx.db.execute(sql`
      SELECT count(*)::int AS objects, coalesce(sum(v.size), 0)::float8 AS bytes
        FROM objects o JOIN object_versions v ON v.id = o.current_version_id
        JOIN buckets b ON b.id = o.bucket_id WHERE b.deleted_at IS NULL`),
  );
  const replicas = rowsOf<{ state: string; n: number }>(await ctx.db.execute(sql`SELECT state, count(*)::int AS n FROM replicas GROUP BY state`));
  const jobs = rowsOf<{ status: string; n: number }>(await ctx.db.execute(sql`SELECT status, count(*)::int AS n FROM jobs WHERE status IN ('QUEUED', 'RUNNING') GROUP BY status`));
  const alerts = rowsOf<{ severity: string; n: number }>(
    await ctx.db.execute(sql`SELECT severity, count(*)::int AS n FROM security_events WHERE status IN ('OPEN', 'ACKNOWLEDGED') GROUP BY severity`),
  );
  const [locked] = rowsOf<{ n: number }>(await ctx.db.execute(sql`SELECT count(*)::int AS n FROM buckets WHERE protected_mode AND deleted_at IS NULL`));
  const by = <T extends { n: number }>(rows: T[], key: keyof T, all: string[]) => all.map((v) => ({ v, n: rows.find((r) => r[key] === v)?.n ?? 0 }));

  return [
    gauge('aegis_node_up', 'Storage node heard from within the offline window (1) or not (0).', nodes.map((n) => ({ name: 'aegis_node_up', labels: { node: n.name }, value: n.fresh ? 1 : 0 }))),
    gauge('aegis_node_status', 'Current node status (1 for the active status).',
      nodes.flatMap((n) => NODE_STATUSES.map((s) => ({ name: 'aegis_node_status', labels: { node: n.name, status: s }, value: n.status === s ? 1 : 0 })))),
    gauge('aegis_node_risk_score', 'Predicted failure risk, 0 to 1.', nodes.map((n) => ({ name: 'aegis_node_risk_score', labels: { node: n.name }, value: n.risk_score }))),
    gauge('aegis_node_used_bytes', 'Bytes stored on the node.', nodes.map((n) => ({ name: 'aegis_node_used_bytes', labels: { node: n.name }, value: n.used_bytes }))),
    gauge('aegis_node_capacity_bytes', 'Node capacity in bytes.', nodes.map((n) => ({ name: 'aegis_node_capacity_bytes', labels: { node: n.name }, value: n.capacity_bytes }))),
    gauge('aegis_objects', 'Live objects (current versions).', [{ name: 'aegis_objects', value: obj?.objects ?? 0 }]),
    gauge('aegis_stored_bytes', 'Logical bytes of live objects.', [{ name: 'aegis_stored_bytes', value: obj?.bytes ?? 0 }]),
    gauge('aegis_replicas', 'Replica rows by state.', by(replicas, 'state', [...REPLICA_STATES]).map(({ v, n }) => ({ name: 'aegis_replicas', labels: { state: v }, value: n }))),
    gauge('aegis_healing_jobs', 'Self-healing jobs waiting or running.', by(jobs, 'status', ['QUEUED', 'RUNNING']).map(({ v, n }) => ({ name: 'aegis_healing_jobs', labels: { status: v.toLowerCase() }, value: n }))),
    gauge('aegis_security_open_alerts', 'Open security alerts by severity.', by(alerts, 'severity', ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).map(({ v, n }) => ({ name: 'aegis_security_open_alerts', labels: { severity: v.toLowerCase() }, value: n }))),
    gauge('aegis_locked_buckets', 'Buckets in protected mode.', [{ name: 'aegis_locked_buckets', value: locked?.n ?? 0 }]),
  ];
}

/** GET /metrics. Open by default (like /healthz; nginx does not expose it), bearer-protected when METRICS_TOKEN is set. */
export function metricsRoutes(app: FastifyInstance, ctx: AppContext) {
  const req = new RequestMetrics();
  const started = Date.now();
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url;
    if (!route || route === '/metrics') return; // unmatched paths would explode the label set
    req.observe(request.method, route, reply.statusCode, reply.elapsedTime / 1000);
  });
  app.get('/metrics', async (request, reply) => {
    const token = ctx.cfg.METRICS_TOKEN;
    if (token && request.headers.authorization !== `Bearer ${token}`) return reply.code(401).send('unauthorized\n');
    const mem = process.memoryUsage();
    const families: Family[] = [
      ...(await clusterFamilies(ctx)),
      ...req.families(),
      gauge('process_resident_memory_bytes', 'Resident memory of the API process.', [{ name: 'process_resident_memory_bytes', value: mem.rss }]),
      gauge('process_uptime_seconds', 'Seconds since the API process started.', [{ name: 'process_uptime_seconds', value: Math.round((Date.now() - started) / 1000) }]),
    ];
    return reply.type('text/plain; version=0.0.4; charset=utf-8').send(renderMetrics(families));
  });
}
