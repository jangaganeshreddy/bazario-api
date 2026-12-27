import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';
import { PaymentsController } from './payments.controller.js';
import { StripeService } from './stripe.service.js';

@Module({
  imports: [CartModule, SellersModule, NotificationsModule],
  controllers: [OrdersController, PaymentsController],
  providers: [OrdersService, StripeService],
  exports: [OrdersService],
})
export class OrdersModule {}
