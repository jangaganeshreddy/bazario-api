import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNotNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { EmbeddingProvider } from '../ai/embedding-provider.js';
import { ProductsService, type ProductCard } from '../catalog/products.service.js';
import { DrizzleService } from '../db/drizzle.service.js';
import { products, sellers, userEvents } from '../db/schema.js';
import type { AiSearchDto } from './dto/search.dto.js';

const RETRIEVE_K = 24;

/**
 * Max cosine distance (pgvector `<=>`, range 0–2) for a product to count as
 * relevant to a query. Measured against the live catalog with the local
 * all-MiniLM-L6-v2 model: genuine matches (incl. conversational phrasings like
 * "something to cook pasta" → 0.70, "a good book to read" → 0.72) stay under
 * this, while off-catalog queries (refrigerator 0.75, "sex toys" 0.75, winter
 * jacket 0.78, playstation 0.85) fall above it. Beyond this we return nothing
 * rather than dumping unrelated items. Tunable via SEMANTIC_MAX_DISTANCE.
 */
const SEMANTIC_MAX_DISTANCE = Number(process.env.SEMANTIC_MAX_DISTANCE ?? '0.74');

export interface SearchResult {
  items: ProductCard[];
  mode: 'semantic' | 'keyword';
  total?: number;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly drizzle: DrizzleService,
    private readonly embeddings: EmbeddingProvider,
    private readonly productsSvc: ProductsService,
  ) {}

  private filters(dto: Partial<AiSearchDto>): SQL[] {
    const conds: SQL[] = [eq(products.status, 'ACTIVE')];
    if (dto.categoryId) conds.push(eq(products.categoryId, dto.categoryId));
    if (dto.condition) conds.push(eq(products.condition, dto.condition));
    if (dto.minPrice !== undefined) conds.push(gte(products.priceCents, dto.minPrice));
    if (dto.maxPrice !== undefined) conds.push(lte(products.priceCents, dto.maxPrice));
    if (dto.minTrust !== undefined) conds.push(gte(sellers.trustScore, dto.minTrust));
    return conds;
  }

  /** Natural-language search: semantic retrieval (grounded in real rows) with keyword fallback. */
  async aiSearch(dto: AiSearchDto): Promise<SearchResult> {
    if (this.embeddings.isAvailable()) {
      try {
        const [qvec] = await this.embeddings.embed([dto.query]);
        const distance = sql<number>`${products.embedding} <=> ${sql`${JSON.stringify(qvec)}::vector`}`;
        const rows = await this.drizzle.db
          .select({ id: products.id, distance })
          .from(products)
          .innerJoin(sellers, eq(products.sellerId, sellers.id))
          .where(and(...this.filters(dto), isNotNull(products.embedding)))
          .orderBy(distance)
          .limit(RETRIEVE_K);
        // Only keep rows the model considers actually relevant, so an
        // off-catalog query ("refrigerator", "sex toys") returns nothing
        // instead of the nearest unrelated products.
        const relevant = rows.filter((r) => Number(r.distance) <= SEMANTIC_MAX_DISTANCE);
        // If semantic retrieval ran (catalog has embedded rows), trust its
        // relevance verdict — return the filtered set even when it's empty,
        // rather than falling through to a looser keyword dump.
        if (rows.length > 0) {
          const items = await this.productsSvc.cardsByIds(relevant.map((r) => r.id));
          return { items, mode: 'semantic' };
        }
      } catch (err) {
        this.logger.warn(`semantic search fell back to keyword: ${(err as Error).message}`);
      }
    }
    // Fallback: keyword search.
    const res = await this.productsSvc.listPublic({
      q: dto.query,
      categoryId: dto.categoryId,
      minPrice: dto.minPrice,
      maxPrice: dto.maxPrice,
      condition: dto.condition,
      minTrust: dto.minTrust,
      sort: 'newest',
      pageSize: RETRIEVE_K,
    });
    return { items: res.items, mode: 'keyword', total: res.total };
  }

  /** Personalised recs from the user's recent views; trending fallback for cold start. */
  async recommendations(userId: string | undefined, limit = 12): Promise<ProductCard[]> {
    if (userId) {
      const recent = await this.drizzle.db
        .select({ productId: userEvents.productId })
        .from(userEvents)
        .where(and(eq(userEvents.userId, userId), eq(userEvents.type, 'VIEW'), isNotNull(userEvents.productId)))
        .orderBy(desc(userEvents.createdAt))
        .limit(20);
      const recentIds = [...new Set(recent.map((r) => r.productId!).filter(Boolean))];

      if (recentIds.length > 0) {
        const vecs = await this.drizzle.db
          .select({ embedding: products.embedding })
          .from(products)
          .where(and(inArray(products.id, recentIds), isNotNull(products.embedding)));
        const profile = this.averageVectors(vecs.map((v) => v.embedding as number[]));
        if (profile) {
          const distance = sql<number>`${products.embedding} <=> ${sql`${JSON.stringify(profile)}::vector`}`;
          const rows = await this.drizzle.db
            .select({ id: products.id })
            .from(products)
            .where(
              and(
                eq(products.status, 'ACTIVE'),
                isNotNull(products.embedding),
                recentIds.length ? ne(products.id, recentIds[0]) : sql`true`,
              ),
            )
            .orderBy(distance)
            .limit(limit + recentIds.length);
          const ids = rows.map((r) => r.id).filter((id) => !recentIds.includes(id)).slice(0, limit);
          const cards = await this.productsSvc.cardsByIds(ids);
          if (cards.length > 0) return cards;
        }
      }
    }
    // Cold start → newest active.
    const res = await this.productsSvc.listPublic({ sort: 'newest', pageSize: limit });
    return res.items;
  }

  async track(userId: string, type: 'VIEW' | 'SEARCH' | 'ADD_CART', productId?: string, query?: string) {
    await this.drizzle.db.insert(userEvents).values({
      userId,
      type,
      productId: productId ?? null,
      query: query ?? null,
    });
    return { tracked: true };
  }

  private averageVectors(vectors: number[][]): number[] | null {
    if (vectors.length === 0) return null;
    const dim = vectors[0].length;
    const sum = Array.from({ length: dim }, () => 0);
    for (const v of vectors) for (let i = 0; i < dim; i++) sum[i] += v[i];
    return sum.map((x) => x / vectors.length);
  }
}
