import { BadRequestException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { products, reports, sellers } from '../db/schema.js';
import { TrustScoreService } from '../sellers/trust-score.service.js';
import type { CreateReportDto } from './dto/report.dto.js';

@Injectable()
export class ReportsService {
  constructor(
    private readonly drizzle: DrizzleService,
    private readonly trust: TrustScoreService,
  ) {}

  async create(reporterId: string, dto: CreateReportDto) {
    if (!dto.productId && !dto.sellerId) {
      throw new BadRequestException('Provide productId or sellerId');
    }

    // Resolve the seller (directly or via the reported product) to update trust.
    let sellerId = dto.sellerId ?? null;
    if (!sellerId && dto.productId) {
      const [p] = await this.drizzle.db
        .select({ sellerId: products.sellerId })
        .from(products)
        .where(eq(products.id, dto.productId))
        .limit(1);
      sellerId = p?.sellerId ?? null;
    }

    const [report] = await this.drizzle.db
      .insert(reports)
      .values({
        reporterId,
        productId: dto.productId ?? null,
        sellerId,
        reason: dto.reason,
      })
      .returning();

    if (sellerId) await this.trust.recompute(sellerId);
    return report;
  }

  async resolve(reportId: string, status: 'REVIEWED' | 'ACTIONED' | 'DISMISSED') {
    const [r] = await this.drizzle.db
      .update(reports)
      .set({ status })
      .where(eq(reports.id, reportId))
      .returning();
    if (r?.sellerId) await this.trust.recompute(r.sellerId);
    return r;
  }

  openReports() {
    return this.drizzle.db
      .select({ report: reports, sellerName: sellers.businessName })
      .from(reports)
      .leftJoin(sellers, eq(reports.sellerId, sellers.id))
      .where(eq(reports.status, 'OPEN'));
  }
}
