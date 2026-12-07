import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Search, ShieldCheck, UserCheck, UserX, Users } from 'lucide-react';
import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '../components/ui/button';
import { ConfirmDialog, DropdownMenu, MenuItem, Segmented } from '../components/ui/overlays';
import { Avatar, Badge, Card, EmptyState, ErrorNote, Input, PageHeader, RelativeTime, Skeleton, Td, Th } from '../components/ui/primitives';
import { http, type AdminUser } from '../lib/api';
import { cx, formatBytes, plural } from '../lib/format';
import { useMe } from '../lib/queries';

export function UsersPage() {
  const me = useMe().data;
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<'all' | 'ADMIN' | 'MEMBER' | 'DISABLED'>('all');
  const [pending, setPending] = useState<{ user: AdminUser; change: { role?: 'ADMIN' | 'MEMBER'; status?: 'ACTIVE' | 'DISABLED' } } | null>(null);
  const users = useQuery({ queryKey: ['users'], queryFn: () => http.get<{ items: AdminUser[] }>('/api/users'), enabled: me?.role === 'ADMIN' });
  const update = useMutation({
    mutationFn: ({ id, change }: { id: string; change: object }) => http.patch(`/api/users/${id}`, change),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      toast.success('User updated');
      setPending(null);
    },
  });
  if (me && me.role !== 'ADMIN') return <Navigate to="/" replace />;
  const all = users.data?.items ?? [];
  const list = all
    .filter((u) => role === 'all' || (role === 'DISABLED' ? u.status === 'DISABLED' : u.role === role))
    .filter((u) => !q || u.email.toLowerCase().includes(q.toLowerCase()) || (u.name ?? '').toLowerCase().includes(q.toLowerCase()));
  const totalBytes = all.reduce((a, u) => a + u.bytes, 0);
  const week = Date.now() - 7 * 86_400_000;
  const stats = [
    { label: 'Accounts', value: all.length, sub: `${plural(all.reduce((a, u) => a + u.buckets, 0), 'bucket', 'buckets')} between them` },
    { label: 'Administrators', value: all.filter((u) => u.role === 'ADMIN').length, sub: 'full access to every bucket' },
    { label: 'Signed in · 7 days', value: all.filter((u) => u.lastLoginAt && Date.parse(u.lastLoginAt) >= week).length, sub: 'session sign-ins' },
    { label: 'Disabled', value: all.filter((u) => u.status === 'DISABLED').length, sub: 'cannot sign in or use keys' },
  ];
  const describe = (p: NonNullable<typeof pending>) =>
    p.change.status === 'DISABLED'
      ? `${p.user.email} will be signed out everywhere and can no longer sign in or use API keys.`
      : p.change.status === 'ACTIVE'
        ? `${p.user.email} will be able to sign in again.`
        : p.change.role === 'ADMIN'
          ? `${p.user.email} will get full access to every bucket and administration.`
          : `${p.user.email} will lose administrator access.`;

  return (
    <>
      <PageHeader title="Users" description="Accounts, roles and how much each person stores. Disabling an account signs it out everywhere and revokes its API keys." />
      {users.data && (
        <Card className="mb-5 grid grid-cols-2 overflow-hidden md:grid-cols-4 md:divide-x md:divide-line">
          {stats.map((x, i) => (
            <div key={x.label} className={cx('px-5 py-4', i < 2 && 'max-md:border-b max-md:border-line', i % 2 === 0 && 'max-md:border-r max-md:border-line')}>
              <p className="text-[13px] text-fg-2">{x.label}</p>
              <p className="mt-1 text-[22px] leading-tight font-semibold tabular-nums">{x.value}</p>
              <p className="mt-0.5 truncate text-xs text-fg-3">{x.sub}</p>
            </div>
          ))}
        </Card>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" />
          <Input aria-label="Search users" placeholder="Search by name or email…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
        </div>
        <Segmented size="sm" label="Show" value={role} onChange={setRole} options={[{ value: 'all', label: 'Everyone' }, { value: 'ADMIN', label: 'Admins' }, { value: 'MEMBER', label: 'Members' }, { value: 'DISABLED', label: 'Disabled' }]} />
      </div>
      <Card className="overflow-hidden">
        {users.isLoading ? (
          <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : users.error ? (
          <div className="p-4"><ErrorNote error={users.error} /></div>
        ) : !list.length ? (
          <EmptyState icon={<Users />} title="No users match" />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[820px]">
              <thead className="border-b border-line">
                <tr><Th>User</Th><Th>Role</Th><Th>Status</Th><Th align="right">Buckets</Th><Th align="right">Storage</Th><Th>Last sign-in</Th><Th align="right"><span className="sr-only">Actions</span></Th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((u) => {
                  const self = u.id === me?.id;
                  return (
                    <tr key={u.id}>
                      <Td>
                        <span className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.name} email={u.email} size={30} />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{u.name ?? u.email.split('@')[0]}{self && <span className="ml-1.5 text-xs font-normal text-fg-3">(you)</span>}</span>
                            <span className="block truncate text-xs text-fg-2">{u.email}</span>
                          </span>
                        </span>
                      </Td>
                      <Td>{u.role === 'ADMIN' ? <Badge tone="info"><ShieldCheck className="size-3" /> Admin</Badge> : <Badge>Member</Badge>}</Td>
                      <Td>{u.status === 'ACTIVE' ? <Badge tone="good" icon>Active</Badge> : <Badge tone="bad" icon>Disabled</Badge>}</Td>
                      <Td align="right" className="tabular-nums">{u.buckets.toLocaleString()}</Td>
                      <Td align="right" className="tabular-nums">
                        <span className="inline-flex items-center gap-2.5">
                          <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-surface-2 lg:block" title={`${totalBytes ? Math.round((u.bytes / totalBytes) * 100) : 0}% of all stored data`}>
                            <span className="block h-full rounded-full bg-brand" style={{ width: `${totalBytes ? Math.max(2, (u.bytes / totalBytes) * 100) : 0}%` }} />
                          </span>
                          <span className="w-16">{formatBytes(u.bytes)}</span>
                        </span>
                      </Td>
                      <Td className="text-fg-2"><RelativeTime iso={u.lastLoginAt} /></Td>
                      <Td align="right">
                        {!self && (
                          <DropdownMenu trigger={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.email}`}><MoreHorizontal /></Button>}>
                            {u.role === 'MEMBER' ? (
                              <MenuItem onClick={() => setPending({ user: u, change: { role: 'ADMIN' } })}><ShieldCheck /> Make administrator</MenuItem>
                            ) : (
                              <MenuItem onClick={() => setPending({ user: u, change: { role: 'MEMBER' } })}><ShieldCheck /> Remove administrator</MenuItem>
                            )}
                            {u.status === 'ACTIVE' ? (
                              <MenuItem danger onClick={() => setPending({ user: u, change: { status: 'DISABLED' } })}><UserX /> Disable account</MenuItem>
                            ) : (
                              <MenuItem onClick={() => setPending({ user: u, change: { status: 'ACTIVE' } })}><UserCheck /> Enable account</MenuItem>
                            )}
                          </DropdownMenu>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => { if (!o) { setPending(null); update.reset(); } }}
        title={pending?.change.status === 'DISABLED' ? 'Disable account?' : pending?.change.status === 'ACTIVE' ? 'Enable account?' : 'Change role?'}
        description={pending ? describe(pending) : ''}
        confirmLabel={pending?.change.status === 'DISABLED' ? 'Disable' : 'Confirm'}
        tone={pending?.change.status === 'DISABLED' ? 'danger' : 'primary'}
        onConfirm={() => pending && update.mutate({ id: pending.user.id, change: pending.change })}
        busy={update.isPending}
        error={update.error ? <ErrorNote error={update.error} /> : null}
      />
    </>
  );
}
