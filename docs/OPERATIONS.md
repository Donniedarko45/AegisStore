# Operating AegisStore

How to run, watch, back up and recover an AegisStore cluster. The design behind it is in [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Health

| Endpoint | Where | Meaning |
|---|---|---|
| `GET /healthz` | API (also through nginx) | The process is up. |
| `GET /readyz` | API | Postgres answers and at least `REPLICATION_FACTOR` storage nodes are writable and heard from recently. `503` otherwise, so a load balancer stops sending uploads. |
| Worker liveness file | Worker container | Touched every 5 s by the leader loop; the Compose healthcheck fails if it goes stale. |
| `GET /internal/health` | each storage node | Node is serving (authenticated with `NODE_SHARED_SECRET`). |

## Metrics (Prometheus)

`GET /metrics` on the API serves the Prometheus text format. It is not routed through nginx, so scrape the API service on the internal network (`api:3000` in Compose). Set `METRICS_TOKEN` to require `Authorization: Bearer <token>`.

```yaml
# prometheus.yml
scrape_configs:
  - job_name: aegisstore
    metrics_path: /metrics
    static_configs: [{ targets: ['api:3000'] }]
    # authorization: { credentials: <METRICS_TOKEN> }
```

| Metric | Type | Use it for |
|---|---|---|
| `aegis_node_up{node}` | gauge | Alert when a node stops sending heartbeats. |
| `aegis_node_status{node,status}` | gauge | 1 for the node's current status (HEALTHY, WARNING, HIGH_RISK, OFFLINE, DRAINING). |
| `aegis_node_risk_score{node}` | gauge | Predicted failure risk, 0 to 1 (warning at 0.4, high risk at 0.7). |
| `aegis_node_used_bytes`, `aegis_node_capacity_bytes` | gauge | Capacity planning. |
| `aegis_objects`, `aegis_stored_bytes` | gauge | Live objects and their logical size. |
| `aegis_replicas{state}` | gauge | CORRUPT or MISSING above zero for long means self-healing is stuck. |
| `aegis_healing_jobs{status}` | gauge | Queue depth of the self-healing job runner. |
| `aegis_security_open_alerts{severity}` | gauge | Page on any `critical`. |
| `aegis_locked_buckets` | gauge | Buckets in protected mode after an attack. |
| `aegis_http_requests_total{method,route,status}` | counter | Traffic and error rates per route. |
| `aegis_http_request_duration_seconds{method,route}` | histogram | Latency percentiles per route. |

Example alert rules:

```yaml
- alert: AegisNodeDown
  expr: aegis_node_up == 0
  for: 1m
- alert: AegisRansomware
  expr: aegis_security_open_alerts{severity="critical"} > 0
- alert: AegisCorruptReplicasStuck
  expr: aegis_replicas{state="CORRUPT"} > 0
  for: 15m
```

## Backups

Postgres holds the map from keys to blobs: losing it means the bytes still exist on the nodes but nothing knows what they are. Back it up; the blobs themselves are protected by replication.

```bash
# nightly, from the host
docker compose exec -T postgres pg_dump -U aegis -Fc aegis > "backup/aegis-$(date +%F).dump"
```

Storage node data lives in `runtime/storage-node-N/` (bind mounts). To protect against losing the whole host, copy those directories too, while the stack is up (blobs are written to a staging file and renamed, so a copy never sees half a blob).

### Restore

```bash
docker compose stop api worker
docker compose exec -T postgres dropdb -U aegis aegis
docker compose exec -T postgres createdb -U aegis aegis
docker compose exec -T postgres pg_restore -U aegis -d aegis < backup/aegis-2026-12-01.dump
docker compose start api worker
```

After a restore the scrubber re-verifies every replica within `SCRUB_MAX_AGE_HOURS`; replicas that the restored metadata expects but a node no longer has are marked MISSING and repaired from another copy.

## Runbook

| Situation | What you see | What to do |
|---|---|---|
| A node is down | Nodes page: OFFLINE; `aegis_node_up 0` | Nothing at first. Reads fail over to other copies at once, and after `HEAL_GRACE_MS` (60 s) self-healing copies its data elsewhere. Bring the node back when you can; extra copies are trimmed. |
| A node is HIGH_RISK | Risk breakdown names the main factor (disk, latency, errors, outages, corruption, load) | New writes avoid it and its data is moved off. Fix the cause or drain it (Nodes page). |
| Corrupt replicas | Integrity panel; `aegis_replicas{state="CORRUPT"}` | The bad copy is rewritten from a healthy one automatically. If it persists, check the node's disk. |
| Ransomware alert | Security page: CRITICAL alert, bucket possibly locked | Review the alert, **Contain** (revokes the actor's keys and sessions), then **Recover data**. Pre-attack versions are protected for `PROTECT_DAYS` (30). Unlock the bucket afterwards. |
| Uploads fail with 503 | `/readyz` 503 | Fewer than `REPLICATION_FACTOR` writable nodes. Bring nodes back, or temporarily lower the factor. |

## Security checklist for a real deployment

- Change `ADMIN_PASSWORD`, `NODE_SHARED_SECRET`, `SIGNED_URL_SECRET` and `POSTGRES_PASSWORD` in `.env`. The API warns at boot while the default admin password is in use.
- Terminate TLS in front of nginx and set `COOKIE_SECURE=true`.
- Set `ALLOWED_ORIGINS` only if the dashboard is served from another origin.
- Keep the API, worker, nodes, Postgres and Redis on the internal network; only nginx (`8080`) is published.
- Set `METRICS_TOKEN` if the metrics endpoint is reachable from outside the cluster network.
- Opt buckets that hold important data into **auto-lock** (bucket settings), so an attack locks them the moment it is detected.
- Export the audit log regularly (Audit log → Export CSV) and check **Verify integrity**: entries are hash-chained, so any edit or deletion breaks the chain.
