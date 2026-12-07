import { Archive, Database, File, FileSpreadsheet, FileText, Film, Image as ImageIcon, ScrollText, type LucideIcon } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { objectUrl } from '../../lib/api';
import { bucketHue, extOf, KIND_LABEL, kindColor, kindOf, type ContentKind } from '../../lib/file-kind';
import { cx, formatBytes } from '../../lib/format';
import { Tip } from '../ui/overlays';

const KIND_ICON: Record<ContentKind, LucideIcon> = {
  image: ImageIcon,
  video: Film,
  document: FileText,
  data: FileSpreadsheet,
  text: ScrollText,
  archive: Archive,
  other: File,
};

/** Coloured type tile: the family's hue at low opacity behind its icon. */
export function FileGlyph({ kind, size = 28, className }: { kind: ContentKind; size?: number; className?: string }) {
  const Icon = KIND_ICON[kind];
  const c = kindColor(kind);
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center rounded-[7px]', className)}
      style={{ width: size, height: size, color: c, background: `color-mix(in oklab, ${c} 13%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${c} 22%, transparent)` }}
    >
      <Icon style={{ width: Math.round(size * 0.52), height: Math.round(size * 0.52) }} strokeWidth={1.9} />
    </span>
  );
}

/** Small preview for list rows and gallery cards: the image itself where cheap, otherwise the type tile. */
export function FileThumb({
  bucket,
  objectKey,
  contentType,
  size: bytes,
  box = 28,
  className,
  rounded = 'rounded-[7px]',
}: {
  bucket: string;
  objectKey: string;
  contentType: string;
  size: number;
  box?: number | 'fill';
  className?: string;
  rounded?: string;
}) {
  const [failed, setFailed] = useState(false);
  const kind = kindOf(contentType, objectKey);
  const isRaster = contentType.startsWith('image/') && contentType !== 'image/svg+xml' && bytes <= 3 * 1024 * 1024;
  const style: CSSProperties | undefined = box === 'fill' ? undefined : { width: box, height: box };
  if (isRaster && !failed) {
    return (
      <span className={cx('relative block shrink-0 overflow-hidden bg-surface-2 shadow-[inset_0_0_0_1px_var(--border)]', rounded, box === 'fill' && 'size-full', className)} style={style}>
        <img
          src={`${objectUrl(bucket, objectKey)}&preview=1`}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      </span>
    );
  }
  if (box === 'fill') {
    const ext = extOf(objectKey);
    const c = kindColor(kind);
    return (
      <span className={cx('flex size-full flex-col items-center justify-center gap-2', rounded, className)} style={{ background: `color-mix(in oklab, ${c} 8%, var(--surface))` }}>
        <FileGlyph kind={kind} size={44} />
        {ext && <span className="font-mono text-[11px] font-medium tracking-wide text-fg-2 uppercase">.{ext}</span>}
      </span>
    );
  }
  return <FileGlyph kind={kind} size={box} className={className} />;
}

/** Bucket identity tile: a stable hue derived from the name, so a bucket is recognisable at a glance. */
export function BucketTile({ name, size = 36, locked }: { name: string; size?: number; locked?: boolean }) {
  const h = bucketHue(name);
  return (
    <span
      aria-hidden
      className="relative grid shrink-0 place-items-center rounded-[10px] text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.12)]"
      style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${h} 78% 60%), hsl(${(h + 28) % 360} 72% 46%))` }}
    >
      <Database style={{ width: size * 0.46, height: size * 0.46 }} strokeWidth={2} />
      {locked && <span className="absolute -right-1 -bottom-1 size-3 rounded-full bg-bad shadow-[0_0_0_2px_var(--surface)]" />}
    </span>
  );
}

const pct = (part: number, total: number) => {
  const p = (part / total) * 100;
  return p < 1 ? '<1%' : `${Math.round(p)}%`;
};

/** Stacked "what's inside" bar: one segment per content family, 2px surface gaps, labelled in the legend. */
export function MixBar({ mix, className, height = 6 }: { mix: { kind: ContentKind; bytes: number }[]; className?: string; height?: number }) {
  const total = mix.reduce((a, m) => a + m.bytes, 0);
  if (!total) return <div className={cx('rounded-full bg-surface-2', className)} style={{ height }} />;
  const shown = mix.filter((m) => m.bytes / total >= 0.004);
  return (
    <div className={cx('flex gap-[2px] overflow-hidden rounded-full', className)} style={{ height }} role="img" aria-label={mix.map((m) => `${KIND_LABEL[m.kind]} ${pct(m.bytes, total)}`).join(', ')}>
      {shown.map((m) => (
        <Tip key={m.kind} content={`${KIND_LABEL[m.kind]} · ${formatBytes(m.bytes)} (${pct(m.bytes, total)})`}>
          <span className="h-full min-w-[3px] first:rounded-l-full last:rounded-r-full" style={{ flexGrow: m.bytes, background: kindColor(m.kind) }} />
        </Tip>
      ))}
    </div>
  );
}

export function MixLegend({ mix, max = 3, className }: { mix: { kind: ContentKind; bytes: number }[]; max?: number; className?: string }) {
  const total = mix.reduce((a, m) => a + m.bytes, 0);
  if (!total) return <p className={cx('text-xs text-fg-3', className)}>Empty</p>;
  const top = mix.slice(0, max);
  const rest = mix.length - top.length;
  return (
    <ul className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-2', className)}>
      {top.map((m) => (
        <li key={m.kind} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-[3px]" style={{ background: kindColor(m.kind) }} />
          {KIND_LABEL[m.kind]}
          <span className="text-fg-3 tabular-nums">{pct(m.bytes, total)}</span>
        </li>
      ))}
      {rest > 0 && <li className="text-fg-3">+{rest} more</li>}
    </ul>
  );
}
