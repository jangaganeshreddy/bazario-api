import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { CartService } from '../cart/cart.service.js';
import { DrizzleService } from '../db/drizzle.service.js';
import { orderItems, orders, products } from '../db/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { StripeService } from './stripe.service.js';

export interface CheckoutResult {
  orderId: string;
  mode: 'stripe' | 'dev';
  checkoutUrl: string | null;
  totalCents: number;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly drizzle: DrizzleService,
    private readonly cart: CartService,
    private readonly stripe: StripeService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── Checkout ──────────────────────────────────────────────────────────────
  async createCheckout(
    user: { sub: string; email: string },
    idempotencyKey: string,
  ): Promise<CheckoutResult> {
    // Idempotency: a retry with the same key returns the existing order.
    const [dupe] = await this.drizzle.db
      .select()
      .from(orders)
      .where(eq(orders.idempotencyKey, idempotencyKey))
      .limit(1);
    if (dupe) {
      return {
        orderId: dupe.id,
        mode: this.stripe.isConfigured() ? 'stripe' : 'dev',
        checkoutUrl: null,
        totalCents: dupe.totalCents,
      };
    }

    const cart = await this.cart.getCart(user.sub);
    const purchasable = cart.items.filter((i) => i.purchasable);
    if (purchasable.length === 0) {
      throw new BadRequestException('Cart is empty or has no purchasable items');
    }
    const totalCents = purchasable.reduce((s, i) => s + i.lineTotalCents, 0);

    // Create order + items atomically. Stock is decremented only on payment.
    let orderId: string;
    try {
      orderId = await this.drizzle.db.transaction(async (tx) => {
        const [order] = await tx
          .insert(orders)
          .values({ buyerId: user.sub, totalCents, status: 'PENDING', idempotencyKey })
          .returning({ id: orders.id });
        await tx.insert(orderItems).values(
          purchasable.map((i) => ({
            orderId: order.id,
            productId: i.productId,
            sellerId: i.seller.id,
            unitPriceCents: i.priceCents,
            quantity: i.quantity,
          })),
        );
        return order.id;
      });
    } catch (err) {
      // Possible race on idempotency key — return the winner.
      const [existing] = await this.drizzle.db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1);
      if (existing) {
        return {
          orderId: existing.id,
          mode: this.stripe.isConfigured() ? 'stripe' : 'dev',
          checkoutUrl: null,
          totalCents: existing.totalCents,
        };
      }
      throw err;
    }

    if (this.stripe.isConfigured()) {
      const session = await this.stripe.createCheckoutSession({
        orderId,
        customerEmail: user.email,
        lines: purchasable.map((i) => ({
          name: i.title,
          amountCents: i.priceCents,
          currency: i.currency,
          quantity: i.quantity,
        })),
      });
      await this.drizzle.db
        .update(orders)
        .set({ stripeSessionId: session.id })
        .where(eq(orders.id, orderId));
      return { orderId, mode: 'stripe', checkoutUrl: session.url, totalCents };
    }

    // Dev mode (no Stripe): caller confirms via POST /orders/:id/confirm-dev.
    return { orderId, mode: 'dev', checkoutUrl: null, totalCents };
  }

  // ── Payment confirmation ──────────────────────────────────────────────────
  async confirmBySession(sessionId: string): Promise<void> {
    const [order] = await this.drizzle.db
      .select()
      .from(orders)
      .where(eq(orders.stripeSessionId, sessionId))
      .limit(1);
    if (!order) {
      this.logger.warn(`Webhook for unknown session ${sessionId}`);
      return;
    }
    await this.confirm(order.id);
  }

  /** Marks an order PAID, decrementing stock atomically. Idempotent. */
  async confirm(orderId: string): Promise<void> {
    const [order] = await this.drizzle.db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!order) throw new NotFoundException('Order not found');
    if (order.status !== 'PENDING') return; // already processed

    const items = await this.drizzle.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));

    await this.drizzle.db.transaction(async (tx) => {
      for (const item of items) {
        // Conditional decrement prevents overselling under concurrency.
        const res = await tx
          .update(products)
          .set({ stock: sql`${products.stock} - ${item.quantity}` })
          .where(and(eq(products.id, item.productId), gte(products.stock, item.quantity)))
          .returning({ stock: products.stock });
        if (res.length === 0) {
          throw new ConflictException(`Insufficient stock for product ${item.productId}`);
        }
        if (res[0].stock === 0) {
          await tx.update(products).set({ status: 'SOLD_OUT' }).where(eq(products.id, item.productId));
        }
      }
      await tx.update(orders).set({ status: 'PAID' }).where(eq(orders.id, orderId));
    });

    await this.cart.clear(order.buyerId).catch(() => undefined);
    await this.notifications
      .sendOrderConfirmation(order.buyerId, orderId, order.totalCents)
      .catch((e) => this.logger.warn(`email failed: ${(e as Error).message}`));
  }

  // ── Reads ─────────────────────────────────────────────────────────────────
  async listBuyerOrders(userId: string) {
    const rows = await this.drizzle.db
      .select()
      .from(orders)
      .where(eq(orders.buyerId, userId))
      .orderBy(desc(orders.createdAt));
    if (rows.length === 0) return [];

    const items = await this.drizzle.db
      .select({
        orderId: orderItems.orderId,
        productId: orderItems.productId,
        title: products.title,
        unitPriceCents: orderItems.unitPriceCents,
        quantity: orderItems.quantity,
        fulfilment: orderItems.fulfilment,
      })
      .from(orderItems)
      .innerJoin(products, eq(orderItems.productId, products.id))
      .where(inArray(orderItems.orderId, rows.map((o) => o.id)));

    return rows.map((o) => ({
      id: o.id,
      status: o.status,
      totalCents: o.totalCents,
      createdAt: o.createdAt,
      items: items.filter((i) => i.orderId === o.id),
    }));
  }

  async sellerItems(sellerId: string) {
    return this.drizzle.db
      .select({
        itemId: orderItems.id,
        orderId: orderItems.orderId,
        productId: orderItems.productId,
        title: products.title,
        unitPriceCents: orderItems.unitPriceCents,
        quantity: orderItems.quantity,
        fulfilment: orderItems.fulfilment,
        orderStatus: orders.status,
        createdAt: orders.createdAt,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .innerJoin(products, eq(orderItems.productId, products.id))
      .where(and(eq(orderItems.sellerId, sellerId), inArray(orders.status, ['PAID', 'SHIPPED', 'DELIVERED'])))
      .orderBy(desc(orders.createdAt));
  }

  async markShipped(sellerId: string, itemId: string) {
    const [item] = await this.drizzle.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.id, itemId))
      .limit(1);
    if (!item) throw new NotFoundException('Order item not found');
    if (item.sellerId !== sellerId) throw new ForbiddenException('Not your order item');

    await this.drizzle.db
      .update(orderItems)
      .set({ fulfilment: 'SHIPPED' })
      .where(eq(orderItems.id, itemId));

    // If every item in the order is shipped, advance the order.
    const siblings = await this.drizzle.db
      .select({ fulfilment: orderItems.fulfilment })
      .from(orderItems)
      .where(eq(orderItems.orderId, item.orderId));
    if (siblings.every((s) => s.fulfilment !== 'PENDING')) {
      await this.drizzle.db
        .update(orders)
        .set({ status: 'SHIPPED' })
        .where(eq(orders.id, item.orderId));
    }
    return { itemId, fulfilment: 'SHIPPED' };
  }
}
