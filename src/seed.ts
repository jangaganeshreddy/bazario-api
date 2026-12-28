import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { AppModule } from './app.module.js';
import { PasswordService } from './auth/password.service.js';
import { ProductsService } from './catalog/products.service.js';
import { DrizzleService } from './db/drizzle.service.js';
import {
  cartItems,
  carts,
  categories,
  orderItems,
  orders,
  priceAlerts,
  productImages,
  products,
  reports,
  sellers,
  userEvents,
  users,
} from './db/schema.js';
import { TrustScoreService } from './sellers/trust-score.service.js';

/**
 * Seeds a realistic demo dataset. Idempotent: wipes and reinserts.
 * Demo password for every account: "password123".
 */
async function seed() {
  const log = new Logger('seed');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  const drizzle = app.get(DrizzleService);
  const passwords = app.get(PasswordService);
  const productsSvc = app.get(ProductsService);
  const trust = app.get(TrustScoreService);
  const db = drizzle.db;

  log.log('Clearing existing data…');
  for (const t of [orderItems, orders, cartItems, carts, reports, priceAlerts, userEvents, productImages, products, sellers, users, categories]) {
    await db.delete(t);
  }

  const pwd = await passwords.hash('password123');

  // ── Categories ────────────────────────────────────────────────────────────
  const catRows = await db
    .insert(categories)
    .values([
      { name: 'Electronics', slug: 'electronics' },
      { name: 'Fashion', slug: 'fashion' },
      { name: 'Home & Kitchen', slug: 'home-kitchen' },
      { name: 'Books', slug: 'books' },
      { name: 'Sports & Outdoors', slug: 'sports-outdoors' },
    ])
    .returning();
  const cat = Object.fromEntries(catRows.map((c) => [c.slug, c.id]));

  // ── Admin ─────────────────────────────────────────────────────────────────
  await db.insert(users).values({ email: 'admin@bazario.test', passwordHash: pwd, role: 'ADMIN' });

  // ── Sellers (varied trust) ─────────────────────────────────────────────────
  async function makeSeller(email: string, businessName: string, opts: { phone: boolean; kyc: boolean; ageDays: number }) {
    const [u] = await db.insert(users).values({ email, passwordHash: pwd, role: 'SELLER' }).returning();
    const createdAt = new Date(Date.now() - opts.ageDays * 86_400_000);
    const [s] = await db
      .insert(sellers)
      .values({
        userId: u.id,
        businessName,
        emailVerified: true,
        phoneVerified: opts.phone,
        kycStatus: opts.kyc ? 'APPROVED' : 'NONE',
        createdAt,
      })
      .returning();
    await trust.recompute(s.id);
    const [fresh] = await db.select().from(sellers).where(eq(sellers.id, s.id));
    return fresh;
  }

  const official = await makeSeller('official@bazario.test', 'Bazario Official', { phone: true, kyc: true, ageDays: 400 });
  const trusted = await makeSeller('gadgethub@bazario.test', 'Gadget Hub', { phone: true, kyc: true, ageDays: 120 });
  const newbie = await makeSeller('newseller@bazario.test', 'Fresh Finds', { phone: true, kyc: false, ageDays: 2 });
  const risky = await makeSeller('deals@bazario.test', 'MegaDeals', { phone: false, kyc: false, ageDays: 0 });

  // ── Products ────────────────────────────────────────────────────────────────
  type P = Parameters<ProductsService['create']>[1];
  async function add(seller: { id: string; trustScore: number }, p: P, firstParty = false) {
    const created = await productsSvc.create(seller, p);
    if (firstParty) {
      await db.update(products).set({ isFirstParty: true }).where(eq(products.id, created.id));
    }
    return created;
  }

  // Verified, content-matched product photos (each image shows the actual product).
  // Sources: Unsplash & Pexels free-to-use CDNs; keys map 1:1 to the products below.
  const u = (id: string) => `https://images.unsplash.com/photo-${id}?w=600&q=80&auto=format&fit=crop`;
  const px = (id: string) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=600`;
  const IMAGES: Record<string, string> = {
    phone1: u('1511707171634-5f897ff02aa9'), // smartphone
    laptop1: u('1496181133206-80ce9b88a853'), // laptop
    earbuds: u('1590658268037-6bf12165a8df'), // wireless earbuds
    camera: u('1526170375885-4d8ecf77b99f'), // camera
    keyboard: u('1587829741301-dc798b83add3'), // keyboard
    shoes: u('1542291026-7eec264c27ff'), // running shoe
    wallet: u('1627123424574-724758594e93'), // leather wallet
    cookware: px('30981355'), // stainless steel cookware set
    mug: u('1514228742587-6b1558fcca3d'), // travel mug
    book: u('1544716278-ca5e3f4abd8c'), // open book
    fishing: px('39390834'), // fishing rods + reels combo
    scam: u('1510557880182-3d4d3cba35a5'), // smartphone (scam listing)
  };
  const img = (q: string) => [IMAGES[q] ?? u('1511707171634-5f897ff02aa9')];

  // Establish a realistic median in Electronics first.
  await add(official, { title: 'Bazario Smartphone X', description: '6.5" OLED, 128GB, dual camera', priceCents: 2499900, currency: 'INR', condition: 'NEW', stock: 25, categoryId: cat.electronics, imageUrls: img('phone1') }, true);
  await add(official, { title: 'Bazario Laptop Air 14', description: 'Thin & light, 16GB RAM, 512GB SSD', priceCents: 6999900, currency: 'INR', condition: 'NEW', stock: 15, categoryId: cat.electronics, imageUrls: img('laptop1') }, true);
  await add(trusted, { title: 'Wireless Earbuds Pro', description: 'Active noise cancelling, 30h battery, USB-C', priceCents: 299900, currency: 'INR', condition: 'NEW', stock: 40, categoryId: cat.electronics, imageUrls: img('earbuds') });
  await add(trusted, { title: '4K Action Camera', description: 'Waterproof, image-stabilised, great for hiking & travel', priceCents: 1299900, currency: 'INR', condition: 'NEW', stock: 12, categoryId: cat.electronics, imageUrls: img('camera') });
  await add(newbie, { title: 'Mechanical Keyboard RGB', description: 'Hot-swappable switches, compact 75% layout', priceCents: 549900, currency: 'INR', condition: 'NEW', stock: 8, categoryId: cat.electronics, imageUrls: img('keyboard') });

  // Fashion / Home / Books / Sports
  await add(trusted, { title: "Men's Running Shoes", description: 'Breathable, lightweight, for road running', priceCents: 399900, currency: 'INR', condition: 'NEW', stock: 30, categoryId: cat.fashion, imageUrls: img('shoes') });
  await add(newbie, { title: 'Leather Wallet', description: 'Genuine leather, slim bifold, gift-ready', priceCents: 149900, currency: 'INR', condition: 'NEW', stock: 50, categoryId: cat.fashion, imageUrls: img('wallet') });
  await add(official, { title: 'Stainless Steel Cookware Set', description: '5-piece induction-friendly set', priceCents: 599900, currency: 'INR', condition: 'NEW', stock: 20, categoryId: cat['home-kitchen'], imageUrls: img('cookware') }, true);
  await add(newbie, { title: 'Insulated Travel Mug', description: 'Keeps drinks hot 12h — perfect gift for a coffee lover', priceCents: 129900, currency: 'INR', condition: 'NEW', stock: 60, categoryId: cat['home-kitchen'], imageUrls: img('mug') });
  await add(trusted, { title: 'The Pragmatic Programmer', description: 'Classic software engineering book, like new', priceCents: 89900, currency: 'INR', condition: 'USED', stock: 5, categoryId: cat.books, imageUrls: img('book') });
  await add(newbie, { title: 'Fishing Rod Combo', description: 'Telescopic rod + reel, great starter kit for dad', priceCents: 249900, currency: 'INR', condition: 'NEW', stock: 14, categoryId: cat['sports-outdoors'], imageUrls: img('fishing') });

  // ── Fraud demo: absurdly cheap flagship → price anomaly → PENDING_REVIEW ────
  const scam = await add(risky, {
    title: 'Bazario Smartphone X (SEALED) - CLEARANCE',
    description: 'Brand new sealed. Limited stock! Contact me on WhatsApp to pay directly and save more!!!',
    priceCents: 49900, // ~₹499 vs ₹24,999 median
    currency: 'INR',
    condition: 'NEW',
    stock: 99,
    categoryId: cat.electronics,
    imageUrls: img('scam'),
  });

  const summary = await db.select().from(products);
  const pending = summary.filter((p) => p.status === 'PENDING_REVIEW').length;
  log.log(`Seeded: ${catRows.length} categories, 4 sellers, ${summary.length} products (${pending} held for review).`);
  log.log(`Fraud demo listing "${scam.title}" risk=${scam.riskScore} status=${scam.status}`);
  log.log('Demo logins (password "password123"): admin@bazario.test, gadgethub@bazario.test, deals@bazario.test, and buyers can self-register.');

  await app.close();
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
