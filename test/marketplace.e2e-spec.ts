import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { DrizzleService } from '../src/db/drizzle.service.js';
import { categories } from '../src/db/schema.js';

describe('Marketplace flow (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let categoryId: string;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function registerAndLogin(email: string) {
    const password = 'secret12345';
    await request(app.getHttpServer()).post('/api/auth/register').send({ email, password }).expect(201);
    const res = await request(app.getHttpServer()).post('/api/auth/login').send({ email, password }).expect(200);
    return res.body.tokens as { accessToken: string; refreshToken: string };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = request(app.getHttpServer());

    // Seed one category directly (no public category-creation endpoint).
    const db = app.get(DrizzleService).db;
    const [cat] = await db
      .insert(categories)
      .values({ name: 'Electronics', slug: 'electronics' })
      .returning();
    categoryId = cat.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('runs the full seller → buyer journey', async () => {
    // ── Seller onboarding ────────────────────────────────────────────────
    const seller = await registerAndLogin('seller@test.com');

    await http
      .post('/api/sellers/apply')
      .set(auth(seller.accessToken))
      .send({ businessName: 'Gadget Hub' })
      .expect(201);

    // Role changed to SELLER → refresh to get an updated token.
    const refreshed = await http
      .post('/api/auth/refresh')
      .send({ refreshToken: seller.refreshToken })
      .expect(200);
    const sellerToken = refreshed.body.tokens.accessToken as string;
    expect(refreshed.body.user.role).toBe('SELLER');

    // Cannot publish before phone verification.
    await http
      .post('/api/products')
      .set(auth(sellerToken))
      .send({ title: 'Wireless Earbuds', priceCents: 299900, condition: 'NEW', stock: 5, categoryId })
      .expect(403);

    // Verify phone (demo OTP), then publish.
    await http
      .post('/api/sellers/verify-phone')
      .set(auth(sellerToken))
      .send({ otp: '123456' })
      .expect(201);

    const created = await http
      .post('/api/products')
      .set(auth(sellerToken))
      .send({
        title: 'Wireless Earbuds Pro',
        description: 'Noise-cancelling, 30h battery',
        priceCents: 299900,
        condition: 'NEW',
        stock: 3,
        categoryId,
      })
      .expect(201);
    expect(created.body.status).toBe('ACTIVE');
    const productId = created.body.id as string;

    // ── Public discovery ─────────────────────────────────────────────────
    const list = await http.get('/api/products').expect(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    expect(list.body.items[0].seller.name).toBe('Gadget Hub');

    const detail = await http.get(`/api/products/${productId}`).expect(200);
    expect(detail.body.title).toBe('Wireless Earbuds Pro');
    expect(detail.body.seller.trustScore).toBeGreaterThan(0);

    // AI search (keyword fallback when no AI key) still returns real products.
    const search = await http.post('/api/search/ai').send({ query: 'earbuds' }).expect(200);
    expect(search.body.mode).toBe('keyword');
    expect(search.body.items.length).toBeGreaterThanOrEqual(1);

    // ── Buyer purchase ───────────────────────────────────────────────────
    const buyer = await registerAndLogin('buyer@test.com');

    // Over-stock guard.
    await http
      .post('/api/cart/items')
      .set(auth(buyer.accessToken))
      .send({ productId, quantity: 99 })
      .expect(400);

    const cart = await http
      .post('/api/cart/items')
      .set(auth(buyer.accessToken))
      .send({ productId, quantity: 2 })
      .expect(201);
    expect(cart.body.subtotalCents).toBe(599800);

    const checkout = await http
      .post('/api/checkout')
      .set(auth(buyer.accessToken))
      .set('Idempotency-Key', 'test-key-1')
      .expect(201);
    expect(checkout.body.mode).toBe('dev');
    const orderId = checkout.body.orderId as string;

    // Idempotency: same key → same order.
    const retry = await http
      .post('/api/checkout')
      .set(auth(buyer.accessToken))
      .set('Idempotency-Key', 'test-key-1')
      .expect(201);
    expect(retry.body.orderId).toBe(orderId);

    // Confirm payment (dev path), then stock is decremented.
    await http.post(`/api/orders/${orderId}/confirm-dev`).set(auth(buyer.accessToken)).expect(200);

    const afterPay = await http.get(`/api/products/${productId}`).expect(200);
    expect(afterPay.body.stock).toBe(1); // 3 - 2

    const orders = await http.get('/api/orders').set(auth(buyer.accessToken)).expect(200);
    expect(orders.body[0].status).toBe('PAID');
    expect(orders.body[0].items[0].quantity).toBe(2);

    // ── Seller fulfilment ────────────────────────────────────────────────
    const sellerOrders = await http.get('/api/seller/orders').set(auth(sellerToken)).expect(200);
    expect(sellerOrders.body.length).toBe(1);
    const itemId = sellerOrders.body[0].itemId as string;

    await http.patch(`/api/seller/orders/${itemId}`).set(auth(sellerToken)).expect(200);
    const afterShip = await http.get('/api/orders').set(auth(buyer.accessToken)).expect(200);
    expect(afterShip.body[0].status).toBe('SHIPPED');

    // ── Trust & Safety: buyer reports, admin sees it ─────────────────────
    await http
      .post('/api/reports')
      .set(auth(buyer.accessToken))
      .send({ productId, reason: 'Item not as described' })
      .expect(201);

    // Recommendations endpoint responds (cold-start → trending).
    const recs = await http.get('/api/recommendations').expect(200);
    expect(Array.isArray(recs.body)).toBe(true);
  });

  it('blocks non-sellers from seller-only routes', async () => {
    const buyer = await registerAndLogin('buyer2@test.com');
    await http
      .post('/api/products')
      .set(auth(buyer.accessToken))
      .send({ title: 'Hack Attempt', priceCents: 1000, condition: 'NEW', stock: 1 })
      .expect(403);
  });
});
