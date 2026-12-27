import { describe, expect, it } from 'vitest';
import { FRAUD_REVIEW_THRESHOLD, combineRisk, priceAnomaly } from './fraud.service.js';

describe('priceAnomaly', () => {
  it('flags prices far below category median', () => {
    expect(priceAnomaly(1000, 10000)).toBe(0.9); // 10% of median
  });
  it('moderately flags below-market prices', () => {
    expect(priceAnomaly(4000, 10000)).toBe(0.5); // 40%
  });
  it('does not flag normal prices', () => {
    expect(priceAnomaly(9000, 10000)).toBe(0);
  });
  it('returns 0 when no median is known', () => {
    expect(priceAnomaly(5, 0)).toBe(0);
  });
});

describe('combineRisk', () => {
  it('is low when all signals are low', () => {
    expect(combineRisk({ priceRisk: 0, textRisk: 0, newSellerBoost: 0 })).toBe(0);
  });

  it('sends a strong scam-text listing to review', () => {
    const score = combineRisk({ priceRisk: 0.9, textRisk: 0.9, newSellerBoost: 0.5 });
    expect(score).toBeGreaterThanOrEqual(FRAUD_REVIEW_THRESHOLD);
  });

  it('holds an egregiously under-priced listing on the price signal alone', () => {
    const score = combineRisk({ priceRisk: 0.9, textRisk: 0, newSellerBoost: 0 });
    expect(score).toBeGreaterThanOrEqual(FRAUD_REVIEW_THRESHOLD);
  });

  it('stays within 0..100', () => {
    const score = combineRisk({ priceRisk: 1, textRisk: 1, newSellerBoost: 1 });
    expect(score).toBe(100);
  });
});
