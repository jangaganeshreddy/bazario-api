import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProvider } from '../ai/llm-provider.js';
import type { CategoriesService } from '../catalog/categories.service.js';
import type { ProductCard } from '../catalog/products.service.js';
import type { SearchService } from '../search/search.service.js';
import { AssistantService } from './assistant.service.js';

function card(title: string): ProductCard {
  return {
    id: title,
    title,
    priceCents: 199900,
    currency: 'INR',
    condition: 'NEW',
    stock: 10,
    status: 'ACTIVE',
    isFirstParty: false,
    image: null,
    seller: { id: 's1', name: 'Seller One', trustScore: 80 },
  };
}

describe('AssistantService.chat', () => {
  let search: { aiSearch: ReturnType<typeof vi.fn> };
  let llm: { isAvailable: ReturnType<typeof vi.fn>; complete: ReturnType<typeof vi.fn> };
  let service: AssistantService;

  beforeEach(() => {
    search = { aiSearch: vi.fn() };
    llm = { isAvailable: vi.fn(), complete: vi.fn() };
    service = new AssistantService(
      llm as unknown as LlmProvider,
      search as unknown as SearchService,
      {} as CategoriesService,
    );
  });

  it('is honest when nothing in the catalog is relevant (off-catalog query)', async () => {
    search.aiSearch.mockResolvedValue({ items: [], mode: 'semantic' });
    llm.isAvailable.mockReturnValue(true);

    const res = await service.chat('can i get sex toys here?');

    expect(res.products).toEqual([]);
    expect(res.reply.toLowerCase()).toContain("don't have anything matching");
    expect(res.reply.toLowerCase()).toContain('check');
    // Must not invent recommendations when there is nothing relevant.
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('returns relevant matches with a plain reply when the LLM is unavailable', async () => {
    search.aiSearch.mockResolvedValue({ items: [card('Wireless Earbuds Pro')], mode: 'semantic' });
    llm.isAvailable.mockReturnValue(false);

    const res = await service.chat('noise cancelling headphones');

    expect(res.products.map((p) => p.title)).toEqual(['Wireless Earbuds Pro']);
    expect(res.reply).toContain('one product');
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('offers popular picks as gift ideas for a gift query with no exact match', async () => {
    search.aiSearch.mockResolvedValue({
      items: [card('Insulated Travel Mug'), card('Leather Wallet')],
      mode: 'suggested',
    });
    llm.isAvailable.mockReturnValue(false);

    const res = await service.chat('what to give to my GF to get her in mood');

    expect(res.products).toHaveLength(2);
    expect(res.reply.toLowerCase()).toContain('popular picks');
    expect(res.reply.toLowerCase()).toContain('gift');
    // Honest: it is a suggestion, not a claimed exact match.
    expect(res.reply.toLowerCase()).toContain("couldn't pin down an exact match");
  });

  it('asks the LLM to explain the matches when it is available', async () => {
    search.aiSearch.mockResolvedValue({
      items: [card('Wireless Earbuds Pro'), card('4K Action Camera')],
      mode: 'semantic',
    });
    llm.isAvailable.mockReturnValue(true);
    llm.complete.mockResolvedValue('These earbuds fit your needs best.');

    const res = await service.chat('something for music on the go');

    expect(res.reply).toBe('These earbuds fit your needs best.');
    expect(res.products).toHaveLength(2);
    expect(llm.complete).toHaveBeenCalledOnce();
  });
});
