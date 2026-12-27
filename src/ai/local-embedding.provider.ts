import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { EmbeddingProvider } from './embedding-provider.js';

/**
 * Local embeddings via transformers.js (ONNX). The model (~23MB) downloads once
 * and is cached; afterwards embeddings run fully offline and free. Loaded lazily
 * on first use so startup stays fast; failures degrade to keyword search.
 */
@Injectable()
export class LocalEmbeddingProvider extends EmbeddingProvider {
  readonly dimensions = 384;
  private readonly logger = new Logger(LocalEmbeddingProvider.name);
  private readonly enabled: boolean;
  private readonly modelName: string;
  private extractor?: (texts: string[], opts: unknown) => Promise<{ tolist(): number[][] }>;
  private loading?: Promise<void>;
  private failed = false;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.enabled = config.get('EMBEDDINGS', { infer: true }) === 'local';
    this.modelName = config.get('EMBEDDING_MODEL', { infer: true });
    if (!this.enabled) this.logger.warn('EMBEDDINGS=off — semantic search uses keyword fallback.');
  }

  isAvailable(): boolean {
    return this.enabled && !this.failed;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.isAvailable()) throw new ServiceUnavailableException('Embeddings disabled');
    await this.ensureLoaded();
    const extractor = this.extractor!;
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    return out.tolist();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.extractor) return;
    if (!this.loading) {
      this.loading = (async () => {
        try {
          // Loaded natively by Node (not bundled) to avoid asset-path rewriting.
          const { pipeline, env } = await import(/* @vite-ignore */ '@xenova/transformers');
          // Allow remote model download on first run; cache locally thereafter.
          env.allowLocalModels = true;
          this.extractor = (await pipeline(
            'feature-extraction',
            this.modelName,
          )) as unknown as typeof this.extractor;
          this.logger.log(`Local embedding model ready: ${this.modelName}`);
        } catch (err) {
          this.failed = true;
          this.logger.error(`Embedding model failed to load: ${(err as Error).message}`);
          throw new ServiceUnavailableException('Embedding model unavailable');
        }
      })();
    }
    await this.loading;
  }
}
