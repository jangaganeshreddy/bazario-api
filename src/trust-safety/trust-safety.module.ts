import { Module } from '@nestjs/common';
import { SellersModule } from '../sellers/sellers.module.js';
import { AdminController, ReportsController } from './trust-safety.controller.js';
import { AdminService } from './admin.service.js';
import { FraudService } from './fraud.service.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [SellersModule],
  controllers: [ReportsController, AdminController],
  providers: [FraudService, ReportsService, AdminService],
  exports: [FraudService],
})
export class TrustSafetyModule {}
