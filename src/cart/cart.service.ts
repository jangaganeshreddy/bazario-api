import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DrizzleService } from '../db/drizzle.service.js';
import { cartItems, carts, productImages, products, sellers } from '../db/schema.js';

@Injectable()
export class CartService {
  constructor(private readonly drizzle: DrizzleService) {}

  private async getOrCreateCartId(userId: string): Promise<string> {
    const existing = await this.drizzle.db
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.userId, userId))
      .limit(1);
    if (existing[0]) return existing[0].id;
    const [created] = await this.drizzle.db
      .insert(carts)
      .values({ userId })
      .returning({ id: carts.id });
    return created.id;
  }

  async getCart(userId: string) {
    const cartId = await this.getOrCreateCartId(userId);
    const rows = await this.drizzle.db
      .select({
        itemId: cartItems.id,
        quantity: cartItems.quantity,
        productId: products.id,
        title: products.title,
        priceCents: products.priceCents,
        currency: products.currency,
        stock: products.stock,
        status: products.status,
        sellerId: sellers.id,
        sellerName: sellers.businessName,
      })
      .from(cartItems)
      .innerJoin(products, eq(cartItems.productId, products.id))
      .innerJoin(sellers, eq(products.sellerId, sellers.id))
      .where(eq(cartItems.cartId, cartId))
      .orderBy(asc(cartItems.id));

    const images = await this.firstImages(rows.map((r) => r.productId));
    const items = rows.map((r) => ({
      itemId: r.itemId,
      productId: r.productId,
      title: r.title,
      priceCents: r.priceCents,
      currency: r.currency,
      quantity: r.quantity,
      stock: r.stock,
      purchasable: r.status === 'ACTIVE' && r.stock >= r.quantity,
      image: images.get(r.productId) ?? null,
      seller: { id: r.sellerId, name: r.sellerName },
      lineTotalCents: r.priceCents * r.quantity,
    }));
    const subtotalCents = items
      .filter((i) => i.purchasable)
      .reduce((s, i) => s + i.lineTotalCents, 0);
    return { cartId, items, itemCount: items.length, subtotalCents };
  }

  async addItem(userId: string, productId: string, quantity: number) {
    const product = await this.purchasableProduct(productId);
    const cartId = await this.getOrCreateCartId(userId);

    const [existing] = await this.drizzle.db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.productId, productId)))
      .limit(1);

    const desired = (existing?.quantity ?? 0) + quantity;
    if (desired > product.stock) {
      throw new BadRequestException(`Only ${product.stock} in stock`);
    }

    if (existing) {
      await this.drizzle.db
        .update(cartItems)
        .set({ quantity: desired })
        .where(eq(cartItems.id, existing.id));
    } else {
      await this.drizzle.db.insert(cartItems).values({ cartId, productId, quantity });
    }
    await this.touch(cartId);
    return this.getCart(userId);
  }

  async updateItem(userId: string, itemId: string, quantity: number) {
    const cartId = await this.getOrCreateCartId(userId);
    const [item] = await this.drizzle.db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)))
      .limit(1);
    if (!item) throw new NotFoundException('Cart item not found');

    const product = await this.purchasableProduct(item.productId);
    if (quantity > product.stock) throw new BadRequestException(`Only ${product.stock} in stock`);

    await this.drizzle.db
      .update(cartItems)
      .set({ quantity })
      .where(eq(cartItems.id, itemId));
    await this.touch(cartId);
    return this.getCart(userId);
  }

  async removeItem(userId: string, itemId: string) {
    const cartId = await this.getOrCreateCartId(userId);
    const deleted = await this.drizzle.db
      .delete(cartItems)
      .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)))
      .returning({ id: cartItems.id });
    if (deleted.length === 0) throw new NotFoundException('Cart item not found');
    await this.touch(cartId);
    return this.getCart(userId);
  }

  async clear(userId: string): Promise<void> {
    const cartId = await this.getOrCreateCartId(userId);
    await this.drizzle.db.delete(cartItems).where(eq(cartItems.cartId, cartId));
  }

  private async purchasableProduct(productId: string) {
    const [p] = await this.drizzle.db
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!p) throw new NotFoundException('Product not found');
    if (p.status !== 'ACTIVE') throw new ForbiddenException('Product is not available');
    return p;
  }

  private async touch(cartId: string): Promise<void> {
    await this.drizzle.db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
  }

  private async firstImages(productIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (productIds.length === 0) return map;
    const imgs = await this.drizzle.db
      .select()
      .from(productImages)
      .where(inArray(productImages.productId, productIds))
      .orderBy(asc(productImages.position));
    for (const img of imgs) if (!map.has(img.productId)) map.set(img.productId, img.url);
    return map;
  }
}
