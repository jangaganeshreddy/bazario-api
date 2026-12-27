import { Global, Module } from '@nestjs/common';
import { DrizzleService } from './drizzle.service.js';

/**
 * Global so every feature module can inject DrizzleService without re-importing.
 */
@Global()
@Module({
  providers: [DrizzleService],
  exports: [DrizzleService],
})
export class DrizzleModule {}
