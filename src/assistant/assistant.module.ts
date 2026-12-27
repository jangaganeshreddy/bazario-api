import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SearchModule } from '../search/search.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

@Module({
  imports: [SearchModule, CatalogModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
