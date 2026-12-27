import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';

/**
 * Bazario relational schema (Data tier). Money is stored as integer *cents*.
 * Embeddings use pgvector (768 dims = Gemini text-embedding-004).
 * Vector ANN index is added on the real DB via SQL (see README) — omitted here so
 * the same schema runs on embedded PGlite for tests without index-version issues.
 */

// ── Enums ───────────────────────────────────────────────────────────────────
export const roleEnum = pgEnum('role', ['BUYER', 'SELLER', 'ADMIN']);
export const kycStatusEnum = pgEnum('kyc_status', ['NONE', 'PENDING', 'APPROVED', 'REJECTED']);
export const sellerStatusEnum = pgEnum('seller_status', ['ACTIVE', 'SUSPENDED']);
export const conditionEnum = pgEnum('condition', ['NEW', 'USED']);
export const productStatusEnum = pgEnum('product_status', [
  'DRAFT',
  'PENDING_REVIEW',
  'ACTIVE',
  'SOLD_OUT',
  'DISABLED',
]);
export const orderStatusEnum = pgEnum('order_status', [
  'PENDING',
  'PAID',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
]);
export const fulfilmentEnum = pgEnum('fulfilment', ['PENDING', 'SHIPPED', 'DELIVERED']);
export const eventTypeEnum = pgEnum('event_type', ['VIEW', 'SEARCH', 'ADD_CART']);
export const reportStatusEnum = pgEnum('report_status', [
  'OPEN',
  'REVIEWED',
  'ACTIONED',
  'DISMISSED',
]);

// ── Users ───────────────────────────────────────────────────────────────────
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull().default('BUYER'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Sellers ─────────────────────────────────────────────────────────────────
export const sellers = pgTable('sellers', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  businessName: varchar('business_name', { length: 160 }).notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  phoneVerified: boolean('phone_verified').notNull().default(false),
  kycStatus: kycStatusEnum('kyc_status').notNull().default('NONE'),
  trustScore: integer('trust_score').notNull().default(0),
  status: sellerStatusEnum('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Categories ──────────────────────────────────────────────────────────────
export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 120 }).notNull().unique(),
  slug: varchar('slug', { length: 140 }).notNull().unique(),
  parentId: uuid('parent_id'),
});

// ── Products ────────────────────────────────────────────────────────────────
export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description').notNull().default(''),
    priceCents: integer('price_cents').notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    condition: conditionEnum('condition').notNull().default('NEW'),
    stock: integer('stock').notNull().default(0),
    isFirstParty: boolean('is_first_party').notNull().default(false),
    status: productStatusEnum('status').notNull().default('DRAFT'),
    riskScore: integer('risk_score').notNull().default(0),
    embedding: vector('embedding', { dimensions: 384 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('products_status_category_idx').on(t.status, t.categoryId),
    index('products_seller_idx').on(t.sellerId),
    index('products_price_idx').on(t.priceCents),
    check('products_price_nonneg', sql`${t.priceCents} >= 0`),
    check('products_stock_nonneg', sql`${t.stock} >= 0`),
  ],
);

export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [index('product_images_product_idx').on(t.productId)],
);

// ── Cart ────────────────────────────────────────────────────────────────────
export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
  },
  (t) => [
    uniqueIndex('cart_items_cart_product_uq').on(t.cartId, t.productId),
    check('cart_items_qty_pos', sql`${t.quantity} > 0`),
  ],
);

// ── Orders ──────────────────────────────────────────────────────────────────
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    totalCents: integer('total_cents').notNull(),
    status: orderStatusEnum('status').notNull().default('PENDING'),
    stripeSessionId: varchar('stripe_session_id', { length: 255 }).unique(),
    idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('orders_buyer_idx').on(t.buyerId)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    // Denormalised at purchase time so a seller's queue/payout is stable.
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id, { onDelete: 'restrict' }),
    unitPriceCents: integer('unit_price_cents').notNull(),
    quantity: integer('quantity').notNull(),
    fulfilment: fulfilmentEnum('fulfilment').notNull().default('PENDING'),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    index('order_items_seller_idx').on(t.sellerId),
  ],
);

// ── Activity (for recommendations) ──────────────────────────────────────────
export const userEvents = pgTable(
  'user_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    type: eventTypeEnum('type').notNull(),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
    query: text('query'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_events_user_time_idx').on(t.userId, t.createdAt)],
);

// ── Trust & Safety ──────────────────────────────────────────────────────────
export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  reporterId: uuid('reporter_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
  sellerId: uuid('seller_id').references(() => sellers.id, { onDelete: 'cascade' }),
  reason: text('reason').notNull(),
  status: reportStatusEnum('status').notNull().default('OPEN'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Price alerts (stretch) ──────────────────────────────────────────────────
export const priceAlerts = pgTable('price_alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  query: text('query').notNull(),
  categoryId: uuid('category_id').references(() => categories.id),
  targetPriceCents: integer('target_price_cents').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Relations (enable Drizzle relational queries) ───────────────────────────
export const usersRelations = relations(users, ({ one, many }) => ({
  seller: one(sellers, { fields: [users.id], references: [sellers.userId] }),
  cart: one(carts, { fields: [users.id], references: [carts.userId] }),
  orders: many(orders),
}));

export const sellersRelations = relations(sellers, ({ one, many }) => ({
  user: one(users, { fields: [sellers.userId], references: [users.id] }),
  products: many(products),
}));

export const categoriesRelations = relations(categories, ({ many }) => ({
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  seller: one(sellers, { fields: [products.sellerId], references: [sellers.id] }),
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  images: many(productImages),
}));

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, { fields: [productImages.productId], references: [products.id] }),
}));

export const cartsRelations = relations(carts, ({ one, many }) => ({
  user: one(users, { fields: [carts.userId], references: [users.id] }),
  items: many(cartItems),
}));

export const cartItemsRelations = relations(cartItems, ({ one }) => ({
  cart: one(carts, { fields: [cartItems.cartId], references: [carts.id] }),
  product: one(products, { fields: [cartItems.productId], references: [products.id] }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  buyer: one(users, { fields: [orders.buyerId], references: [users.id] }),
  items: many(orderItems),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
  seller: one(sellers, { fields: [orderItems.sellerId], references: [sellers.id] }),
}));

// ── Inferred types (used across services) ───────────────────────────────────
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Seller = typeof sellers.$inferSelect;
export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Category = typeof categories.$inferSelect;

export const schema = {
  users,
  sellers,
  categories,
  products,
  productImages,
  carts,
  cartItems,
  orders,
  orderItems,
  userEvents,
  reports,
  priceAlerts,
  usersRelations,
  sellersRelations,
  categoriesRelations,
  productsRelations,
  productImagesRelations,
  cartsRelations,
  cartItemsRelations,
  ordersRelations,
  orderItemsRelations,
};
