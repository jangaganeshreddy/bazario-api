import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SellersService } from '../sellers/sellers.service.js';
import { OrdersService } from './orders.service.js';
import { StripeService } from './stripe.service.js';

@ApiTags('orders')
@ApiBearerAuth()
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly stripe: StripeService,
    private readonly sellers: SellersService,
  ) {}

  @Roles('BUYER', 'SELLER', 'ADMIN')
  @HttpCode(201)
  @Post('checkout')
  checkout(
    @CurrentUser() user: AuthUser,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.orders.createCheckout(
      { sub: user.sub, email: user.email },
      key || randomUUID(),
    );
  }

  /**
   * Dev-only payment confirmation (works only when Stripe is NOT configured).
   * In production the real Stripe webhook confirms orders.
   */
  @Roles('BUYER', 'SELLER', 'ADMIN')
  @HttpCode(200)
  @Post('orders/:id/confirm-dev')
  async confirmDev(@Param('id') id: string) {
    if (this.stripe.isConfigured()) {
      throw new ForbiddenException('Use the Stripe flow when Stripe is configured');
    }
    await this.orders.confirm(id);
    return { orderId: id, status: 'PAID' };
  }

  @Roles('BUYER', 'SELLER', 'ADMIN')
  @Get('orders')
  myOrders(@CurrentUser() user: AuthUser) {
    return this.orders.listBuyerOrders(user.sub);
  }

  @Roles('SELLER')
  @Get('seller/orders')
  async sellerOrders(@CurrentUser() user: AuthUser) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.orders.sellerItems(seller.id);
  }

  @Roles('SELLER')
  @Patch('seller/orders/:itemId')
  async ship(@CurrentUser() user: AuthUser, @Param('itemId') itemId: string) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.orders.markShipped(seller.id, itemId);
  }
}
