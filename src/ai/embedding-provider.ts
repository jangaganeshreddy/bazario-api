/**
 * Vendor-agnostic embedding interface. V1 uses a LOCAL model (transformers.js)
 * so semantic search runs free and offline, independent of the generation vendor.
 * Swapping to a hosted embedder (Voyage/OpenAI) is a one-adapter change.
 */
export abstract class EmbeddingProvider {
  /** True when embeddings are enabled/usable. Callers fall back to keyword search when false. */
  abstract isAvailable(): boolean;

  /** Embedding vector length (must match the products.embedding column). */
  abstract readonly dimensions: number;

  /** Returns one embedding per input text. Throws if unavailable. */
  abstract embed(texts: string[]): Promise<number[][]>;
}

/** Used when embeddings are turned off — search then uses keyword matching. */
export class NoopEmbeddingProvider extends EmbeddingProvider {
  readonly dimensions = 384;
  isAvailable(): boolean {
    return false;
  }
  embed(): Promise<number[][]> {
    throw new Error('Embeddings are disabled');
  }
}
