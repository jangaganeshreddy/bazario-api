import { Injectable } from '@nestjs/common';
import { and, count, eq, inArray } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { orderItems, orders, reports, sellers } from '../db/schema.js';

export interface TrustInputs {
  emailVerified: boolean;
  phoneVerified: boolean;
  kycApproved: boolean;
  ageDays: number;
  deliveredCount: number;
  soldCount: number;
  openReports: number;
}

/**
 * Explainable 0–100 trust score (Doc 04 §5.3). Pure function → unit-testable.
 * New sellers with no order history get a neutral fulfilment benefit-of-doubt,
 * so the score is driven mainly by verification until they build a track record.
 */
export function computeTrustScore(i: TrustInputs): number {
  const verification =
    (i.emailVerified ? 0.4 : 0) + (i.phoneVerified ? 0.4 : 0) + (i.kycApproved ? 0.2 : 0);
  const age = Math.min(i.ageDays / 30, 1);
  const fulfilment = i.soldCount > 0 ? i.deliveredCount / i.soldCount : 0.7;
  const reportsPenalty = Math.min(i.openReports / 5, 1);

  const raw = 30 * verification + 15 * age + 40 * fulfilment - 20 * reportsPenalty;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

@Injectable()
export class TrustScoreService {
  constructor(private readonly drizzle: DrizzleService) {}

  /** Recomputes and persists a seller's trust score from live signals. */
  async recompute(sellerId: string): Promise<number> {
    const db = this.drizzle.db;
    const [seller] = await db.select().from(sellers).where(eq(sellers.id, sellerId)).limit(1);
    if (!seller) return 0;

    const ageDays = (Date.now() - new Date(seller.createdAt).getTime()) / 86_400_000;

    const [sold] = await db
      .select({ n: count() })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(
        and(
          eq(orderItems.sellerId, sellerId),
          inArray(orders.status, ['PAID', 'SHIPPED', 'DELIVERED']),
        ),
      );

    const [delivered] = await db
      .select({ n: count() })
      .from(orderItems)
      .where(and(eq(orderItems.sellerId, sellerId), eq(orderItems.fulfilment, 'DELIVERED')));

    const [open] = await db
      .select({ n: count() })
      .from(reports)
      .where(and(eq(reports.sellerId, sellerId), eq(reports.status, 'OPEN')));

    const score = computeTrustScore({
      emailVerified: seller.emailVerified,
      phoneVerified: seller.phoneVerified,
      kycApproved: seller.kycStatus === 'APPROVED',
      ageDays,
      deliveredCount: delivered?.n ?? 0,
      soldCount: sold?.n ?? 0,
      openReports: open?.n ?? 0,
    });

    await db.update(sellers).set({ trustScore: score }).where(eq(sellers.id, sellerId));
    return score;
  }
}
