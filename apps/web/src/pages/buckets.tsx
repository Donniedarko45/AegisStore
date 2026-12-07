import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Database, FlaskConical, Globe, History, LayoutGrid, List, Lock, Plus, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BucketTile, MixBar, MixLegend } from '../components/app/file-visual';
import { Button } from '../components/ui/button';
import { Modal, Segmented, SelectBox, SwitchField } from '../components/ui/overlays';
import { Badge, Card, EmptyState, ErrorNote, Field, Input, PageHeader, RelativeTime, Skeleton, Td, Th } from '../components/ui/primitives';
import { http, type BucketDto } from '../lib/api';
import type { ContentKind } from '../lib/file-kind';
import { cx, formatBytes, plural } from '../lib/format';

function CreateBucket({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState('');
  const [versioning, setVersioning] = useState(false);
  const [publicRead, setPublicRead] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const valid = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(name);
  const create = useMutation({
    mutationFn: () => http.post<{ bucket: BucketDto }>('/api/buckets', { name, versioningEnabled: versioning, publicRead }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['buckets'] });
      toast.success(`Created ${r.bucket.name}`);
      onOpenChange(false);
      navigate(`/buckets/${encodeURIComponent(r.bucket.name)}`);
    },
  });
  useEffect(() => {
    if (open) {
      setName('');
      setVersioning(false);
      setPublicRead(false);
      create.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) create.mutate();
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Create a bucket"
      description="Buckets hold objects. Every object is replicated to two nodes."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="create-bucket" disabled={!valid} loading={create.isPending}>
            Create bucket
          </Button>
        </>
      }
    >
      <form id="create-bucket" onSubmit={submit} className="space-y-5">
        <Field label="Name" hint="3–63 characters: lowercase letters, numbers and hyphens." error={name && !valid ? 'Use lowercase letters, numbers and hyphens; start and end with a letter or number.' : null}>
          {(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} placeholder="research-data" spellCheck={false} autoComplete="off" />}
        </Field>
        <SwitchField checked={versioning} onChange={setVersioning} label="Versioning" description="Keep every version on overwrite; deletes leave a restorable marker." />
        <SwitchField checked={publicRead} onChange={setPublicRead} label="Public read" description="Anyone with a link can list and download. Writes still require access." />
        <ErrorNote error={create.error} />
      </form>
    </Modal>
  );
}

type Sort = 'recent' | 'name' | 'size' | 'objects';

const isLab = (b: BucketDto) => b.name.startsWith('sim-');

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <p className="text-[13px] text-fg-2">{label}</p>
      <p className="mt-1 text-[22px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-fg-3">{sub}</p>}
    </div>
  );
}

function Summary({ items }: { items: BucketDto[] }) {
  const bytes = items.reduce((a, b) => a + (b.totalBytes ?? 0), 0);
  const objects = items.reduce((a, b) => a + (b.objectCount ?? 0), 0);
  const versioned = items.filter((b) => b.versioningEnabled).length;
  const guarded = items.filter((b) => b.autoLock).length;
  const locked = items.filter((b) => b.protectedMode).length;
  const shared = items.filter((b) => b.permission !== 'OWNER' && b.permission !== 'ADMIN').length;
  const owners = new Set(items.map((b) => b.ownerId)).size;
  const mixMap = new Map<ContentKind, number>();
  for (const b of items) for (const m of b.mix ?? []) mixMap.set(m.kind, (mixMap.get(m.kind) ?? 0) + m.bytes);
  const mix = [...mixMap.entries()].map(([kind, bytes]) => ({ kind, bytes })).sort((a, b) => b.bytes - a.bytes);
  return (
    <Card className="mb-5 overflow-hidden">
      <div className="grid grid-cols-2 divide-line lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)] lg:divide-x [&>*]:border-line max-lg:[&>*:nth-child(-n+4)]:border-b max-lg:[&>*:nth-child(odd)]:border-r">
        <Stat label="Buckets" value={items.length} sub={shared ? `${shared} shared with you` : plural(owners, 'owner', 'owners')} />
        <Stat label="Stored" value={formatBytes(bytes)} sub={`${objects.toLocaleString()} objects`} />
        <Stat label="Versioned" value={<>{versioned}<span className="text-base font-normal text-fg-3"> / {items.length}</span></>} sub="keep every overwrite" />
        <Stat label="Ransomware guard" value={<>{guarded}<span className="text-base font-normal text-fg-3"> / {items.length}</span></>} sub={locked ? `${locked} locked right now` : 'auto-lock on attack'} />
        <div className="col-span-2 min-w-0 px-5 py-4 lg:col-span-1">
          <p className="text-[13px] text-fg-2">What’s stored</p>
          <MixBar mix={mix} className="mt-3" height={10} />
          <MixLegend mix={mix} max={5} className="mt-2.5" />
        </div>
      </div>
    </Card>
  );
}

function BucketCard({ b, share }: { b: BucketDto; share: number }) {
  return (
    <Link to={`/buckets/${encodeURIComponent(b.name)}`} className="pressable press-subtle group block rounded-xl">
      <Card className="hover-raise flex h-full flex-col p-5">
        <div className="flex items-start gap-3">
          <BucketTile name={b.name} size={40} locked={b.protectedMode} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 truncate font-medium" title={b.name}>
              <span className="truncate">{b.name}</span>
            </p>
            <p className="truncate text-xs text-fg-2">{b.permission === 'OWNER' ? 'Owned by you' : b.permission === 'ADMIN' && b.ownerEmail ? `Owner ${b.ownerEmail}` : `Shared by ${b.ownerEmail}`}</p>
          </div>
          <ArrowUpRight className="size-4 text-fg-3 opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        </div>
        <div className="mt-5 flex items-end justify-between gap-3">
          <div>
            <p className="text-[22px] leading-none font-semibold tracking-[-0.02em] tabular-nums">{formatBytes(b.totalBytes)}</p>
            <p className="mt-1.5 text-xs text-fg-2">
              {plural(b.objectCount ?? 0, 'object', 'objects')}
              {share >= 0.005 && <span className="text-fg-3"> · {Math.round(share * 100)}% of all data</span>}
            </p>
          </div>
          {b.lastWriteAt && (
            <p className="text-right text-xs text-fg-3">
              Last write
              <br />
              <span className="text-fg-2"><RelativeTime iso={b.lastWriteAt} /></span>
            </p>
          )}
        </div>
        <MixBar mix={b.mix ?? []} className="mt-4" />
        <MixLegend mix={b.mix ?? []} className="mt-2" />
        <div className="mt-auto pt-4">
          <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
          {b.protectedMode && <Badge tone="bad"><ShieldAlert className="size-3" /> Locked</Badge>}
          {isLab(b) && <Badge><FlaskConical className="size-3" /> Lab</Badge>}
          {b.versioningEnabled && <Badge tone="info"><History className="size-3" /> Versioned</Badge>}
          {b.autoLock && !b.protectedMode && <Badge tone="good"><ShieldCheck className="size-3" /> Auto-lock</Badge>}
          {b.publicRead ? <Badge tone="warn"><Globe className="size-3" /> Public</Badge> : <Badge><Lock className="size-3" /> Private</Badge>}
          </div>
        </div>
      </Card>
    </Link>
  );
}

export function BucketsPage() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('size');
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try {
      return (localStorage.getItem('buckets-view') as 'grid' | 'list') ?? 'grid';
    } catch {
      return 'grid';
    }
  });
  const creating = params.get('new') === '1';
  const setCreating = (o: boolean) => setParams(o ? { new: '1' } : {}, { replace: true });
  const { data, isLoading, error, isFetching } = useQuery({ queryKey: ['buckets', ''], queryFn: () => http.get<{ items: BucketDto[] }>('/api/buckets?q=') });

  useEffect(() => {
    try {
      localStorage.setItem('buckets-view', view);
    } catch {
      /* private mode */
    }
  }, [view]);

  const total = useMemo(() => (data?.items ?? []).reduce((a, b) => a + (b.totalBytes ?? 0), 0), [data]);
  const items = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (data?.items ?? []).filter((b) => !term || b.name.includes(term));
    const by: Record<Sort, (a: BucketDto, b: BucketDto) => number> = {
      recent: (a, b) => b.createdAt.localeCompare(a.createdAt),
      name: (a, b) => a.name.localeCompare(b.name),
      size: (a, b) => (b.totalBytes ?? 0) - (a.totalBytes ?? 0),
      objects: (a, b) => (b.objectCount ?? 0) - (a.objectCount ?? 0),
    };
    // Simulation Lab buckets sit after real data whatever the sort
    return list.sort((a, b) => Number(isLab(a)) - Number(isLab(b)) || by[sort](a, b));
  }, [data, q, sort]);

  return (
    <>
      <PageHeader
        title="Buckets"
        description="Containers for your objects. Every object in a bucket is replicated, checksummed and watched for ransomware."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus /> Create bucket
          </Button>
        }
      />
      {data && data.items.length > 0 && <Summary items={data.items} />}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" />
          <Input aria-label="Search buckets" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search buckets…" className="pl-8" />
        </div>
        <SelectBox
          label="Sort buckets"
          value={sort}
          onChange={setSort}
          className="w-44"
          options={[
            { value: 'size', label: 'Sort by: Size' },
            { value: 'recent', label: 'Sort by: Newest' },
            { value: 'name', label: 'Sort by: Name' },
            { value: 'objects', label: 'Sort by: Objects' },
          ]}
        />
        <Segmented
          label="Layout"
          value={view}
          onChange={setView}
          options={[
            { value: 'grid', label: <LayoutGrid aria-label="Grid" /> },
            { value: 'list', label: <List aria-label="List" /> },
          ]}
        />
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <ErrorNote error={error} />
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Database />}
            title={q ? `No buckets match “${q}”` : 'No buckets yet'}
            description={q ? 'Try a different search.' : 'Create your first bucket to start storing replicated, verified objects.'}
            action={!q && <Button variant="primary" onClick={() => setCreating(true)}><Plus /> Create bucket</Button>}
          />
        </Card>
      ) : view === 'grid' ? (
        <div className={cx('grid grid-cols-1 gap-4 transition-opacity duration-200 sm:grid-cols-2 xl:grid-cols-3', isFetching && 'opacity-80')}>
          {items.map((b) => (
            <BucketCard key={b.id} b={b} share={total ? (b.totalBytes ?? 0) / total : 0} />
          ))}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line">
                <tr>
                  <Th>Name</Th>
                  <Th align="right">Objects</Th>
                  <Th align="right">Size</Th>
                  <Th>Contents</Th>
                  <Th>Protection</Th>
                  <Th>Last write</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((b) => (
                  <tr key={b.id} className="transition-colors duration-150 hover:bg-surface-2/60">
                    <Td>
                      <Link to={`/buckets/${encodeURIComponent(b.name)}`} className="flex items-center gap-2.5 font-medium hover:underline">
                        <BucketTile name={b.name} size={26} locked={b.protectedMode} /> {b.name}
                      </Link>
                    </Td>
                    <Td align="right" className="tabular-nums">{(b.objectCount ?? 0).toLocaleString()}</Td>
                    <Td align="right" className="tabular-nums">{formatBytes(b.totalBytes)}</Td>
                    <Td className="w-48"><MixBar mix={b.mix ?? []} /></Td>
                    <Td>
                      <span className="flex gap-1.5">
                        {b.protectedMode ? <Badge tone="bad">Locked</Badge> : b.autoLock ? <Badge tone="good">Auto-lock</Badge> : null}
                        {b.versioningEnabled && <Badge tone="info">Versioned</Badge>}
                        {b.publicRead ? <Badge tone="warn">Public</Badge> : <Badge>Private</Badge>}
                      </span>
                    </Td>
                    <Td className="text-fg-2">{b.lastWriteAt ? <RelativeTime iso={b.lastWriteAt} /> : '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <CreateBucket open={creating} onOpenChange={setCreating} />
    </>
  );
}
