import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmbeddingProvider, NoopEmbeddingProvider } from './embedding-provider.js';
import { GeminiProvider } from './gemini.provider.js';
import { LlmProvider } from './llm-provider.js';
import { LocalEmbeddingProvider } from './local-embedding.provider.js';

/**
 * Global AI module. Binds:
 *  - LlmProvider      → Gemini (text generation: assistant, fraud classifier, listing draft)
 *  - EmbeddingProvider→ local transformers.js (semantic search) or Noop when EMBEDDINGS=off
 * Both are swappable in one place.
 */
@Global()
@Module({
  providers: [
    { provide: LlmProvider, useClass: GeminiProvider },
    {
      provide: EmbeddingProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        config.get('EMBEDDINGS', { infer: true }) === 'local'
          ? new LocalEmbeddingProvider(config)
          : new NoopEmbeddingProvider(),
    },
  ],
  exports: [LlmProvider, EmbeddingProvider],
})
export class AiModule {}
