import { cx } from '../../lib/format';

/**
 * The AegisStore mark: three arcs are the replica nodes on the consistent hash ring, the square at the
 * centre is the object they hold. Flat colours from the theme, so it inverts cleanly in dark mode.
 *  - `tile` (default): ink tile, used for the app icon, sidebar and favicon
 *  - `bare`: the ring alone, for places that already have a surface behind them
 */
export function LogoMark({ size = 28, variant = 'tile', className, ink = 'var(--fg)', paper = 'var(--bg)', accent = 'var(--brand)' }: { size?: number; variant?: 'tile' | 'bare'; className?: string; ink?: string; paper?: string; accent?: string }) {
  if (variant === 'bare') {
    return (
      <svg viewBox="0 0 32 32" width={size} height={size} className={cx('shrink-0', className)} aria-hidden>
        <g fill="none" stroke={ink} strokeWidth={4.4}>
          <path d="M16 4.8A11.2 11.2 0 0 1 27.03 17.94" />
          <path d="M25.7 21.6A11.2 11.2 0 0 1 8.8 24.58" />
          <path d="M6.3 21.6A11.2 11.2 0 0 1 12.17 5.48" />
        </g>
        <rect x={12.4} y={12.4} width={7.2} height={7.2} rx={1.45} fill={accent} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={cx('shrink-0', className)} aria-hidden>
      <rect width={32} height={32} rx={8.5} fill={ink} />
      <g fill="none" stroke={paper} strokeWidth={3.6}>
        <path d="M16.16 6.7A9.3 9.3 0 0 1 25.19 17.45" />
        <path d="M23.97 20.79A9.3 9.3 0 0 1 10.15 23.23" />
        <path d="M7.87 20.51A9.3 9.3 0 0 1 12.67 7.32" />
      </g>
      <rect x={13.1} y={13.1} width={5.8} height={5.8} rx={1.2} fill={accent} />
    </svg>
  );
}
