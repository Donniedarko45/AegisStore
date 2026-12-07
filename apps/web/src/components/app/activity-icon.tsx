import { Activity, Download, Eye, FlaskConical, FolderPlus, HardDrive, KeyRound, Link2, RotateCcw, ShieldAlert, ShieldCheck, ThermometerSun, Trash2, Upload, UserRound, Wrench, type LucideIcon } from 'lucide-react';
import { cx } from '../../lib/format';

/** Icon + colour for an audit action. Colours are inline (not composed class names) so they survive Tailwind's scan. */
export function activityStyle(a: string): { icon: LucideIcon; color: string } {
  if (a.includes('integrity') || a.includes('mismatch') || a.startsWith('security.alert') || a.includes('offline') || a.includes('failed')) return { icon: ShieldAlert, color: 'var(--bad)' };
  if (a.startsWith('security')) return { icon: ShieldCheck, color: 'var(--good)' };
  if (a.includes('restore') || a.includes('recover')) return { icon: RotateCcw, color: 'var(--good)' };
  if (a.startsWith('replica') || a.includes('repair')) return { icon: Wrench, color: 'var(--good)' };
  if (a.includes('upload') || a.startsWith('multipart')) return { icon: Upload, color: 'var(--series-1)' };
  if (a.includes('preview')) return { icon: Eye, color: 'var(--kind-image)' };
  if (a.includes('download')) return { icon: Download, color: 'var(--series-3)' };
  if (a.includes('delete') || a.includes('purge')) return { icon: Trash2, color: 'var(--series-2)' };
  if (a.includes('class')) return { icon: ThermometerSun, color: 'var(--warn)' };
  if (a.startsWith('node')) return { icon: HardDrive, color: a.includes('online') || a.includes('registered') ? 'var(--good)' : 'var(--warn)' };
  if (a.startsWith('simulation')) return { icon: FlaskConical, color: 'var(--kind-video)' };
  if (a.startsWith('share')) return { icon: Link2, color: 'var(--kind-text)' };
  if (a.startsWith('bucket') || a.startsWith('grant')) return { icon: FolderPlus, color: 'var(--series-4)' };
  if (a.startsWith('apikey')) return { icon: KeyRound, color: 'var(--kind-image)' };
  if (a.startsWith('auth') || a.startsWith('user')) return { icon: UserRound, color: 'var(--fg-2)' };
  return { icon: Activity, color: 'var(--fg-2)' };
}

export function ActivityIcon({ action, size = 32, className }: { action: string; size?: number; className?: string }) {
  const { icon: Icon, color } = activityStyle(action);
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center rounded-full', className)}
      style={{ width: size, height: size, color, background: `color-mix(in oklab, ${color} 13%, transparent)` }}
    >
      <Icon style={{ width: size / 2, height: size / 2 }} />
    </span>
  );
}
