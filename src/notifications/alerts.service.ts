import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, eq, gt, ilike, lte, or } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { priceAlerts, products, users } from '../db/schema.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Price-drop alerts (the OLX-flavoured feature). An in-process scheduled scan
 * matches active alerts against newly-available listings and emails the user.
 * In production this moves to a queue (BullMQ) — see Doc 02 scale path.
 */
@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly drizzle: DrizzleService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async scan(): Promise<void> {
    const active = await this.drizzle.db
      .select({ alert: priceAlerts, email: users.email })
      .from(priceAlerts)
      .innerJoin(users, eq(priceAlerts.userId, users.id))
      .where(eq(priceAlerts.active, true));

    for (const { alert, email } of active) {
      const like = `%${alert.query}%`;
      const [match] = await this.drizzle.db
        .select({ title: products.title, priceCents: products.priceCents })
        .from(products)
        .where(
          and(
            eq(products.status, 'ACTIVE'),
            lte(products.priceCents, alert.targetPriceCents),
            gt(products.createdAt, alert.createdAt),
            alert.categoryId ? eq(products.categoryId, alert.categoryId) : undefined,
            or(ilike(products.title, like), ilike(products.description, like)),
          ),
        )
        .limit(1);

      if (match) {
        try {
          await this.notifications.sendPriceAlert(email, alert.query, match.title, match.priceCents);
          await this.drizzle.db
            .update(priceAlerts)
            .set({ active: false })
            .where(eq(priceAlerts.id, alert.id));
        } catch (err) {
          this.logger.warn(`alert email failed: ${(err as Error).message}`);
        }
      }
    }
  }
}
