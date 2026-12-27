import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { SellersController } from './sellers.controller.js';
import { SellersService } from './sellers.service.js';
import { TrustScoreService } from './trust-score.service.js';

@Module({
  imports: [UsersModule],
  controllers: [SellersController],
  providers: [SellersService, TrustScoreService],
  exports: [SellersService, TrustScoreService],
})
export class SellersModule {}
