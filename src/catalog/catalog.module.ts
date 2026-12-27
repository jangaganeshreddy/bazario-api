import { Module } from '@nestjs/common';
import { SellersModule } from '../sellers/sellers.module.js';
import { TrustSafetyModule } from '../trust-safety/trust-safety.module.js';
import {
  CategoriesController,
  ProductsController,
  SellerProductsController,
} from './catalog.controller.js';
import { CategoriesService } from './categories.service.js';
import { ProductsService } from './products.service.js';

@Module({
  imports: [SellersModule, TrustSafetyModule],
  controllers: [ProductsController, CategoriesController, SellerProductsController],
  providers: [ProductsService, CategoriesService],
  exports: [ProductsService, CategoriesService],
})
export class CatalogModule {}
