import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SellersService } from '../sellers/sellers.service.js';
import { CategoriesService } from './categories.service.js';
import {
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/product.dto.js';
import { ProductsService } from './products.service.js';

@ApiTags('catalog')
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly sellers: SellersService,
  ) {}

  @Public()
  @Get()
  list(@Query() query: ListProductsQueryDto) {
    return this.products.listPublic(query);
  }

  @Public()
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.products.getPublic(id);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateProductDto) {
    const seller = await this.sellers.requirePublisher(user.sub);
    return this.products.create({ id: seller.id, trustScore: seller.trustScore }, dto);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.products.update(seller.id, id, dto);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    await this.products.remove(seller.id, id);
    return { deleted: true };
  }
}

@ApiTags('catalog')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get()
  list() {
    return this.categories.list();
  }
}

@ApiTags('catalog')
@Controller('seller/products')
export class SellerProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly sellers: SellersService,
  ) {}

  @ApiBearerAuth()
  @Roles('SELLER')
  @Get()
  async mine(@CurrentUser() user: AuthUser) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.products.sellerProducts(seller.id);
  }
}
