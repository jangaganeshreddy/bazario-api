import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { LlmProvider } from '../ai/llm-provider.js';
import { CategoriesService } from '../catalog/categories.service.js';
import type { ProductCard } from '../catalog/products.service.js';
import { SearchService } from '../search/search.service.js';

export interface ChatResponse {
  reply: string;
  products: ProductCard[];
  grounded: boolean;
}

export interface ListingDraft {
  title: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  priceMinCents: number | null;
  priceMaxCents: number | null;
}

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    private readonly llm: LlmProvider,
    private readonly search: SearchService,
    private readonly categories: CategoriesService,
  ) {}

  /** Grounded shopping assistant: retrieve real products, then let the LLM explain them. */
  async chat(message: string): Promise<ChatResponse> {
    const result = await this.search.aiSearch({ query: message });
    const products = result.items.slice(0, 6);
    // 'suggested' = no exact match, but the shopper wants gift ideas, so these
    // are popular picks rather than literal matches. Word the reply honestly.
    const suggested = result.mode === 'suggested';

    // Nothing relevant and not a gift-idea request: be honest, don't invent.
    if (products.length === 0) {
      return {
        reply:
          "Sorry — we don't have anything matching that on Bazario right now. " +
          "We're onboarding new sellers and products all the time, so it's worth checking " +
          'back in a few days. In the meantime, try describing it differently or browse our categories.',
        products,
        grounded: true,
      };
    }

    // No LLM available (e.g. free-tier quota used up): write the reply ourselves.
    if (!this.llm.isAvailable()) {
      const reply = suggested
        ? "I couldn't pin down an exact match, but here are some popular picks on Bazario that make thoughtful gifts — take a look:"
        : products.length === 1
          ? 'I found one product that matches what you asked for:'
          : `I found ${products.length} products that match what you asked for:`;
      return { reply, products, grounded: true };
    }

    const context = products
      .map(
        (p, i) =>
          `${i + 1}. ${p.title} — ${(p.priceCents / 100).toFixed(2)} ${p.currency}, ` +
          `${p.condition}, sold by ${p.seller.name} (trust ${p.seller.trustScore}/100)`,
      )
      .join('\n');

    const system = suggested
      ? "You are Bazario's shopping assistant helping choose a gift. We have NO exact match for the " +
        'request, so the listed items are popular picks offered as ideas. Recommend 1–2 as thoughtful ' +
        'gift options and make clear they are suggestions, not an exact match. Recommend ONLY from the ' +
        'provided products — never invent items or links. Be warm and concise (2–4 sentences).'
      : "You are Bazario's shopping assistant. Recommend ONLY from the provided products — " +
        'never invent items or links. Be concise (2–4 sentences). Mention seller trust when relevant.';
    const prompt = suggested
      ? `Shopper asked: "${message}"\n\nWe have no exact match, but these are popular on Bazario:\n${context}\n\nSuggest 1–2 as thoughtful gift ideas and briefly say why.`
      : `Shopper asked: "${message}"\n\nAvailable products:\n${context}\n\nRecommend the best matches and briefly say why.`;

    try {
      const reply = await this.llm.complete({ temperature: 0.4, system, prompt });
      return { reply, products, grounded: true };
    } catch (err) {
      this.logger.warn(`assistant LLM fell back: ${(err as Error).message}`);
      const reply = suggested
        ? 'I couldn\u2019t find an exact match, but here are some popular picks that make great gifts:'
        : 'Here are some products that match your request.';
      return { reply, products, grounded: true };
    }
  }

  /** AI listing assistant: generate title/description/category/price range from a hint. */
  async draftListing(hint: string): Promise<ListingDraft> {
    if (!this.llm.isAvailable()) {
      throw new ServiceUnavailableException('AI listing assistant is not configured');
    }
    const cats = await this.categories.list();
    const catNames = cats.map((c) => c.name).join(', ') || 'none';

    const raw = await this.llm.complete({
      json: true,
      temperature: 0.5,
      system:
        'You write high-quality marketplace listings. Respond ONLY as JSON: ' +
        '{"title": string, "description": string, "category": string|null, ' +
        '"priceMinCents": number|null, "priceMaxCents": number|null}. ' +
        'category MUST be exactly one of the provided categories, or null. ' +
        'Prices are a fair market range in minor units (cents/paise).',
      prompt: `Item hint: ${hint}\nAvailable categories: ${catNames}`,
    });

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ServiceUnavailableException('AI returned an unparseable response');
    }

    const catName = typeof parsed.category === 'string' ? parsed.category : null;
    const cat = catName
      ? cats.find((c) => c.name.toLowerCase() === catName.toLowerCase())
      : undefined;

    return {
      title: String(parsed.title ?? '').slice(0, 200),
      description: String(parsed.description ?? '').slice(0, 5000),
      categoryId: cat?.id ?? null,
      categoryName: cat?.name ?? null,
      priceMinCents: this.toInt(parsed.priceMinCents),
      priceMaxCents: this.toInt(parsed.priceMaxCents),
    };
  }

  private toInt(v: unknown): number | null {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  }
}
