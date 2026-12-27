import { describe, expect, it } from 'vitest';
import { computeTrustScore } from './trust-score.service.js';

describe('computeTrustScore', () => {
  it('is low for an unverified brand-new seller', () => {
    const score = computeTrustScore({
      emailVerified: false,
      phoneVerified: false,
      kycApproved: false,
      ageDays: 0,
      deliveredCount: 0,
      soldCount: 0,
      openReports: 0,
    });
    // only neutral fulfilment benefit-of-doubt (0.7 * 40 = 28)
    expect(score).toBe(28);
  });

  it('rewards verification + good fulfilment + tenure', () => {
    const score = computeTrustScore({
      emailVerified: true,
      phoneVerified: true,
      kycApproved: true,
      ageDays: 60,
      deliveredCount: 10,
      soldCount: 10,
      openReports: 0,
    });
    // 30*1 + 15*1 + 40*1 = 85
    expect(score).toBe(85);
  });

  it('penalises open reports', () => {
    const base = {
      emailVerified: true,
      phoneVerified: true,
      kycApproved: false,
      ageDays: 30,
      deliveredCount: 5,
      soldCount: 5,
      openReports: 0,
    };
    const clean = computeTrustScore(base);
    const reported = computeTrustScore({ ...base, openReports: 5 });
    expect(reported).toBeLessThan(clean);
    expect(reported).toBe(clean - 20);
  });

  it('clamps to 0..100', () => {
    const s = computeTrustScore({
      emailVerified: false,
      phoneVerified: false,
      kycApproved: false,
      ageDays: 0,
      deliveredCount: 0,
      soldCount: 1,
      openReports: 100,
    });
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThanOrEqual(100);
  });
});
