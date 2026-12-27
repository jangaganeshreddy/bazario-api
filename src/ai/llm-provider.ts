/**
 * Vendor-agnostic text-generation interface. The app depends ONLY on this, so
 * swapping Gemini (V1) for Claude/OpenAI in production is a one-adapter change.
 * Embeddings are a separate concern — see EmbeddingProvider.
 */
export interface CompleteOptions {
  system?: string;
  prompt: string;
  /** Ask the model to return strict JSON (parsed by the caller). */
  json?: boolean;
  temperature?: number;
}

export abstract class LlmProvider {
  /** True when a usable API key is configured. Callers degrade gracefully when false. */
  abstract isAvailable(): boolean;

  /** Single-shot text (or JSON) completion. Throws if unavailable. */
  abstract complete(opts: CompleteOptions): Promise<string>;
}
