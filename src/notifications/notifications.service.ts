import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Env } from '../config/env.js';
import { UsersService } from '../users/users.service.js';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly client?: Resend;
  private readonly from: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly users: UsersService,
  ) {
    const key = config.get('RESEND_API_KEY', { infer: true });
    this.from = config.get('EMAIL_FROM', { infer: true });
    if (key) this.client = new Resend(key);
    else this.logger.warn('RESEND_API_KEY not set — emails will be logged, not sent.');
  }

  async sendEmail(to: string, subject: string, html: string): Promise<void> {
    if (!this.client) {
      this.logger.log(`[email:dev] to=${to} subject="${subject}"`);
      return;
    }
    const res = await this.client.emails.send({ from: this.from, to, subject, html });
    if (res.error) throw new Error(res.error.message);
  }

  async sendOrderConfirmation(userId: string, orderId: string, totalCents: number): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user) return;
    const total = (totalCents / 100).toFixed(2);
    await this.sendEmail(
      user.email,
      `Your Bazario order ${orderId.slice(0, 8)} is confirmed`,
      `<h2>Thanks for your order!</h2>
       <p>Order <strong>${orderId}</strong> is confirmed.</p>
       <p>Total paid: <strong>${total}</strong></p>
       <p>You can track it in your Bazario account.</p>`,
    );
  }

  async sendPriceAlert(email: string, query: string, productTitle: string, priceCents: number): Promise<void> {
    const price = (priceCents / 100).toFixed(2);
    await this.sendEmail(
      email,
      `Price alert: "${query}" is now ${price}`,
      `<h2>Good news!</h2>
       <p>A listing matching <strong>${query}</strong> is now available at or below your target:</p>
       <p><strong>${productTitle}</strong> — ${price}</p>`,
    );
  }
}
