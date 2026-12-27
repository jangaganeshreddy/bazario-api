import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { ApplySellerDto, VerifyPhoneDto } from './dto/seller.dto.js';
import { SellersService } from './sellers.service.js';

@ApiTags('sellers')
@Controller('sellers')
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  @ApiBearerAuth()
  @Roles('BUYER', 'SELLER')
  @Post('apply')
  apply(@CurrentUser() user: AuthUser, @Body() dto: ApplySellerDto) {
    return this.sellers.apply(user.sub, dto.businessName);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Post('verify-phone')
  verifyPhone(@CurrentUser() user: AuthUser, @Body() dto: VerifyPhoneDto) {
    return this.sellers.verifyPhone(user.sub, dto.otp);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.sellers.publicProfile(seller.id);
  }

  @Public()
  @Get(':id')
  publicProfile(@Param('id') id: string) {
    return this.sellers.publicProfile(id);
  }
}
