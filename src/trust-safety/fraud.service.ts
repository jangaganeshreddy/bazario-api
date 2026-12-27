import { Injectable, Logger } from '@nestjs/common';
import { LlmProvider } from '../ai/llm-provider.js';

export interface FraudSignals {
  priceRisk: number; // 0..1 (statistical price anomaly)
  textRisk: number; // 0..1 (AI scam-text probability)
  newSellerBoost: number; // 0..1
}

export interface FraudResult {
  riskScore: number; // 0..100
  reasons: string[];
}

/** Listings at or above this score are held for review instead of going live. */
export const FRAUD_REVIEW_THRESHOLD = 60;

/** Pure risk combiner → unit-testable, independent of the LLM. */
export function combineRisk(s: FraudSignals): number {
  // A strongly anomalous price (<25% of median → 0.9) alone clears the review
  // threshold; the AI scam-text signal pushes borderline cases over as well.
  const base = 0.6 * s.textRisk + 0.7 * s.priceRisk + 0.2 * s.newSellerBoost;
  return Math.max(0, Math.min(100, Math.round(100 * Math.min(base, 1))));
}

/** Price anomaly: far-below-market price is the classic scam tell. */
export function priceAnomaly(priceCents: number, categoryMedianCents: number): number {
  if (categoryMedianCents <= 0) return 0;
  const ratio = priceCents / categoryMedianCents;
  if (ratio < 0.25) return 0.9;
  if (ratio < 0.5) return 0.5;
  return 0;
}

@Injectable()
export class FraudService {
  private readonly logger = new Logger(FraudService.name);

  constructor(private readonly llm: LlmProvider) {}

  async scoreListing(input: {
    title: string;
    description: string;
    priceCents: number;
    categoryMedianCents: number;
    sellerTrust: number;
  }): Promise<FraudResult> {
    const reasons: string[] = [];

    const priceRisk = priceAnomaly(input.priceCents, input.categoryMedianCents);
    if (priceRisk >= 0.9) reasons.push('Price is far below the category norm (possible scam).');
    else if (priceRisk >= 0.5) reasons.push('Price is well below the category norm.');

    let textRisk = 0;
    if (this.llm.isAvailable()) {
      try {
        const raw = await this.llm.complete({
          json: true,
          temperature: 0,
          system:
            'You are a fraud reviewer for a marketplace. Judge if a listing looks like a scam ' +
            '(phishing, "pay/contact outside platform", counterfeit, fake urgency). ' +
            'Respond ONLY as JSON: {"scamProbability": number 0..1, "reasons": string[]}.',
          prompt: `Title: ${input.title}\nDescription: ${input.description}\nPrice(cents): ${input.priceCents}`,
        });
        const parsed = JSON.parse(raw) as { scamProbability?: number; reasons?: string[] };
        textRisk = Math.max(0, Math.min(1, Number(parsed.scamProbability) || 0));
        if (textRisk >= 0.5 && Array.isArray(parsed.reasons)) {
          reasons.push(...parsed.reasons.slice(0, 3));
        }
      } catch (err) {
        this.logger.warn(`AI scam check skipped: ${(err as Error).message}`);
      }
    }

    const newSellerBoost = input.sellerTrust < 30 && input.priceCents > input.categoryMedianCents ? 0.5 : 0;
    if (newSellerBoost > 0) reasons.push('New/low-trust seller listing a high-value item.');

    const riskScore = combineRisk({ priceRisk, textRisk, newSellerBoost });
    return { riskScore, reasons };
  }
}
