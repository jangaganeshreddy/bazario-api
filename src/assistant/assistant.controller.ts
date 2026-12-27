import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { Throttle } from '@nestjs/throttler';
import { AssistantService } from './assistant.service.js';
import { ChatDto, ListingDraftDto } from './dto/assistant.dto.js';

@ApiTags('ai')
@Controller()
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('assistant/chat')
  chat(@Body() dto: ChatDto) {
    return this.assistant.chat(dto.message);
  }

  @ApiBearerAuth()
  @Roles('SELLER')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('ai/listing-draft')
  draft(@Body() dto: ListingDraftDto) {
    return this.assistant.draftListing(dto.hint);
  }
}
