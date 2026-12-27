import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env } from '../config/env.js';

export interface CheckoutLine {
  name: string;
  amountCents: number;
  currency: string;
  quantity: number;
}

/** Thin Stripe adapter. isConfigured() is false when no secret is set, so the
 * app runs (and is testable) without Stripe; checkout then uses the dev confirm path. */
@Injectable()
export class StripeService {
  private readonly logger = new Logger(StripeService.name);
  private readonly client?: Stripe;
  private readonly webhookSecret?: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    const secret = config.get('STRIPE_SECRET', { infer: true });
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    if (secret) this.client = new Stripe(secret);
    else this.logger.warn('STRIPE_SECRET not set — checkout runs in dev-confirm mode.');
  }

  isConfigured(): boolean {
    return !!this.client;
  }

  async createCheckoutSession(input: {
    orderId: string;
    lines: CheckoutLine[];
    customerEmail: string;
  }): Promise<{ id: string; url: string }> {
    if (!this.client) throw new ServiceUnavailableException('Stripe not configured');
    const session = await this.client.checkout.sessions.create(
      {
        mode: 'payment',
        client_reference_id: input.orderId,
        customer_email: input.customerEmail,
        metadata: { orderId: input.orderId },
        line_items: input.lines.map((l) => ({
          quantity: l.quantity,
          price_data: {
            currency: l.currency.toLowerCase(),
            unit_amount: l.amountCents,
            product_data: { name: l.name },
          },
        })),
        success_url: this.config.get('STRIPE_SUCCESS_URL', { infer: true }),
        cancel_url: this.config.get('STRIPE_CANCEL_URL', { infer: true }),
      },
      { idempotencyKey: `order_${input.orderId}` },
    );
    return { id: session.id, url: session.url ?? '' };
  }

  /** Verifies a webhook signature and returns the parsed event. */
  constructEvent(rawBody: Buffer, signature: string): Stripe.Event {
    if (!this.client || !this.webhookSecret) {
      throw new ServiceUnavailableException('Stripe webhook not configured');
    }
    return this.client.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
  }
}
