import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { AiSearchDto, TrackEventDto } from './dto/search.dto.js';
import { SearchService } from './search.service.js';

@ApiTags('discovery')
@Controller()
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Public()
  @HttpCode(200)
  @Post('search/ai')
  aiSearch(@Body() dto: AiSearchDto) {
    return this.search.aiSearch(dto);
  }

  // Public: personalises when a valid token is present, else trending.
  @Public()
  @Get('recommendations')
  recommendations(@CurrentUser('sub') userId?: string) {
    return this.search.recommendations(userId);
  }

  @Roles('BUYER', 'SELLER', 'ADMIN')
  @HttpCode(202)
  @Post('events')
  track(@CurrentUser() user: AuthUser, @Body() dto: TrackEventDto) {
    return this.search.track(user.sub, dto.type, dto.productId, dto.query);
  }
}
