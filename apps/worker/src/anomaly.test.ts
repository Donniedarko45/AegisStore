import { describe, expect, it } from 'vitest';
import { attackStartFor, evaluate, isDestructive, type WindowStats } from './jobs/anomaly';

const cfg = { deleteBurstPerMin: 50, deleteSharePct: 30, overwriteBurstPerMin: 50, entropyShifts: 5, extensionChurn: 10, protectDays: 30 };
const quiet: WindowStats = { deletes60s: 0, deletes10m: 0, overwrites60s: 0, entropyShifts: 0, suspiciousKeys: 0, liveObjects: 500, lastMinuteOps: 2, baselineMean: 2, baselineStd: 1 };

describe('anomaly evaluation', () => {
  it('normal activity raises nothing', () => {
    expect(evaluate(quiet, cfg).severity).toBeNull();
  });

  it('a routine sync job overwriting files is only MEDIUM', () => {
    const r = evaluate({ ...quiet, overwrites60s: 80, lastMinuteOps: 80, baselineMean: 70, baselineStd: 10 }, cfg);
    expect(r.severity).toBe('MEDIUM');
    expect(r.kind).toBe('ANOMALY');
  });

  it('encrypting files in place is RANSOMWARE, and corroborating signals escalate it', () => {
    const one = evaluate({ ...quiet, entropyShifts: 8 }, cfg);
    expect(one.severity).toBe('HIGH');
    expect(one.kind).toBe('RANSOMWARE');
    const two = evaluate({ ...quiet, entropyShifts: 8, suspiciousKeys: 12 }, cfg);
    expect(two.severity).toBe('CRITICAL');
  });

  it('deleting a third of a small bucket is a MASS_DELETE even below the per-minute burst', () => {
    const r = evaluate({ ...quiet, deletes10m: 12, deletes60s: 12, liveObjects: 20 }, cfg);
    expect(r.kind).toBe('MASS_DELETE');
    expect(r.severity).toBe('HIGH');
  });

  it('a few deletes in a large bucket are fine', () => {
    expect(evaluate({ ...quiet, deletes10m: 12, deletes60s: 3, liveObjects: 1000 }, cfg).severity).toBeNull();
  });

  it('a sudden burst far above the actor baseline is a rate anomaly', () => {
    const r = evaluate({ ...quiet, lastMinuteOps: 45, baselineMean: 1, baselineStd: 1 }, cfg);
    expect(r.signals.some((s) => s.signal === 'RATE_ANOMALY')).toBe(true);
    expect(r.severity).toBe('MEDIUM');
  });
});

describe('attack start', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, s));

  it('a new incident starts at the first destructive action, else at the first request', () => {
    expect(attackStartFor(null, { firstSuspicious: t(30), firstSeen: t(0) })).toEqual(t(30));
    expect(attackStartFor(null, { firstSuspicious: null, firstSeen: t(5) })).toEqual(t(5));
  });

  it('an upload burst flagged first does not pull the start back before the encryption', () => {
    // the drill: 30 uploads raise a rate-only MEDIUM alert, then the same key encrypts them
    const rateOnly = { attackStart: t(0), destructive: false };
    expect(attackStartFor(rateOnly, { firstSuspicious: t(40), firstSeen: t(0) })).toEqual(t(40));
  });

  it('once destruction was seen, the earliest destructive moment is kept', () => {
    const seen = { attackStart: t(20), destructive: true };
    expect(attackStartFor(seen, { firstSuspicious: t(45), firstSeen: t(0) })).toEqual(t(20));
    expect(attackStartFor(seen, { firstSuspicious: t(10), firstSeen: t(0) })).toEqual(t(10));
  });

  it('only delete, overwrite, entropy and extension signals count as destructive', () => {
    expect(isDestructive([{ signal: 'RATE_ANOMALY', severity: 'MEDIUM' }])).toBe(false);
    expect(isDestructive([{ signal: 'ENTROPY_SHIFT', severity: 'LOW' }])).toBe(false);
    expect(isDestructive([{ signal: 'OVERWRITE_BURST', severity: 'MEDIUM' }])).toBe(true);
  });
});
