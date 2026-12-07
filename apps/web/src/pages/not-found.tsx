import { Compass, Database, LayoutDashboard } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonStyles } from '../components/ui/button';

export function NotFound() {
  return (
    <div className="relative mx-auto flex max-w-lg flex-col items-center py-20 text-center">
      <div aria-hidden className="dot-grid absolute inset-x-0 top-0 h-64 opacity-60 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]" />
      <div className="relative grid size-20 place-items-center rounded-[22px] bg-brand-soft text-brand-text shadow-[inset_0_0_0_1px_var(--border)]">
        <Compass className="size-9 [animation:spin-slow_24s_linear_infinite]" strokeWidth={1.6} />
      </div>
      <p className="relative mt-6 font-mono text-sm text-fg-3">404 · no object at this key</p>
      <h1 className="relative mt-2 text-[28px] font-semibold tracking-[-0.03em]">This page could not be found</h1>
      <p className="relative mt-2 max-w-sm text-sm text-fg-2">The link may be broken, or the bucket it pointed to was deleted. Nothing is lost: every replica is still where the hash ring put it.</p>
      <div className="relative mt-7 flex flex-wrap justify-center gap-2">
        <Link to="/" className={buttonStyles({ variant: 'primary', size: 'lg' })}>
          <LayoutDashboard /> Back to overview
        </Link>
        <Link to="/buckets" className={buttonStyles({ size: 'lg' })}>
          <Database /> Browse buckets
        </Link>
      </div>
    </div>
  );
}
