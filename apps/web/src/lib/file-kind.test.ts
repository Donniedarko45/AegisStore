import { describe, expect, it } from 'vitest';
import { parseCsv } from '../components/app/file-preview';
import { bucketHue, kindOf, previewMode } from './file-kind';

describe('kindOf', () => {
  it('uses the content type first', () => {
    expect(kindOf('image/png', 'a/b.bin')).toBe('image');
    expect(kindOf('video/mp4', 'x')).toBe('video');
    expect(kindOf('application/pdf', 'x')).toBe('document');
    expect(kindOf('text/csv', 'x')).toBe('data');
    expect(kindOf('application/x-ipynb+json', 'x')).toBe('data');
    expect(kindOf('application/gzip', 'x')).toBe('archive');
  });
  it('falls back to the extension for generic types', () => {
    expect(kindOf('application/octet-stream', 'ios/App-2.4.0.ipa')).toBe('archive');
    expect(kindOf('application/octet-stream', 'models/resnet.pt')).toBe('data');
    expect(kindOf('text/plain', 'logs/api.log')).toBe('text');
    expect(kindOf('application/octet-stream', 'blob')).toBe('other');
  });
});

describe('previewMode', () => {
  it('never renders SVG from object bytes', () => {
    expect(previewMode('image/svg+xml', 'logo.svg', 200)).toBeNull();
  });
  it('picks a viewer by type and size', () => {
    expect(previewMode('image/png', 'a.png', 1000)).toBe('image');
    expect(previewMode('text/csv', 'a.csv', 1000)).toBe('table');
    expect(previewMode('application/json', 'a.json', 1000)).toBe('json');
    expect(previewMode('text/markdown', 'README.md', 1000)).toBe('markdown');
    expect(previewMode('text/plain', 'a.log', 1000)).toBe('text');
    expect(previewMode('text/plain', 'big.log', 5 * 1024 * 1024)).toBeNull();
    expect(previewMode('application/zip', 'a.zip', 10)).toBeNull();
  });
});

describe('parseCsv', () => {
  it('handles quotes, escaped quotes and embedded separators', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', '2'],
    ]);
  });
  it('stops at maxRows and accepts CRLF', () => {
    expect(parseCsv('h\r\n1\r\n2\r\n3\r\n', 2)).toEqual([['h'], ['1']]);
  });
});

describe('bucketHue', () => {
  it('is stable for a name', () => {
    expect(bucketHue('finance-reports')).toBe(bucketHue('finance-reports'));
  });
});
