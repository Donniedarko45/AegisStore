import { useQuery } from '@tanstack/react-query';
import { EyeOff, Maximize2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { objectUrl } from '../../lib/api';
import { previewMode } from '../../lib/file-kind';
import { cx, formatBytes } from '../../lib/format';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/primitives';

const previewUrl = (bucket: string, key: string, versionId?: string) => `${objectUrl(bucket, key, versionId)}&preview=1`;

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Preview failed (${res.status})`);
  return res.text();
}

// ----------------------------------------------------------------------------------------- CSV
/** RFC 4180-ish: quoted fields, doubled quotes, commas/newlines inside quotes. Stops after `maxRows`. */
export function parseCsv(text: string, maxRows = 200, sep = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      if (rows.length >= maxRows) return rows;
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function CsvTable({ text, compact, sep }: { text: string; compact?: boolean; sep: string }) {
  const rows = useMemo(() => parseCsv(text, compact ? 8 : 200, sep), [text, compact, sep]);
  const [head, ...body] = rows;
  const numeric = (head ?? []).map((_, i) => body.length > 0 && body.every((r) => r[i] === undefined || r[i] === '' || /^-?[\d,.]+%?$/.test(r[i]!)));
  if (!head) return <p className="p-4 text-[13px] text-fg-2">Empty file.</p>;
  return (
    <div className={cx('overflow-auto', compact ? 'max-h-60' : 'max-h-[60vh]')}>
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 z-[1] bg-surface-2">
          <tr>
            <th className="w-8 px-2 py-1.5 text-right font-mono text-[11px] font-normal text-fg-3">#</th>
            {head.map((h, i) => (
              <th key={i} className={cx('px-3 py-1.5 font-medium whitespace-nowrap', numeric[i] ? 'text-right' : 'text-left')}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {body.map((r, ri) => (
            <tr key={ri} className="hover:bg-surface-2/60">
              <td className="px-2 py-1.5 text-right font-mono text-[11px] text-fg-3">{ri + 1}</td>
              {head.map((_, ci) => (
                <td key={ci} className={cx('max-w-[240px] truncate px-3 py-1.5 whitespace-nowrap', numeric[ci] ? 'text-right tabular-nums' : 'text-left')}>{r[ci] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- JSON
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function highlightJson(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index));
    if (m[1]) {
      out.push(
        <span key={i++} className={m[2] ? 'text-[var(--kind-image)]' : 'text-[var(--kind-data)]'}>
          {m[1]}
        </span>,
      );
      if (m[2]) out.push(m[2]);
    } else if (m[3]) out.push(<span key={i++} className="text-[var(--kind-document)]">{m[3]}</span>);
    else if (m[4]) out.push(<span key={i++} className="text-[var(--kind-text)]">{m[4]}</span>);
    last = TOKEN.lastIndex;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

function JsonView({ text, compact }: { text: string; compact?: boolean }) {
  const pretty = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // JSON Lines: pretty-print line by line
      const lines = text.split('\n').filter(Boolean).slice(0, 200);
      try {
        return lines.map((l) => JSON.stringify(JSON.parse(l))).join('\n');
      } catch {
        return text;
      }
    }
  }, [text]);
  const shown = compact ? pretty.split('\n').slice(0, 14).join('\n') : pretty.slice(0, 200_000);
  return <pre className={cx('overflow-auto p-4 font-mono text-[12px] leading-relaxed', compact ? 'max-h-60' : 'max-h-[60vh]')}>{highlightJson(shown)}</pre>;
}

// ------------------------------------------------------------------------------------ Markdown
/** Deliberately small renderer (headings, lists, quotes, code, bold, inline code) that builds React nodes, never HTML. */
function inline(s: string): ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
      <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.9em]">{part.slice(1, -1)}</code>
    ) : part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

function MarkdownView({ text, compact }: { text: string; compact?: boolean }) {
  const blocks = useMemo(() => {
    const out: ReactNode[] = [];
    const lines = text.split('\n');
    let i = 0;
    let k = 0;
    while (i < lines.length && (!compact || out.length < 8)) {
      const l = lines[i]!;
      if (l.startsWith('```')) {
        const code: string[] = [];
        i++;
        while (i < lines.length && !lines[i]!.startsWith('```')) code.push(lines[i++]!);
        i++;
        out.push(<pre key={k++} className="overflow-auto rounded-md bg-surface-2 p-3 font-mono text-[12px]">{code.join('\n')}</pre>);
        continue;
      }
      const h = /^(#{1,4})\s+(.*)/.exec(l);
      if (h) {
        const size = ['text-xl', 'text-lg', 'text-base', 'text-sm'][h[1]!.length - 1];
        out.push(<p key={k++} className={cx('font-semibold tracking-tight', size, out.length && 'pt-2')}>{inline(h[2]!)}</p>);
        i++;
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s+/, ''));
        out.push(
          <ul key={k++} className="list-disc space-y-1 pl-5">
            {items.map((t, j) => <li key={j}>{inline(t)}</li>)}
          </ul>,
        );
        continue;
      }
      if (l.startsWith('>')) {
        out.push(<blockquote key={k++} className="border-l-2 border-line pl-3 text-fg-2">{inline(l.replace(/^>\s?/, ''))}</blockquote>);
        i++;
        continue;
      }
      if (l.trim()) {
        const para: string[] = [];
        while (i < lines.length && lines[i]!.trim() && !/^(#|```|>|\s*([-*]|\d+\.)\s)/.test(lines[i]!)) para.push(lines[i++]!);
        out.push(<p key={k++}>{inline(para.join(' '))}</p>);
        continue;
      }
      i++;
    }
    return out;
  }, [text, compact]);
  return <div className={cx('space-y-3 overflow-auto p-5 text-[13.5px] leading-relaxed', compact ? 'max-h-60' : 'max-h-[60vh]')}>{blocks}</div>;
}

// ---------------------------------------------------------------------------------------- text
function TextView({ text, compact, log }: { text: string; compact?: boolean; log?: boolean }) {
  const lines = useMemo(() => text.split('\n').slice(0, compact ? 12 : 2000), [text, compact]);
  const level = (l: string) => (/\b(ERROR|FATAL|CRIT)/.test(l) ? 'text-bad-text' : /\bWARN/.test(l) ? 'text-warn-text' : '');
  return (
    <div className={cx('overflow-auto py-3 font-mono text-[12px] leading-[1.65]', compact ? 'max-h-60' : 'max-h-[60vh]')}>
      {lines.map((l, i) => (
        <div key={i} className="flex">
          <span className="w-11 shrink-0 pr-3 text-right text-fg-3 select-none">{i + 1}</span>
          <span className={cx('pr-4 whitespace-pre', log && level(l))}>{l || ' '}</span>
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------------------------------- PDF
function PdfView({ url, compact }: { url: string; compact?: boolean }) {
  // the download carries `content-disposition: attachment`, so frame a same-type blob instead
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let revoked = false;
    let u: string | null = null;
    fetch(url, { credentials: 'include' })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        if (revoked) return;
        u = URL.createObjectURL(new Blob([b], { type: 'application/pdf' }));
        setSrc(u);
      })
      .catch(() => setErr(true));
    return () => {
      revoked = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [url]);
  if (err) return <p className="p-4 text-[13px] text-fg-2">Could not load the PDF.</p>;
  if (!src) return <Skeleton className={cx('m-3', compact ? 'h-56' : 'h-[60vh]')} />;
  return <iframe title="PDF preview" src={`${src}#navpanes=0&view=FitH`} className={cx('w-full bg-white', compact ? 'h-64' : 'h-[64vh]')} />;
}

// ---------------------------------------------------------------------------------------- pane
export function FilePreview({
  bucket,
  objectKey,
  contentType,
  size,
  versionId,
  compact,
  onExpand,
}: {
  bucket: string;
  objectKey: string;
  contentType: string;
  size: number;
  versionId?: string;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const mode = previewMode(contentType, objectKey, size);
  const url = previewUrl(bucket, objectKey, versionId);
  const textual = mode === 'text' || mode === 'json' || mode === 'markdown' || mode === 'table';
  const text = useQuery({ queryKey: ['preview', bucket, objectKey, versionId], queryFn: () => fetchText(url), enabled: textual, staleTime: 60_000 });
  const [mediaFailed, setMediaFailed] = useState(false);
  useEffect(() => setMediaFailed(false), [url]);

  if (!mode) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-surface-2/60 p-4 text-[13px] text-fg-2">
        <EyeOff className="size-4 shrink-0" />
        <span>No in-browser preview for {contentType === 'image/svg+xml' ? 'SVG (it can carry scripts)' : contentType} · {formatBytes(size)}. Download it to open.</span>
      </div>
    );
  }

  let body: ReactNode;
  if ((mode === 'image' || mode === 'video') && mediaFailed) {
    body = (
      <div className="flex items-center gap-3 p-4 text-[13px] text-fg-2">
        <EyeOff className="size-4 shrink-0" />
        <span>Your browser can’t decode this {mode === 'image' ? 'image' : 'media file'}. The stored bytes are intact (SHA-256 verified); download it to open it locally.</span>
      </div>
    );
  } else if (mode === 'image') {
    body = (
      <div className={cx('grid place-items-center bg-[conic-gradient(var(--surface-2)_25%,transparent_0_50%,var(--surface-2)_0_75%,transparent_0)] bg-[length:16px_16px] p-3', compact ? 'max-h-72' : 'min-h-64')}>
        <img src={url} alt={objectKey.split('/').pop()} onError={() => setMediaFailed(true)} className={cx('max-w-full rounded object-contain shadow-sm', compact ? 'max-h-64' : 'max-h-[62vh]')} />
      </div>
    );
  } else if (mode === 'video') {
    body = <video src={url} controls preload="metadata" onError={() => setMediaFailed(true)} className={cx('w-full bg-black', compact ? 'max-h-64' : 'max-h-[62vh]')} />;
  } else if (mode === 'pdf') {
    body = <PdfView url={url} compact={compact} />;
  } else if (text.isLoading) {
    body = <Skeleton className="m-3 h-40" />;
  } else if (text.error || text.data === undefined) {
    body = <p className="p-4 text-[13px] text-fg-2">Could not load a preview.</p>;
  } else if (mode === 'table') {
    body = <CsvTable text={text.data} compact={compact} sep={objectKey.toLowerCase().endsWith('.tsv') ? '\t' : ','} />;
  } else if (mode === 'json') {
    body = <JsonView text={text.data} compact={compact} />;
  } else if (mode === 'markdown') {
    body = <MarkdownView text={text.data} compact={compact} />;
  } else {
    body = <TextView text={text.data} compact={compact} log={/\.log$/i.test(objectKey)} />;
  }

  return (
    <div className="overflow-hidden rounded-lg bg-surface shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <span className="text-xs font-medium text-fg-2">Preview{mode === 'table' ? ' · first rows' : textual && compact ? ' · beginning of file' : ''}</span>
        {compact && onExpand && (
          <Button size="sm" variant="ghost" onClick={onExpand}>
            <Maximize2 /> Expand
          </Button>
        )}
      </div>
      {body}
    </div>
  );
}

export const canPreview = (contentType: string, key: string, size: number) => previewMode(contentType, key, size) !== null;
