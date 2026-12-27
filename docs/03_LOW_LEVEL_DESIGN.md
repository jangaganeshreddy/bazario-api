# Bazario — Low-Level Design (LLD): Backend, Frontend & Database

> Companion to Doc 01/02. This is the **implementation blueprint**: database schema (with ER diagram),
> backend module/endpoint/service design, frontend structure, and the key algorithms. It is detailed enough
> to start coding directly.

---

## 1. Database Design (Data Tier)

### 1.1 ER Diagram
```mermaid
erDiagram
    USERS ||--o| SELLERS : "can become"
    USERS ||--o{ ORDERS : places
    USERS ||--o{ CARTS : has
    USERS ||--o{ USER_EVENTS : generates
    USERS ||--o{ REPORTS : files
    USERS ||--o{ PRICE_ALERTS : saves
    SELLERS ||--o{ PRODUCTS : lists
    CATEGORIES ||--o{ PRODUCTS : classifies
    PRODUCTS ||--o{ PRODUCT_IMAGES : has
    PRODUCTS ||--o{ ORDER_ITEMS : "appears in"
    PRODUCTS ||--o{ REPORTS : "about"
    CARTS ||--o{ CART_ITEMS : contains
    PRODUCTS ||--o{ CART_ITEMS : "in"
    ORDERS ||--o{ ORDER_ITEMS : contains
    SELLERS ||--o{ ORDER_ITEMS : fulfils

    USERS {
      uuid id PK
      string email UK
      string password_hash
      enum role "BUYER|SELLER|ADMIN"
      timestamptz created_at
    }
    SELLERS {
      uuid id PK
      uuid user_id FK,UK
      string business_name
      bool email_verified
      bool phone_verified
      enum kyc_status "NONE|PENDING|APPROVED|REJECTED"
      int trust_score "0-100"
      enum status "ACTIVE|SUSPENDED"
      timestamptz created_at
    }
    CATEGORIES {
      uuid id PK
      string name UK
      uuid parent_id FK "nullable"
    }
    PRODUCTS {
      uuid id PK
      uuid seller_id FK
      uuid category_id FK
      string title
      text description
      int price_cents
      string currency
      enum condition "NEW|USED"
      int stock
      bool is_first_party
      enum status "DRAFT|PENDING_REVIEW|ACTIVE|SOLD_OUT|DISABLED"
      int risk_score "0-100"
      vector embedding "pgvector"
      timestamptz created_at
      timestamptz updated_at
    }
    PRODUCT_IMAGES {
      uuid id PK
      uuid product_id FK
      string url
      int position
    }
    CARTS {
      uuid id PK
      uuid user_id FK
      timestamptz updated_at
    }
    CART_ITEMS {
      uuid id PK
      uuid cart_id FK
      uuid product_id FK
      int quantity
    }
    ORDERS {
      uuid id PK
      uuid buyer_id FK
      int total_cents
      enum status "PENDING|PAID|SHIPPED|DELIVERED|CANCELLED"
      string stripe_session_id UK
      string idempotency_key UK
      timestamptz created_at
    }
    ORDER_ITEMS {
      uuid id PK
      uuid order_id FK
      uuid product_id FK
      uuid seller_id FK
      int unit_price_cents
      int quantity
      enum fulfilment "PENDING|SHIPPED|DELIVERED"
    }
    USER_EVENTS {
      uuid id PK
      uuid user_id FK
      enum type "VIEW|SEARCH|ADD_CART"
      uuid product_id FK "nullable"
      text query "nullable"
      timestamptz created_at
    }
    REPORTS {
      uuid id PK
      uuid reporter_id FK
      uuid product_id FK "nullable"
      uuid seller_id FK "nullable"
      text reason
      enum status "OPEN|REVIEWED|ACTIONED|DISMISSED"
      timestamptz created_at
    }
    PRICE_ALERTS {
      uuid id PK
      uuid user_id FK
      text query
      uuid category_id FK "nullable"
      int target_price_cents
      bool active
      timestamptz created_at
    }
```

### 1.2 Key constraints, indexes & integrity rules
- **Money as integer cents** (`price_cents`), never floats — avoids rounding bugs.
- `products.stock >= 0` **CHECK**; stock decrement guarded inside the order transaction (no overselling).
- `orders.idempotency_key` **UNIQUE** and `orders.stripe_session_id` **UNIQUE** → no duplicate orders.
- Indexes: `products(status, category_id)`, `products(seller_id)`, `products(price_cents)`,
  GIN/trigram on `products(title)` for keyword search, **IVFFlat/HNSW on `products.embedding`** for ANN,
  `order_items(seller_id)` (seller queue), `user_events(user_id, created_at)` (recs).
- `order_items.seller_id` is **denormalised** onto the line (copied at purchase) so a seller's queue and
  historical payout are stable even if the product later changes — **this is how one order spans many sellers**.
- Foreign keys with sensible `ON DELETE` (restrict deletes that would orphan orders; soft-delete products via `status=DISABLED`).

---

## 2. Backend LLD (Application Tier — NestJS)

### 2.1 Module map (modular monolith)
```
bazario-api/src
├── main.ts                      # bootstrap, global pipes/filters/guards
├── common/                      # DTO base, exception filter, logging interceptor, guards
│   ├── guards/ (JwtAuthGuard, RolesGuard, OwnershipGuard)
│   ├── interceptors/ (LoggingInterceptor, RequestIdInterceptor)
│   ├── filters/ (AllExceptionsFilter)  # → {code,message,details}
│   └── decorators/ (@Roles, @CurrentUser)
├── config/                      # env schema validation (zod/joi)
├── db/ (schema.ts [Drizzle], SQL migrations in /drizzle, DrizzleService)
├── auth/        (controller, service, strategies: jwt+refresh)
├── users/
├── sellers/     (onboarding, trust-score service)
├── catalog/     (products, images, categories)
├── search/      (keyword + ai-search + recommend)
├── cart/
├── orders/
├── payments/    (stripe service + webhook controller)
├── ai/          (LlmProvider interface + GeminiAdapter: embed/chat/vision)
├── trust-safety/(fraud scoring, reports, admin review)
├── notifications/(email service, alert cron)
└── health/      (/health)
```

### 2.2 Layering (every module)
`Controller` (HTTP + DTO validation) → `Service` (business logic + transactions) → `Drizzle`
(data). External calls (Stripe, Gemini, Storage, Email) sit behind **interfaces/adapters** so they're
mockable and swappable (e.g. `LlmProvider` → Gemini today, Claude/OpenAI in prod).

### 2.3 REST API surface (representative; all JSON, JWT where noted 🔒)
```
# Auth
POST   /auth/register            {email,password}            → {user}
POST   /auth/login               {email,password}            → {access,refresh}
POST   /auth/refresh             {refresh}                   → {access}

# Sellers & Trust
POST   /sellers/apply            🔒BUYER  {business_name,...} → {seller(PENDING)}
POST   /sellers/verify-phone     🔒       {otp}              → {phone_verified}
GET    /sellers/:id              public                      → {seller public profile + trust_score}

# Catalog
GET    /products                 public  ?q&category&min&max&condition&sort&page → {items,page,total}
GET    /products/:id             public                      → {product, seller, images, similar[]}
POST   /products                 🔒SELLER {title,desc,price,category,condition,stock} → {product}
PATCH  /products/:id             🔒SELLER(owner)             → {product}
DELETE /products/:id             🔒SELLER(owner)|ADMIN       → {ok}
POST   /products/images/sign     🔒SELLER                    → {signed upload url}

# Discovery (AI)
POST   /search/ai                public  {query}             → {items[] with url, reason}
GET    /recommendations          🔒|anon(cookie)             → {items[]}

# AI assistant & listing
POST   /assistant/chat           public  {messages}          → {reply, products[]}   # tool-use grounded
POST   /ai/listing-draft         🔒SELLER {imageUrl?,hint}   → {title,description,category,priceRange}

# Cart & Checkout
GET    /cart                     🔒BUYER                     → {items[]}
POST   /cart/items               🔒BUYER {product_id,qty}    → {cart}
PATCH  /cart/items/:id           🔒BUYER {qty}               → {cart}
POST   /checkout                 🔒BUYER (Idempotency-Key)   → {stripe_url}
POST   /payments/webhook         Stripe-signed              → 200

# Orders
GET    /orders                   🔒BUYER                     → {orders[]}
GET    /seller/orders            🔒SELLER                    → {order_items[] (own only)}
PATCH  /seller/orders/:itemId    🔒SELLER {SHIPPED}          → {item}

# Trust & Safety / Admin
POST   /reports                  🔒        {product_id?,seller_id?,reason} → {report}
GET    /admin/review-queue       🔒ADMIN                     → {pending products, reports}
PATCH  /admin/products/:id       🔒ADMIN   {APPROVE|REJECT}  → {product}
PATCH  /admin/sellers/:id        🔒ADMIN   {SUSPEND}         → {seller}

# Alerts (stretch)
POST   /alerts                   🔒BUYER {query,target_price} → {alert}
```

### 2.4 Critical service logic

**Checkout (orders.service)** — pseudo:
```
createCheckout(userId, idemKey):
  existing = findOrderByIdemKey(idemKey); if existing: return existing.stripeUrl   # idempotent
  tx:
    items = loadCartItems(userId) with product FOR UPDATE                          # lock rows
    assert every item.stock >= qty and status==ACTIVE                              # no oversell
    session = stripe.createCheckoutSession(items)
    order = insert Order(PENDING, idemKey, session.id)
    insert OrderItems (copy unit_price, seller_id per line)
  return session.url
# stock is decremented on webhook PAID, inside a tx, re-checking availability
```

**Payment webhook (payments.controller)**:
```
verify Stripe signature (raw body)                      # reject forgeries
if event == checkout.session.completed:
  tx: order.status=PAID; for each item: product.stock -= qty (re-check >=0); if any fails -> refund+flag
  enqueue order-confirmation email
return 200 (idempotent on event id)
```

**Keyword search (search.service)**: SQL with trigram/`ILIKE` on title + filters + sort + keyset/offset
pagination; returns the same shape as AI search for a unified UI.

### 2.5 Security specifics (LLD)
- Passwords: argon2id; never logged. JWT access ~15 min, refresh rotated.
- `RolesGuard` + `OwnershipGuard` (loads resource, checks `seller_id === currentUser.sellerId`).
- All list endpoints paginated + max page size capped.
- Upload: backend issues **signed PUT url**; client uploads directly to storage; backend stores only the URL; validate content-type + size.
- Stripe webhook uses the **raw body** + signature secret.
- Throttle `/auth/*`, `/search/ai`, `/assistant/chat`, `/ai/listing-draft` (abuse + free-tier guard).

---

## 3. Frontend LLD (Presentation Tier — Next.js)

### 3.1 Route / page structure (App Router)
```
bazario-web/app
├── (shop)/
│   ├── page.tsx                      # Home: trending + "Recommended for you" + AI search bar
│   ├── search/page.tsx               # results (keyword + AI toggle)       [SSR]
│   ├── category/[slug]/page.tsx      # category browse                     [ISR]
│   └── product/[id]/page.tsx         # PDP: gallery, seller+trust badge, similar  [ISR]
├── (account)/
│   ├── login / register / page.tsx
│   ├── orders/page.tsx               # buyer order history
│   └── become-seller/page.tsx
├── (seller)/dashboard/
│   ├── page.tsx                      # trust score, metrics
│   ├── products/ (list, new, [id]/edit)   # new → AI listing assistant
│   └── orders/page.tsx               # seller order queue (own items)
├── (admin)/review/page.tsx           # review queue
├── cart/page.tsx
├── checkout/success|cancel/page.tsx
└── components/ (ui/ [shadcn], ProductCard, TrustBadge, AiSearchBar, AssistantWidget, ...)
```

### 3.2 Rendering strategy (performance)
| Page | Strategy | Why |
|---|---|---|
| Home, Category, PDP | **ISR** (revalidate) | SEO + served from CDN; most traffic never hits API/DB |
| Search results (AI) | **SSR / client fetch** | Query-dependent, personalised |
| Cart, Dashboard, Orders | **Client (CSR) + auth** | Private, interactive |

### 3.3 State & data
- **Server state:** TanStack Query (caching, retries, dedupe) against the API client.
- **Auth:** access token in memory + refresh in httpOnly cookie; a thin `apiClient` attaches Bearer + auto-refreshes on 401.
- **Cart:** server-backed (persists across devices) via `/cart`; optimistic UI updates.
- **Types:** shared DTO types generated from the API (OpenAPI) → end-to-end type safety.
- **Error/loading:** route-level `error.tsx` + `loading.tsx`, skeletons, toasts — no raw stack traces to users.

### 3.4 Key components
- `AiSearchBar` → `POST /search/ai`, renders grounded result cards with real links.
- `AssistantWidget` → streaming chat; renders `products[]` returned by tool-use as clickable cards.
- `AiListingForm` (seller) → upload image → `POST /ai/listing-draft` → prefill editable fields → publish.
- `TrustBadge` → colour-coded seller trust score + verification ticks on every ProductCard/PDP.
- `ProductCard`, `CartDrawer`, `OrderStatusStepper`, `ReviewQueueTable` (admin).

---

## 4. Key Algorithms (LLD)

### 4.1 Semantic search (FR-D2)
```
1. embed(query) via Gemini  → qvec
2. SQL: SELECT ... FROM products
        WHERE status='ACTIVE' AND price_cents<=:max AND (filters)
        ORDER BY embedding <=> :qvec   (cosine distance, pgvector ANN)
        LIMIT K
3. (optional) LLM re-rank top-K grounded in retrieved rows → reasons
4. return rows (id,title,price,seller,trust,url)   # links always real
```

### 4.2 Recommendations (FR-D3)
```
profileVec = mean(embedding of last N viewed/added products for user)   # or category-pop fallback
candidates = pgvector ANN(profileVec) excluding already-viewed, status=ACTIVE
boost by seller trust_score; return top-K   # cold start → trending/newest
```

### 4.3 Trust score (FR-B3) — weighted, 0–100 (details in Doc 04)
```
score = w1*verification + w2*accountAgeFactor + w3*fulfilmentRate
       - w4*disputeRate - w5*openReportsFactor ; clamp 0..100
recomputed on events (order delivered, report filed) + nightly cron
```

### 4.4 Fraud / scam scoring on listing (FR-I1)
```
priceAnomaly = z-score of price vs category median (too-low = classic scam signal)
textRisk     = Gemini classifier(title+desc) → {scam probability, reasons}
risk_score   = combine(priceAnomaly, textRisk, newSellerFactor)
if risk_score >= THRESHOLD → status=PENDING_REVIEW (hidden until admin approves)
```

---

## 5. Environment & Config (per repo)
```
bazario-api/.env     DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET,
                     GEMINI_API_KEY, STRIPE_SECRET, STRIPE_WEBHOOK_SECRET,
                     STORAGE_KEY, RESEND_API_KEY, FRONTEND_ORIGIN
bazario-web/.env     NEXT_PUBLIC_API_URL, NEXT_PUBLIC_STRIPE_PK
```
- Config validated at boot (zod/joi); app refuses to start with missing/invalid env.
- CORS locked to the frontend origin; HTTPS everywhere.

---

## 6. Testing Strategy (keeps it "beta", not "toy")
- **Unit:** trust score, fraud scoring, checkout stock math (pure functions, fast).
- **Integration:** auth flow, product CRUD + ownership, checkout happy-path + idempotency + oversell-prevention (test DB).
- **Contract:** OpenAPI types shared with frontend; Postman/collection smoke tests for critical endpoints.
- **E2E (if time):** one Playwright flow — seller lists (AI) → buyer AI-search → buy → both see order.
- **Manual QA checklist** mirrors the Definition of Done (Doc 01 §10).

---

## 7. Seed / Demo Data
- 1 Admin, ~4 sellers (varied trust), 1 first-party "Bazario" store, ~40–60 products across 5 categories with real images + embeddings precomputed.
- Includes **1 deliberately fraudulent listing** (absurd price + scammy text) to demo the fraud flow landing in `PENDING_REVIEW`.
- Stripe test cards documented in README.

*AI internals, prompts, grounding/anti-hallucination, and the full trust & fraud model are in Doc 04.*
