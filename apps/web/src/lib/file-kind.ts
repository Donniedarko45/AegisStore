import type { ContentKind } from '@aegis/shared/web';

export type { ContentKind };

const EXT: Record<string, ContentKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', heic: 'image', bmp: 'image', ico: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', mp3: 'video', wav: 'video', m4a: 'video', ogg: 'video',
  pdf: 'document', doc: 'document', docx: 'document', xls: 'document', xlsx: 'document', ppt: 'document', pptx: 'document', rtf: 'document', key: 'document',
  csv: 'data', tsv: 'data', json: 'data', ndjson: 'data', jsonl: 'data', parquet: 'data', ipynb: 'data', sqlite: 'data', avro: 'data', npy: 'data', npz: 'data', h5: 'data', pt: 'data', onnx: 'data', safetensors: 'data', ckpt: 'data',
  txt: 'text', md: 'text', log: 'text', yml: 'text', yaml: 'text', xml: 'text', html: 'text', css: 'text', js: 'text', ts: 'text', py: 'text', sh: 'text', toml: 'text', ini: 'text', conf: 'text',
  zip: 'archive', gz: 'archive', tgz: 'archive', tar: 'archive', '7z': 'archive', rar: 'archive', apk: 'archive', ipa: 'archive', dmg: 'archive', exe: 'archive', bz2: 'archive', xz: 'archive',
};

export const extOf = (key: string) => {
  const base = key.split('/').pop() ?? key;
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
};

/** Coarse content family; mirrors CONTENT_KIND_SQL in the API, with the file extension as a fallback. */
export function kindOf(contentType: string | undefined, key: string): ContentKind {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('video/') || ct.startsWith('audio/')) return 'video';
  if (ct === 'application/pdf' || ct.includes('officedocument') || ct.startsWith('application/vnd.ms-') || ct === 'application/msword') return 'document';
  if (ct === 'text/csv' || ct === 'application/json' || ct.endsWith('+json') || ct.includes('parquet') || ct === 'application/x-ndjson') return 'data';
  if (ct.startsWith('text/') && ct !== 'text/plain') return EXT[extOf(key)] ?? 'text';
  if (ct.includes('zip') || ct.includes('tar') || ct.includes('gzip') || ct.includes('7z') || ct.includes('package-archive')) return 'archive';
  return EXT[extOf(key)] ?? (ct === 'text/plain' ? 'text' : 'other');
}

export const KIND_LABEL: Record<ContentKind, string> = {
  image: 'Images',
  video: 'Media',
  document: 'Documents',
  data: 'Data',
  text: 'Text & logs',
  archive: 'Archives',
  other: 'Other',
};

export const kindColor = (k: ContentKind) => `var(--kind-${k})`;

/** What the in-console preview can show for an object. */
export function previewMode(contentType: string, key: string, size: number): 'image' | 'text' | 'table' | 'json' | 'markdown' | 'video' | 'pdf' | null {
  const ct = contentType.toLowerCase();
  const ext = extOf(key);
  // SVG can carry script: never rendered from object bytes, only listed
  if (ct.startsWith('image/') && ct !== 'image/svg+xml') return size <= 25 * 1024 * 1024 ? 'image' : null;
  if (ct.startsWith('video/')) return 'video';
  if (ct === 'application/pdf') return 'pdf';
  if (size > 2 * 1024 * 1024) return null;
  if (ct === 'text/csv' || ext === 'csv' || ext === 'tsv') return 'table';
  if (ct === 'application/json' || ext === 'json' || ext === 'ipynb' || ext === 'jsonl' || ext === 'ndjson') return 'json';
  if (ct === 'text/markdown' || ext === 'md') return 'markdown';
  if (ct.startsWith('text/') || EXT[ext] === 'text') return 'text';
  return null;
}

/** Stable identity hue for a bucket name (used for its tile, never for status). */
export function bucketHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  const hues = [222, 262, 192, 160, 28, 330, 45, 200, 280, 12];
  return hues[h % hues.length]!;
}
