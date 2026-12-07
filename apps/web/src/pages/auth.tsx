import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Fingerprint, HardDrive, RotateCcw, ShieldCheck, Wrench } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Logo } from '../components/app/shell';
import { Button } from '../components/ui/button';
import { ErrorNote, Field, Input } from '../components/ui/primitives';
import { http, type UserDto } from '../lib/api';
import { useMe } from '../lib/queries';

const FEATURES = [
  { icon: HardDrive, title: 'Replicated across nodes', text: 'A consistent hash ring places every file on more than one machine.' },
  { icon: Wrench, title: 'Heals itself', text: 'Lost or corrupt copies are rebuilt automatically, before you notice.' },
  { icon: RotateCcw, title: 'Recovers from ransomware', text: 'Attacks are detected in seconds and undone in one click.' },
];

/** Decorative: the hash ring with three storage nodes and the shield at its centre. */
function RingArt() {
  const ticks = Array.from({ length: 96 }, (_, i) => i);
  const colors = ['#5b8cff', '#ff8a5b', '#2fd39a'];
  // deterministic "virtual node" colouring so the ring looks the same on every render
  const owner = (i: number) => (i * 7 + ((i * i) % 5)) % 3;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[360px]" aria-hidden>
      <div className="absolute inset-[12%] rounded-full bg-[radial-gradient(circle,rgb(91_124_255/0.35),transparent_65%)] blur-2xl" />
      <svg viewBox="0 0 200 200" className="animate-spin-slow absolute inset-0 size-full [animation:spin-slow_90s_linear_infinite]">
        {ticks.map((i) => {
          const a = (i / ticks.length) * Math.PI * 2;
          const r1 = 78, r2 = 90;
          return (
            <line key={i} x1={100 + r1 * Math.sin(a)} y1={100 - r1 * Math.cos(a)} x2={100 + r2 * Math.sin(a)} y2={100 - r2 * Math.cos(a)} stroke={colors[owner(i)]} strokeWidth={2.4} strokeLinecap="round" opacity={0.9} />
          );
        })}
        <circle cx="100" cy="100" r="70" fill="none" stroke="rgb(255 255 255 / 0.08)" strokeDasharray="2 4" />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="animate-float grid size-20 place-items-center rounded-[22px] bg-gradient-to-br from-[#3b6bff] to-[#16b6d8] shadow-[0_20px_60px_-10px_rgb(59_107_255/0.6),inset_0_1px_0_rgb(255_255_255/0.3)] [animation:float-slow_6s_ease-in-out_infinite]">
          <ShieldCheck className="size-10 text-white" strokeWidth={2} />
        </div>
      </div>
      {[
        { name: 'storage-node-1', pos: 'top-[6%] left-[-4%]', c: colors[0] },
        { name: 'storage-node-2', pos: 'top-[46%] right-[-10%]', c: colors[1] },
        { name: 'storage-node-3', pos: 'bottom-[4%] left-[6%]', c: colors[2] },
      ].map((n, i) => (
        <div
          key={n.name}
          className={`absolute ${n.pos} flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11.5px] font-medium text-white/85 backdrop-blur-md`}
          style={{ animation: `float-slow ${5 + i}s ease-in-out ${i * 0.7}s infinite` }}
        >
          <span className="relative flex size-2">
            <span className="absolute inset-0 animate-[pulse-ring_2s_var(--ease-out)_infinite] rounded-full" style={{ background: n.c }} />
            <span className="relative size-2 rounded-full" style={{ background: n.c }} />
          </span>
          {n.name}
        </div>
      ))}
    </div>
  );
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const isLogin = mode === 'login';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const me = useMe().data;
  if (me) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await http.post<{ user: UserDto }>(`/api/auth/${mode}`, isLogin ? { email, password } : { email, password, name: name.trim() || undefined });
      qc.setQueryData(['me'], res.user);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="relative flex flex-col px-6 py-8 sm:px-12">
        <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
          <Logo size={30} />
          <span className="text-[15px]">AegisStore</span>
        </Link>
        <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-12">
          <span className="mb-5 inline-flex w-fit items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand-text">
            <Fingerprint className="size-3.5" /> Self-healing object storage
          </span>
          <h1 className="text-[32px] leading-[1.1] font-semibold tracking-[-0.035em]">{isLogin ? 'Welcome back' : 'Create your account'}</h1>
          <p className="mt-2.5 text-[15px] text-fg-2">{isLogin ? 'Sign in to your storage cluster.' : 'Store files across replicated, verified, self-healing nodes.'}</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            {!isLogin && (
              <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Ada Lovelace" maxLength={100} className="h-10" />}</Field>
            )}
            <Field label="Email">
              {(id) => <Input id={id} type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@company.com" className="h-10" />}
            </Field>
            <Field label="Password" hint={isLogin ? undefined : 'At least 8 characters.'}>
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  required
                  minLength={isLogin ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  placeholder="••••••••"
                  className="h-10"
                />
              )}
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-2 w-full">
              {isLogin ? 'Sign in' : 'Create account'} <ArrowRight />
            </Button>
          </form>
          <p className="mt-6 text-center text-[13px] text-fg-2">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <Link to={isLogin ? '/register' : '/login'} state={{ from }} className="font-medium text-fg underline-offset-4 hover:underline">
              {isLogin ? 'Create one' : 'Sign in'}
            </Link>
          </p>
        </div>
        <p className="text-center text-xs text-fg-3 sm:text-left">Every file SHA-256 verified · replicated · protected against ransomware</p>
      </div>

      <aside className="relative hidden overflow-hidden bg-[#070b1a] text-white lg:flex lg:flex-col lg:justify-center">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(70%_60%_at_70%_20%,rgb(59_91_255/0.35),transparent_70%),radial-gradient(60%_50%_at_10%_100%,rgb(22_182_216/0.22),transparent_70%)]" />
        <div aria-hidden className="absolute inset-0 [background-image:radial-gradient(rgb(255_255_255/0.07)_1px,transparent_1px)] [background-size:24px_24px] [mask-image:radial-gradient(ellipse_at_center,black_35%,transparent_80%)]" />
        <div className="relative mx-auto w-full max-w-[520px] px-12 py-16">
          <RingArt />
          <h2 className="mt-14 text-[30px] leading-[1.15] font-semibold tracking-[-0.03em]">Your files on many machines. Never lost, never silently corrupted.</h2>
          <ul className="mt-8 grid gap-5">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.06]">
                  <f.icon className="size-4 text-[#8ea4ff]" />
                </span>
                <span>
                  <span className="block text-sm font-medium text-white">{f.title}</span>
                  <span className="block text-[13px] text-white/60">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
