import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { SellersService } from '../sellers/sellers.service.js';
import { StorageService } from './storage.service.js';

class SignUploadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  filename!: string;
}

@ApiTags('catalog')
@ApiBearerAuth()
@Controller('products/images')
export class StorageController {
  constructor(
    private readonly storage: StorageService,
    private readonly sellers: SellersService,
  ) {}

  @Roles('SELLER')
  @Post('sign')
  async sign(@CurrentUser() user: AuthUser, @Body() dto: SignUploadDto) {
    const seller = await this.sellers.requireActiveSeller(user.sub);
    return this.storage.createSignedUpload(seller.id, dto.filename);
  }
}
