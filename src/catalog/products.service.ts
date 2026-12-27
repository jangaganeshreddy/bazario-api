import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { EmbeddingProvider } from '../ai/embedding-provider.js';
import { DrizzleService } from '../db/drizzle.service.js';
import {
  productImages,
  products,
  sellers,
  type Product,
} from '../db/schema.js';
import { FRAUD_REVIEW_THRESHOLD, FraudService } from '../trust-safety/fraud.service.js';
import { CategoriesService } from './categories.service.js';
import type {
  CreateProductDto,
  ListProductsQueryDto,
  UpdateProductDto,
} from './dto/product.dto.js';

export interface ProductCard {
  id: string;
  title: string;
  priceCents: number;
  currency: string;
  condition: string;
  stock: number;
  status: string;
  isFirstParty: boolean;
  image: string | null;
  seller: { id: string; name: string; trustScore: number };
}

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    private readonly drizzle: DrizzleService,
    private readonly categories: CategoriesService,
    private readonly fraud: FraudService,
    private readonly embeddings: EmbeddingProvider,
  ) {}

  // ── Embedding helpers ─────────────────────────────────────────────────────
  private buildEmbedText(p: { title: string; description?: string | null }): string {
    return `${p.title}\n${p.description ?? ''}`.slice(0, 2000);
  }

  async embed(text: string): Promise<number[] | null> {
    if (!this.embeddings.isAvailable()) return null;
    try {
      const [vec] = await this.embeddings.embed([text]);
      return vec ?? null;
    } catch (err) {
      this.logger.warn(`embedding skipped: ${(err as Error).message}`);
      return null;
    }
  }

  vectorParam(vec: number[]): SQL {
    return sql`${JSON.stringify(vec)}::vector`;
  }

  /** Minimum comparable listings before a category's median is trustworthy for anomaly detection. */
  private static readonly MIN_COMPARABLES = 5;

  async categoryMedianCents(categoryId?: string | null): Promise<number> {
    if (!categoryId) return 0;
    const rows = await this.drizzle.db
      .select({ p: products.priceCents })
      .from(products)
      .where(and(eq(products.categoryId, categoryId), eq(products.status, 'ACTIVE')))
      .orderBy(asc(products.priceCents))
      .limit(200);
    // Too few comparables → don't judge price anomaly (avoids false positives on thin categories).
    if (rows.length < ProductsService.MIN_COMPARABLES) return 0;
    const mid = Math.floor(rows.length / 2);
    return rows.length % 2
      ? rows[mid].p
      : Math.round((rows[mid - 1].p + rows[mid].p) / 2);
  }

  // ── Writes ────────────────────────────────────────────────────────────────
  async create(
    seller: { id: string; trustScore: number },
    dto: CreateProductDto,
  ): Promise<Product & { images: string[]; reviewReasons?: string[] }> {
    if (dto.categoryId) await this.categories.requireById(dto.categoryId);

    const median = await this.categoryMedianCents(dto.categoryId);
    const fraud = await this.fraud.scoreListing({
      title: dto.title,
      description: dto.description ?? '',
      priceCents: dto.priceCents,
      categoryMedianCents: median,
      sellerTrust: seller.trustScore,
    });

    const embedding = await this.embed(this.buildEmbedText(dto));

    let status: Product['status'] = 'ACTIVE';
    if (fraud.riskScore >= FRAUD_REVIEW_THRESHOLD) status = 'PENDING_REVIEW';
    else if (dto.stock === 0) status = 'SOLD_OUT';

    const [created] = await this.drizzle.db
      .insert(products)
      .values({
        sellerId: seller.id,
        categoryId: dto.categoryId ?? null,
        title: dto.title,
        description: dto.description ?? '',
        priceCents: dto.priceCents,
        currency: dto.currency ?? 'INR',
        condition: dto.condition,
        stock: dto.stock,
        isFirstParty: false,
        status,
        riskScore: fraud.riskScore,
        embedding,
      })
      .returning();

    const images = await this.replaceImages(created.id, dto.imageUrls ?? []);
    return {
      ...created,
      images,
      ...(status === 'PENDING_REVIEW' ? { reviewReasons: fraud.reasons } : {}),
    };
  }

  async update(sellerId: string, id: string, dto: UpdateProductDto): Promise<Product> {
    const existing = await this.ownedOrThrow(sellerId, id);

    const title = dto.title ?? existing.title;
    const description = dto.description ?? existing.description;
    const priceCents = dto.priceCents ?? existing.priceCents;
    const categoryId = dto.categoryId ?? existing.categoryId;
    if (dto.categoryId) await this.categories.requireById(dto.categoryId);

    // Re-embed + re-score when content/price changes.
    const contentChanged =
      dto.title !== undefined || dto.description !== undefined || dto.priceCents !== undefined;
    let embedding = existing.embedding;
    let riskScore = existing.riskScore;
    let status = existing.status;

    if (contentChanged) {
      embedding = (await this.embed(this.buildEmbedText({ title, description }))) ?? embedding;
      const median = await this.categoryMedianCents(categoryId);
      const [seller] = await this.drizzle.db
        .select({ t: sellers.trustScore })
        .from(sellers)
        .where(eq(sellers.id, sellerId))
        .limit(1);
      const fraud = await this.fraud.scoreListing({
        title,
        description: description ?? '',
        priceCents,
        categoryMedianCents: median,
        sellerTrust: seller?.t ?? 0,
      });
      riskScore = fraud.riskScore;
      if (riskScore >= FRAUD_REVIEW_THRESHOLD) status = 'PENDING_REVIEW';
      else if (status === 'PENDING_REVIEW') status = 'ACTIVE';
    }

    const stock = dto.stock ?? existing.stock;
    if (status === 'ACTIVE' && stock === 0) status = 'SOLD_OUT';
    if (status === 'SOLD_OUT' && stock > 0) status = 'ACTIVE';

    const [updated] = await this.drizzle.db
      .update(products)
      .set({
        title,
        description,
        priceCents,
        categoryId,
        condition: dto.condition ?? existing.condition,
        stock,
        embedding,
        riskScore,
        status,
        updatedAt: new Date(),
      })
      .where(eq(products.id, id))
      .returning();

    if (dto.imageUrls) await this.replaceImages(id, dto.imageUrls);
    return updated;
  }

  async remove(sellerId: string, id: string): Promise<void> {
    await this.ownedOrThrow(sellerId, id);
    // Soft-delete to preserve order history integrity.
    await this.drizzle.db
      .update(products)
      .set({ status: 'DISABLED' })
      .where(eq(products.id, id));
  }

  private async replaceImages(productId: string, urls: string[]): Promise<string[]> {
    await this.drizzle.db.delete(productImages).where(eq(productImages.productId, productId));
    if (urls.length === 0) return [];
    await this.drizzle.db
      .insert(productImages)
      .values(urls.map((url, i) => ({ productId, url, position: i })));
    return urls;
  }

  private async ownedOrThrow(sellerId: string, id: string): Promise<Product> {
    const [row] = await this.drizzle.db
      .select()
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    if (!row) throw new NotFoundException('Product not found');
    if (row.sellerId !== sellerId) throw new ForbiddenException('Not your product');
    return row;
  }

  // ── Reads ─────────────────────────────────────────────────────────────────
  async getPublic(id: string) {
    const [row] = await this.drizzle.db
      .select({
        p: products,
        sellerId: sellers.id,
        sellerName: sellers.businessName,
        sellerTrust: sellers.trustScore,
        sellerVerifiedPhone: sellers.phoneVerified,
      })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(and(eq(products.id, id), inArray(products.status, ['ACTIVE', 'SOLD_OUT'])))
      .limit(1);
    if (!row) throw new NotFoundException('Product not found');

    const images = await this.imagesFor([id]);
    const similar = await this.similar(row.p, 6);
    return {
      id: row.p.id,
      title: row.p.title,
      description: row.p.description,
      priceCents: row.p.priceCents,
      currency: row.p.currency,
      condition: row.p.condition,
      stock: row.p.stock,
      status: row.p.status,
      isFirstParty: row.p.isFirstParty,
      categoryId: row.p.categoryId,
      images: images.get(id) ?? [],
      seller: {
        id: row.sellerId,
        name: row.sellerName,
        trustScore: row.sellerTrust,
        phoneVerified: row.sellerVerifiedPhone,
      },
      similar,
    };
  }

  async similar(product: Product, limit: number): Promise<ProductCard[]> {
    if (product.embedding) {
      const distance = sql<number>`${products.embedding} <=> ${this.vectorParam(product.embedding as number[])}`;
      const rows = await this.drizzle.db
        .select({
          p: products,
          sellerName: sellers.businessName,
          sellerTrust: sellers.trustScore,
        })
        .from(products)
        .innerJoin(sellers, eq(products.sellerId, sellers.id))
        .where(and(eq(products.status, 'ACTIVE'), ne(products.id, product.id)))
        .orderBy(distance)
        .limit(limit);
      return this.toCards(rows);
    }
    // Fallback: same category, newest.
    const rows = await this.drizzle.db
      .select({ p: products, sellerName: sellers.businessName, sellerTrust: sellers.trustScore })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(
        and(
          eq(products.status, 'ACTIVE'),
          ne(products.id, product.id),
          product.categoryId ? eq(products.categoryId, product.categoryId) : sql`true`,
        ),
      )
      .orderBy(desc(products.createdAt))
      .limit(limit);
    return this.toCards(rows);
  }

  async listPublic(q: ListProductsQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const conds: SQL[] = [eq(products.status, 'ACTIVE')];
    if (q.categoryId) conds.push(eq(products.categoryId, q.categoryId));
    if (q.condition) conds.push(eq(products.condition, q.condition));
    if (q.minPrice !== undefined) conds.push(gte(products.priceCents, q.minPrice));
    if (q.maxPrice !== undefined) conds.push(lte(products.priceCents, q.maxPrice));
    if (q.minTrust !== undefined) conds.push(gte(sellers.trustScore, q.minTrust));
    if (q.q) {
      // Tokenise so any meaningful term can match (not just the whole phrase).
      const terms = q.q
        .split(/\s+/)
        .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
        .filter((t) => t.length >= 2)
        .slice(0, 8);
      const termConds = (terms.length ? terms : [q.q]).flatMap((t) => [
        ilike(products.title, `%${t}%`),
        ilike(products.description, `%${t}%`),
      ]);
      conds.push(or(...termConds)!);
    }
    const where = and(...conds);

    const orderBy =
      q.sort === 'price_asc'
        ? asc(products.priceCents)
        : q.sort === 'price_desc'
          ? desc(products.priceCents)
          : desc(products.createdAt);

    const rows = await this.drizzle.db
      .select({ p: products, sellerName: sellers.businessName, sellerTrust: sellers.trustScore })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(where)
      .orderBy(orderBy)
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const [{ total }] = await this.drizzle.db
      .select({ total: sql<number>`count(*)::int` })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(where);

    const cards = await this.toCards(rows);
    return { items: cards, page, pageSize, total };
  }

  /** Returns cards for the given ids, preserving the input order (for ranked results). */
  async cardsByIds(ids: string[]): Promise<ProductCard[]> {
    if (ids.length === 0) return [];
    const rows = await this.drizzle.db
      .select({ p: products, sellerName: sellers.businessName, sellerTrust: sellers.trustScore })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(inArray(products.id, ids));
    const cards = await this.toCards(rows);
    const byId = new Map(cards.map((c) => [c.id, c]));
    return ids.map((id) => byId.get(id)).filter((c): c is ProductCard => !!c);
  }

  async sellerProducts(sellerId: string): Promise<ProductCard[]> {
    const rows = await this.drizzle.db
      .select({ p: products, sellerName: sellers.businessName, sellerTrust: sellers.trustScore })
      .from(products)
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(eq(products.sellerId, sellerId))
      .orderBy(desc(products.createdAt));
    return this.toCards(rows);
  }

  // ── Shaping ───────────────────────────────────────────────────────────────
  private async imagesFor(productIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (productIds.length === 0) return map;
    const imgs = await this.drizzle.db
      .select()
      .from(productImages)
      .where(inArray(productImages.productId, productIds))
      .orderBy(asc(productImages.position));
    for (const img of imgs) {
      const arr = map.get(img.productId) ?? [];
      arr.push(img.url);
      map.set(img.productId, arr);
    }
    return map;
  }

  private async toCards(
    rows: { p: Product; sellerName: string; sellerTrust: number }[],
  ): Promise<ProductCard[]> {
    const images = await this.imagesFor(rows.map((r) => r.p.id));
    return rows.map((r) => ({
      id: r.p.id,
      title: r.p.title,
      priceCents: r.p.priceCents,
      currency: r.p.currency,
      condition: r.p.condition,
      stock: r.p.stock,
      status: r.p.status,
      isFirstParty: r.p.isFirstParty,
      image: images.get(r.p.id)?.[0] ?? null,
      seller: { id: r.p.sellerId, name: r.sellerName, trustScore: r.sellerTrust },
    }));
  }
}
