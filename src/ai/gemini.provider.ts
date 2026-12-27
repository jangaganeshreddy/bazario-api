import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAI } from '@google/generative-ai';
import type { Env } from '../config/env.js';
import { type CompleteOptions, LlmProvider } from './llm-provider.js';

/**
 * Google Gemini adapter (free tier). Safe to run with no key — isAvailable()
 * returns false and every method throws ServiceUnavailable, which callers catch
 * to fall back to non-AI behaviour.
 */
@Injectable()
export class GeminiProvider extends LlmProvider {
  private readonly logger = new Logger(GeminiProvider.name);
  private readonly client?: GoogleGenerativeAI;
  private readonly chatModel: string;
  /** Hard cap so a slow LLM never blocks a request; callers degrade on timeout. */
  private readonly timeoutMs = 18_000;

  constructor(config: ConfigService<Env, true>) {
    super();
    const key = config.get('GEMINI_API_KEY', { infer: true });
    this.chatModel = config.get('GEMINI_CHAT_MODEL', { infer: true });
    if (key) {
      this.client = new GoogleGenerativeAI(key);
    } else {
      this.logger.warn('GEMINI_API_KEY not set — generative AI will degrade gracefully.');
    }
  }

  isAvailable(): boolean {
    return !!this.client;
  }

  async complete(opts: CompleteOptions): Promise<string> {
    const client = this.ensure();
    const model = client.getGenerativeModel(
      {
        model: this.chatModel,
        systemInstruction: opts.system,
        generationConfig: {
          temperature: opts.temperature ?? 0.3,
          ...(opts.json ? { responseMimeType: 'application/json' } : {}),
        },
      },
      { timeout: this.timeoutMs },
    );
    try {
      const res = await this.withTimeout(model.generateContent(opts.prompt));
      return res.response.text();
    } catch (err) {
      this.logger.error(`complete failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('LLM service unavailable');
    }
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([
      promise,
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error(`LLM timed out after ${this.timeoutMs}ms`)), this.timeoutMs),
      ),
    ]);
  }

  private ensure(): GoogleGenerativeAI {
    if (!this.client) throw new ServiceUnavailableException('AI is not configured');
    return this.client;
  }
}
