#!/usr/bin/env node
/**
 * Fills a FRESH AegisStore with a realistic demo, entirely through the public API (every file
 * really exists on the storage nodes, so previews, downloads and integrity checks all work):
 *
 *   - a team of six (one more admin, five members) with API keys
 *   - ten buckets with different settings (versioned, public, auto-lock), owners and grants
 *   - ~450 objects: generated product images (real PNGs), CSV invoices and exports, JSON, Markdown,
 *     notebooks, logs, backups, datasets and builds; version histories; a few recently deleted
 *   - share links, downloads that make some objects HOT, and three real Simulation Lab runs
 *     (traffic burst, bit rot, a ransomware drill that is then recovered)
 *
 * Then run the history seeder (demo databases only) to spread all of it over the last 30 days
 * and backfill node metrics, traffic, incidents and healing history:
 *
 *   API_URL=http://localhost:8080 node scripts/seed-demo.mjs
 *   pnpm --filter @aegis/db seed-history -- --demo            (local)
 *   docker compose exec api ./node_modules/.bin/tsx ../../packages/db/src/seed-history.ts --demo
 */
import { createHash, randomBytes } from 'node:crypto';
import zlib from 'node:zlib';

const API = (process.env.API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const ADMIN = { email: process.env.ADMIN_EMAIL ?? 'admin@aegis.local', password: process.env.ADMIN_PASSWORD ?? 'ChangeMe123!' };
const TEAM_PASSWORD = process.env.DEMO_PASSWORD ?? 'DemoPass123!';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = encodeURIComponent;

// ---------------------------------------------------------------------------------- API client
class Client {
  constructor(label) { this.label = label; this.cookie = ''; }
  async call(method, url, { json, body, type } = {}) {
    const headers = { ...(this.cookie && { cookie: this.cookie }) };
    if (json !== undefined) headers['content-type'] = 'application/json';
    if (type) headers['content-type'] = type;
    const res = await fetch(`${API}${url}`, { method, headers, body: json !== undefined ? JSON.stringify(json) : body });
    for (const c of res.headers.getSetCookie?.() ?? []) this.cookie = c.split(';')[0];
    const text = await res.text();
    if (!res.ok && res.status !== 409) throw new Error(`${this.label}: ${method} ${url} -> ${res.status} ${text.slice(0, 200)}`);
    try { return text ? JSON.parse(text) : null; } catch { return text; }
  }
  put(bucket, key, buf, type) { return this.call('PUT', `/api/buckets/${bucket}/object?key=${q(key)}`, { body: buf, type }); }
  async get(bucket, key) { const r = await fetch(`${API}/api/buckets/${bucket}/object?key=${q(key)}`, { headers: { cookie: this.cookie } }); await r.arrayBuffer(); return r.status; }
}

// ---------------------------------------------------------------------------------- content
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rand() * a.length)];
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const text = (s) => Buffer.from(s);
const blob = (kb) => randomBytes(Math.round(kb * 1024));
const day = (d) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

/**
 * A real, single-page PDF (so the console can preview it): brand bar, title, a few lines of text and a
 * simple bar chart, padded with an unreferenced binary stream to a realistic size.
 */
function pdf(title, lines, kb = 0) {
  const ascii = (t) => t.replace(/[^\x20-\x7e]/g, '-').replace(/[()\\]/g, (c) => `\\${c}`);
  const bars = Array.from({ length: 6 }, () => int(40, 160));
  const ops = [
    '0.184 0.357 0.918 rg 0 786 595 56 re f',
    `BT /F1 20 Tf 1 1 1 rg 40 806 Td (${ascii(title)}) Tj ET`,
    `BT /F2 10 Tf 0.4 0.42 0.46 rg 40 760 Td (AegisStore demo document - generated ${day(0)}) Tj ET`,
    ...lines.map((l, i) => `BT /F2 12 Tf 0.1 0.1 0.12 rg 40 ${724 - i * 22} Td (${ascii(l)}) Tj ET`),
    ...bars.map((h, i) => `${i % 2 ? '0.055 0.647 0.776' : '0.184 0.357 0.918'} rg ${60 + i * 80} 300 48 ${h} re f`),
    '0.8 0.8 0.82 RG 1 w 40 298 m 555 298 l S',
  ].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`,
  ];
  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let pos = parts[0].length;
  const push = (b) => { parts.push(b); pos += b.length; };
  objs.forEach((o, i) => { offsets.push(pos); push(Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1')); });
  const pad = Math.max(0, Math.round(kb * 1024) - pos - 400);
  if (pad) {
    offsets.push(pos);
    push(Buffer.concat([Buffer.from(`${objs.length + 1} 0 obj\n<< /Length ${pad} >>\nstream\n`, 'latin1'), randomBytes(pad), Buffer.from('\nendstream\nendobj\n', 'latin1')]));
  }
  const n = offsets.length + 1;
  const xref = `xref\n0 ${n}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  const xrefAt = pos;
  push(Buffer.from(`${xref}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

/** A real PNG: soft gradient with a few translucent shapes (product-shot style). */
function png(w, h, palette, n = 4) {
  const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const [a, b, ...dots] = palette.map(hex);
  const shapes = Array.from({ length: n }, (_, i) => ({ x: rand() * w, y: rand() * h, r: (0.12 + rand() * 0.25) * Math.min(w, h), c: dots[i % dots.length] ?? b, k: 0.35 + rand() * 0.4 }));
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) {
      const t = (x / w) * 0.6 + (y / h) * 0.4;
      let px = [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t);
      for (const s of shapes) {
        const d = Math.hypot(x - s.x, y - s.y) / s.r;
        if (d < 1) { const m = s.k * (1 - d * d) ** 0.6; px = px.map((v, i) => v + (s.c[i] - v) * m); }
      }
      const o = row + 1 + x * 3;
      raw[o] = px[0]; raw[o + 1] = px[1]; raw[o + 2] = px[2];
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

const CUSTOMERS = ['Acme Retail', 'Northwind Traders', 'Globex Labs', 'Initech', 'Umbrella Health', 'Stark Logistics', 'Wayne Foods', 'Hooli Cloud', 'Pied Piper', 'Soylent Agro'];
const invoice = (n) => text(`invoice_id,date,customer,item,qty,unit_price,amount\n${Array.from({ length: 60 }, (_, j) => {
  const qty = int(1, 40), price = (int(500, 25000) / 100).toFixed(2);
  return `INV-${n}-${String(j + 1).padStart(3, '0')},${day(int(1, 28))},${pick(CUSTOMERS)},SKU-${int(1000, 9999)},${qty},${price},${(qty * price).toFixed(2)}`;
}).join('\n')}\n`);
const csvExport = (cols, rows) => text(`${cols.join(',')}\n${Array.from({ length: rows }, () => cols.map((c) => (c.includes('date') ? day(int(0, 30)) : c.includes('rate') ? (rand()).toFixed(3) : int(1, 99999))).join(',')).join('\n')}\n`);
const LEVELS = ['INFO', 'INFO', 'INFO', 'INFO', 'DEBUG', 'WARN', 'ERROR'];
const ROUTES = ['GET /api/orders', 'POST /api/checkout', 'GET /api/products', 'GET /health', 'PUT /api/cart', 'POST /api/login'];
const logFile = (date, hour, lines) => text(Array.from({ length: lines }, (_, i) => {
  const lvl = pick(LEVELS), ms = int(3, lvl === 'ERROR' ? 2400 : 180);
  return `${date}T${String(hour).padStart(2, '0')}:${String(Math.floor(i / lines * 60)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}Z ${lvl.padEnd(5)} api-${int(1, 4)} ${pick(ROUTES)} ${lvl === 'ERROR' ? 500 : 200} ${ms}ms req=${randomBytes(4).toString('hex')}`;
}).join('\n') + '\n');
const md = (title, body) => text(`# ${title}\n\n${body}\n`);
const json = (o) => text(JSON.stringify(o, null, 2) + '\n');

// ---------------------------------------------------------------------------------- the demo
const admin = new Client('admin');
await admin.call('POST', '/api/auth/login', { json: ADMIN });
const existing = await admin.call('GET', '/api/buckets');
if (existing.items.some((b) => b.name === 'finance-reports') && !process.argv.includes('--force')) {
  console.log('demo data already present (finance-reports exists); pass --force to add it again');
  process.exit(0);
}

const TEAM = [
  { name: 'Rahul Verma', email: 'rahul@aegis.local', role: 'ADMIN' },
  { name: 'Priya Sharma', email: 'priya@aegis.local' },
  { name: 'Neha Gupta', email: 'neha@aegis.local' },
  { name: 'Ananya Iyer', email: 'ananya@aegis.local' },
  { name: 'Vikram Rao', email: 'vikram@aegis.local' },
];
const people = { admin };
for (const m of TEAM) {
  const c = new Client(m.email.split('@')[0]);
  await c.call('POST', '/api/auth/register', { json: { email: m.email, password: TEAM_PASSWORD, name: m.name } });
  await c.call('POST', '/api/auth/login', { json: { email: m.email, password: TEAM_PASSWORD } });
  people[c.label] = c;
}
const users = (await admin.call('GET', '/api/users')).items;
for (const m of TEAM.filter((t) => t.role)) {
  const u = users.find((x) => x.email === m.email);
  if (u && u.role !== m.role) await admin.call('PATCH', `/api/users/${u.id}`, { json: { role: m.role } });
}
console.log(`team: ${Object.keys(people).join(', ')}`);

const BUCKETS = [
  { name: 'research-data', owner: 'priya', versioningEnabled: true, grants: [['neha@aegis.local', 'READ']] },
  { name: 'ml-datasets', owner: 'neha', versioningEnabled: true, grants: [['priya@aegis.local', 'WRITE']] },
  { name: 'marketing-assets', owner: 'ananya', publicRead: true, grants: [['rahul@aegis.local', 'WRITE']] },
  { name: 'product-images', owner: 'ananya', publicRead: true },
  { name: 'finance-reports', owner: 'vikram', versioningEnabled: true, autoLock: true, grants: [['priya@aegis.local', 'READ']] },
  { name: 'legal-contracts', owner: 'vikram', versioningEnabled: true, autoLock: true },
  { name: 'backups', owner: 'rahul', autoLock: true },
  { name: 'logs-archive', owner: 'rahul' },
  { name: 'mobile-builds', owner: 'rahul', grants: [['ananya@aegis.local', 'READ']] },
  { name: 'customer-uploads', owner: 'admin', versioningEnabled: true },
];
for (const b of BUCKETS) {
  const c = people[b.owner];
  await c.call('POST', '/api/buckets', { json: { name: b.name, versioningEnabled: !!b.versioningEnabled, publicRead: !!b.publicRead } });
  if (b.autoLock) await c.call('PATCH', `/api/buckets/${b.name}`, { json: { autoLock: true } });
  for (const [email, permission] of b.grants ?? []) await c.call('PUT', `/api/buckets/${b.name}/grants`, { json: { email, permission } });
}
console.log(`buckets: ${BUCKETS.length}`);

const files = [];
const add = (bucket, key, buf, type) => files.push([bucket, key, buf, type]);
// research
for (const qn of [1, 2, 3]) add('research-data', `reports/2026/q${qn}-summary.pdf`, pdf(`Q${qn} 2026 research summary`, [`Cohort retention at day 30: ${int(38, 52)}%`, `Weekly active researchers: ${int(120, 190)}`, `Datasets published this quarter: ${int(6, 14)}`, 'Highlights: new embeddings pipeline, faster notebook exports.'], 380 + qn * 40), 'application/pdf');
add('research-data', 'reports/2026/q3-board-deck — FINAL (revised) v12.pdf', pdf('Q3 2026 board update', ['Revenue up 18% quarter on quarter', 'Gross margin 71% (+3 pts)', 'Churn down to 2.1% monthly', 'Storage incidents: 0 data loss, 1 contained ransomware drill', 'Ask: approve second region for replica placement'], 2100), 'application/pdf');
add('research-data', 'notebooks/churn-analysis.ipynb', json({ cells: [{ cell_type: 'markdown', source: ['# Churn analysis'] }], nbformat: 4 }), 'application/x-ipynb+json');
add('research-data', 'notebooks/clean_data.py', text('import pandas as pd\n\ndf = pd.read_csv("raw.csv")\ndf = df.dropna()\n'.repeat(60)), 'text/x-python');
for (const t of ['survey-responses', 'cohort-retention', 'nps-scores', 'feature-usage']) add('research-data', `datasets/${t}.csv`, csvExport(['user_id', 'signup_date', 'events', 'conversion_rate', 'revenue'], 1500), 'text/csv');
add('research-data', 'README.md', md('Research data', 'Shared datasets, reports and notebooks for the insights team.'), 'text/markdown');
// ml
add('ml-datasets', 'imagenet-subset/train.tar', blob(22_000), 'application/x-tar');
add('ml-datasets', 'imagenet-subset/val.tar', blob(5200), 'application/x-tar');
for (const v of [1, 2, 3]) add('ml-datasets', `embeddings/v${v}.parquet`, blob(2600 + v * 300), 'application/vnd.apache.parquet');
for (const r of [1, 2, 3, 4]) add('ml-datasets', `experiments/run-0${r}/metrics.json`, json({ run: r, loss: +(0.4 / r).toFixed(3), accuracy: +(0.88 + r * 0.02).toFixed(3), epochs: 20 * r }), 'application/json');
add('ml-datasets', 'models/resnet50-finetuned.pt', blob(9800), 'application/octet-stream');
// marketing + product images (real PNGs)
const PALETTES = [['#0f172a', '#1e3a8a', '#38bdf8', '#f472b6'], ['#fef3c7', '#fca5a5', '#f97316', '#7c3aed'], ['#ecfeff', '#a5f3fc', '#0891b2', '#f59e0b'], ['#111827', '#374151', '#10b981', '#e5e7eb'], ['#fdf2f8', '#fbcfe8', '#db2777', '#4f46e5'], ['#f0fdf4', '#bbf7d0', '#16a34a', '#0ea5e9']];
add('marketing-assets', 'images/hero@2x.png', png(1600, 900, PALETTES[0], 5), 'image/png');
add('marketing-assets', 'images/launch-banner.png', png(1200, 630, PALETTES[1], 4), 'image/png');
add('marketing-assets', 'images/logo.svg', text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#171717"/><path d="M32 14l14 6v10c0 10-6 17-14 20-8-3-14-10-14-20V20z" fill="none" stroke="#fff" stroke-width="4"/></svg>\n'), 'image/svg+xml');
add('marketing-assets', 'video/launch-teaser.mp4', blob(18_500), 'video/mp4');
add('marketing-assets', 'copy/landing-page.md', md('Store anything. Lose nothing.', 'AegisStore keeps every file on more than one machine and repairs itself.'), 'text/markdown');
const PRODUCTS = ['aurora-lamp', 'nimbus-chair', 'terra-vase', 'orbit-speaker', 'drift-sofa', 'ember-kettle', 'halo-mirror', 'atlas-desk', 'luma-pendant', 'koi-rug', 'zen-planter', 'echo-headphones'];
PRODUCTS.forEach((p, i) => add('product-images', `catalog/${p}/hero.png`, png(1000, 1000, PALETTES[i % PALETTES.length], 3 + (i % 3)), 'image/png'));
PRODUCTS.slice(0, 6).forEach((p, i) => add('product-images', `catalog/${p}/detail.png`, png(800, 800, PALETTES[(i + 2) % PALETTES.length], 2), 'image/png'));
add('product-images', 'catalog/index.json', json({ products: PRODUCTS.map((p, i) => ({ sku: `SKU-${4100 + i}`, slug: p, price: int(29, 899) })) }), 'application/json');
// finance + legal
for (let m = 1; m <= 18; m++) add('finance-reports', `invoices/2026/invoice-${String(m).padStart(3, '0')}.csv`, invoice(m), 'text/csv');
for (const mo of ['sept', 'oct', 'nov']) add('finance-reports', `statements/2026-${mo}-bank-statement.pdf`, pdf(`Bank statement - ${mo} 2026`, ['Account: Operating (....4821)', `Opening balance: $${int(180, 260)},${int(100, 999)}.00`, `Closing balance: $${int(190, 280)},${int(100, 999)}.00`, `Transactions: ${int(140, 260)}`], 260), 'application/pdf');
add('finance-reports', 'budget/budget-2026.xlsx', blob(180), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
for (const c of ['msa-globex', 'nda-initech', 'dpa-hooli', 'sow-pied-piper', 'lease-office-blr']) add('legal-contracts', `signed/${c}.pdf`, pdf(`${c.split('-')[0].toUpperCase()} - ${c.split('-').slice(1).join(' ')}`, ['Status: fully executed', `Effective date: ${day(int(20, 200))}`, 'Term: 24 months, auto-renewing', 'Signed by both parties (electronic signature)'], int(140, 900)), 'application/pdf');
// backups, logs, builds, customer uploads
for (let d = 10; d >= 1; d--) add('backups', `postgres/${day(d)}.sql.gz`, blob(5400 + d * 60), 'application/gzip');
add('backups', 'configs/nginx.conf', text('server {\n  listen 8080;\n  location /api/ { proxy_pass http://api:3000; }\n}\n'), 'text/plain');
for (let d = 29; d >= 1; d--) for (const h of [3, 9, 14, 20]) {
  if (rand() < 0.15) continue;
  add('logs-archive', `app/${day(d)}/api-${String(h).padStart(2, '0')}00.log`, logFile(day(d), h, int(120, 600)), 'text/plain');
}
for (let d = 28; d >= 1; d -= 2) add('ml-datasets', `events/${day(d).replace(/-/g, '/')}/part-0000.json`, json({ date: day(d), events: Array.from({ length: 120 }, () => ({ type: pick(['view', 'click', 'purchase']), user: int(1, 9999) })) }), 'application/json');
for (const v of ['2.3.0', '2.3.1', '2.4.0']) {
  add('mobile-builds', `android/app-release-${v}.apk`, blob(int(6000, 9000)), 'application/vnd.android.package-archive');
  add('mobile-builds', `ios/AegisDrive-${v}.ipa`, blob(int(7000, 10000)), 'application/octet-stream');
}
add('customer-uploads', 'tickets/T-1042/screenshot.png', png(1280, 720, PALETTES[3], 3), 'image/png');
add('customer-uploads', 'tickets/T-1042/description.md', md('T-1042: export stuck at 99%', 'Steps to reproduce attached.'), 'text/markdown');
add('customer-uploads', 'tickets/T-1077/sample-data.csv', csvExport(['order_id', 'order_date', 'items', 'refund_rate'], 400), 'text/csv');

const ownerOf = Object.fromEntries(BUCKETS.map((b) => [b.name, b.owner]));
let bytes = 0;
for (const [b, k, buf, t] of files) {
  await people[ownerOf[b]].put(b, k, buf, t);
  bytes += buf.length;
  process.stdout.write('.');
}
console.log(`\nobjects: ${files.length} (${(bytes / 1e6).toFixed(0)} MB)`);

// version histories
const versions = [
  ['priya', 'research-data', 'README.md', [md('Research data', 'Shared datasets, reports and notebooks.\n\nNow with a data dictionary.'), md('Research data', 'Shared datasets, reports and notebooks.\n\n## Data dictionary\n\n| column | meaning |\n|---|---|\n| user_id | anonymised id |')], 'text/markdown'],
  ['vikram', 'finance-reports', 'budget/budget-2026.xlsx', [blob(190), blob(205), blob(212)], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['neha', 'ml-datasets', 'experiments/run-04/metrics.json', [json({ run: 4, loss: 0.071, accuracy: 0.968, epochs: 100, note: 'early stopping' })], 'application/json'],
  ['ananya', 'marketing-assets', 'copy/landing-page.md', [md('Store anything. Lose nothing.', 'Every file on more than one machine. Repairs itself. Stops ransomware.')], 'text/markdown'],
];
for (const [who, b, k, bufs, t] of versions) for (const buf of bufs) await people[who].put(b, k, buf, t);
// recently deleted (restorable)
await people.rahul.call('DELETE', `/api/buckets/backups/object?key=${q('configs/nginx.conf')}`);
await people.priya.call('DELETE', `/api/buckets/research-data/object?key=${q('datasets/nps-scores.csv')}`);

// API keys and share links
for (const [who, name, scopes] of [['rahul', 'backup-agent', ['read', 'write']], ['neha', 'training-pipeline', ['read']], ['ananya', 'cdn-sync', ['read']], ['rahul', 'log-shipper', ['write']]]) {
  await people[who].call('POST', '/api/api-keys', { json: { name, scopes, expiresInDays: 365 } });
}
await people.ananya.call('POST', `/api/buckets/marketing-assets/object/share?key=${q('video/launch-teaser.mp4')}`, { json: { expiresInSec: 7 * 86_400 } });
await people.vikram.call('POST', `/api/buckets/finance-reports/object/share?key=${q('statements/2026-nov-bank-statement.pdf')}`, { json: { expiresInSec: 86_400, maxDownloads: 3 } });
await people.priya.call('POST', `/api/buckets/research-data/object/share?key=${q('reports/2026/q3-summary.pdf')}`, { json: { expiresInSec: 3 * 86_400, maxDownloads: 25 } });

// downloads: a few objects are read a lot (they become HOT and get a third replica)
const hot = [
  ['ananya', 'marketing-assets', 'images/hero@2x.png', 30], ['ananya', 'product-images', 'catalog/aurora-lamp/hero.png', 24],
  ['priya', 'research-data', 'reports/2026/q3-board-deck — FINAL (revised) v12.pdf', 12], ['neha', 'ml-datasets', 'embeddings/v3.parquet', 8],
  ['vikram', 'finance-reports', 'invoices/2026/invoice-018.csv', 6], ['rahul', 'backups', `postgres/${day(1)}.sql.gz`, 3],
];
for (const [who, b, k, n] of hot) for (let i = 0; i < n; i++) await people[who].get(b, k);
for (let i = 0; i < 60; i++) { const [b, k] = pick(files); await people[ownerOf[b]].get(b, k); }
console.log('downloads: done');

// real Simulation Lab runs (the history seeder moves them back in time)
await admin.call('POST', '/api/simulation/traffic', { json: { reads: 300 } });
await sleep(8000);
await admin.call('POST', '/api/simulation/corrupt', { json: { bucket: 'research-data', key: 'datasets/cohort-retention.csv' } });
await sleep(4000);
const drill = await admin.call('POST', '/api/simulation/ransomware', { json: { files: 30, autoLock: true } });
let ev = null;
for (let i = 0; i < 90 && !ev; i++) {
  await sleep(1000);
  const run = (await admin.call('GET', '/api/simulation')).runs.find((r) => r.id === drill.runId);
  const e = (await admin.call('GET', '/api/security/events')).items.find((x) => x.bucket === drill.bucket);
  if (run?.status !== 'RUNNING' && e && e.protectedVersions >= 30) ev = e;
}
if (ev) {
  await admin.call('POST', `/api/security/events/${ev.id}/contain`, { json: { lockBucket: true, revokeApiKeys: true, revokeSessions: false } });
  const r = await admin.call('POST', `/api/security/events/${ev.id}/recover`, { json: {} });
  await admin.call('PATCH', `/api/buckets/${drill.bucket}`, { json: { protectedMode: false } });
  console.log(`ransomware drill: detected, ${r.restored} restored, ${r.removed} removed, bucket unlocked`);
} else {
  console.log('ransomware drill: no alert within 90 s (check the worker)');
}
const digest = createHash('sha256').update(JSON.stringify(files.map((f) => f[1]))).digest('hex').slice(0, 8);
console.log(`\nseeded ${Object.keys(people).length} people, ${BUCKETS.length} buckets, ${files.length} objects (${digest}) at ${API}`);
console.log('next: spread it over 30 days with the history seeder (see the header of this file)');
