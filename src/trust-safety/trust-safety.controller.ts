import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { AdminService } from './admin.service.js';
import {
  CreateReportDto,
  ProductReviewDto,
  SellerActionDto,
} from './dto/report.dto.js';
import { ReportsService } from './reports.service.js';

@ApiTags('trust-safety')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Roles('BUYER', 'SELLER', 'ADMIN')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateReportDto) {
    return this.reports.create(user.sub, dto);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly reports: ReportsService,
  ) {}

  @Get('review-queue')
  queue() {
    return this.admin.reviewQueue();
  }

  @Patch('products/:id')
  reviewProduct(@Param('id') id: string, @Body() dto: ProductReviewDto) {
    return this.admin.reviewProduct(id, dto.action);
  }

  @Patch('sellers/:id')
  sellerAction(@Param('id') id: string, @Body() dto: SellerActionDto) {
    return this.admin.setSellerStatus(id, dto.action);
  }

  @Patch('reports/:id/dismiss')
  dismiss(@Param('id') id: string) {
    return this.reports.resolve(id, 'DISMISSED');
  }

  @Patch('reports/:id/action')
  action(@Param('id') id: string) {
    return this.reports.resolve(id, 'ACTIONED');
  }
}
