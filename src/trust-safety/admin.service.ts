import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { products, sellers } from '../db/schema.js';
import { TrustScoreService } from '../sellers/trust-score.service.js';
import { ReportsService } from './reports.service.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly trust: TrustScoreService,
    private readonly reports: ReportsService,
  ) {}

  async reviewQueue() {
    const pending = await this.drizzle.db
      .select({
        id: products.id,
        title: products.title,
        priceCents: products.priceCents,
        riskScore: products.riskScore,
        sellerId: products.sellerId,
        sellerName: sellers.businessName,
        createdAt: products.createdAt,
      })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(eq(products.status, 'PENDING_REVIEW'))
      .orderBy(desc(products.riskScore));

    const openReports = await this.reports.openReports();
    return { pendingProducts: pending, openReports };
  }

  async reviewProduct(id: string, action: 'APPROVE' | 'REJECT') {
    const [p] = await this.drizzle.db
      .select()
      .from(products)
      .where(and(eq(products.id, id), inArray(products.status, ['PENDING_REVIEW'])))
      .limit(1);
    if (!p) throw new NotFoundException('No pending product with that id');

    const status = action === 'APPROVE' ? (p.stock > 0 ? 'ACTIVE' : 'SOLD_OUT') : 'DISABLED';
    const [updated] = await this.drizzle.db
      .update(products)
      .set({ status })
      .where(eq(products.id, id))
      .returning();
    return updated;
  }

  async setSellerStatus(id: string, action: 'SUSPEND' | 'REINSTATE') {
    const [seller] = await this.drizzle.db
      .select()
      .from(sellers)
      .where(eq(sellers.id, id))
      .limit(1);
    if (!seller) throw new NotFoundException('Seller not found');

    const status = action === 'SUSPEND' ? 'SUSPENDED' : 'ACTIVE';
    await this.drizzle.db.update(sellers).set({ status }).where(eq(sellers.id, id));

    // Suspended sellers' live listings are hidden from buyers.
    if (action === 'SUSPEND') {
      await this.drizzle.db
        .update(products)
        .set({ status: 'DISABLED' })
        .where(and(eq(products.sellerId, id), inArray(products.status, ['ACTIVE', 'SOLD_OUT'])));
    }
    await this.trust.recompute(id);
    return { id, status };
  }
}
