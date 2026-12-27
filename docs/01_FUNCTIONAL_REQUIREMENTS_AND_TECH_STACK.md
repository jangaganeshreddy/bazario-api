# Bazario — Functional Requirements & Tech Stack (V1 / Beta)

> **Bazario** is a *trust-first, multi-vendor e-commerce marketplace* (Amazon-Marketplace + OLX hybrid).
> The platform sells **first-party inventory** *and* lets **third-party sellers** register and list
> products. Buyers shop a single unified catalog, buy through platform checkout, and are protected by a
> **seller-trust & fraud-detection layer**. AI powers **natural-language product search, personalised
> recommendations, a shopping assistant, and seller fraud-scoring**.

This document is the **source of truth for scope**. If a feature is not listed in "V1 In-Scope", it is
**explicitly deferred** (see §9) — that deliberate line is itself a signal of engineering maturity.

---

## 1. Product Vision & Positioning

| | |
|---|---|
| **One-liner** | A multi-vendor marketplace where *anyone* can sell in minutes, buyers trust *who* they buy from, and AI makes *finding the right product* conversational. |
| **Why this product** | It demonstrates the hardest, most relevant problems an e-commerce company actually solves: a **two-sided marketplace**, **payments**, **search relevance**, **recommendations**, and **trust & safety / fraud**. A single-vendor shop demonstrates none of these. |
| **The differentiator** | **Trust**. "Amazon-grade" seller verification + trust scoring + AI fraud detection, surfaced to the buyer at the point of decision. This is the thing most portfolio projects skip and the thing a real marketplace lives or dies on. |

### Personas
- **Buyer** — browses, searches (keyword + natural language), buys, tracks orders, reports bad sellers.
- **Seller** — registers, completes verification, lists products (AI-assisted), manages inventory, sees their orders and trust score.
- **Platform / Admin** — operates first-party store, reviews flagged sellers/listings, resolves disputes.

---

## 2. V1 In-Scope (the committed build)

### 2.1 Modules
1. **Identity & Access** — signup/login, roles (Buyer, Seller, Admin), JWT sessions, RBAC.
2. **Seller Onboarding & Trust** — seller application, email + phone (OTP) verification, KYC placeholder, **trust score**.
3. **Catalog & Listings** — product CRUD by sellers + first-party, images, categories, inventory/stock, "Sold by" attribution, first-party badge.
4. **Discovery** — keyword search, filters/sort, category browse, **AI natural-language search**, **recommendations**.
5. **Cart & Checkout** — multi-seller cart, Stripe **test-mode** checkout, idempotent order creation, inventory decrement.
6. **Orders** — buyer order history + status; seller order queue (only their line items).
7. **AI Assistant** — conversational shopping assistant that returns **real product links** via tool-use.
8. **AI Seller Listing** — photo + a few words → generated title, description, category, suggested price.
9. **Trust & Safety** — seller trust score, **AI + rule-based fraud/scam detection** on listings, report/flag flow, admin review queue.
10. **Notifications** — transactional email (order confirmation); **price-drop alerts** (stretch, see §9).

### 2.2 Non-negotiable "not-a-toy" quality bars
These separate a beta product from a college demo and must be present in V1:
- **Server-side input validation** on every endpoint (DTO + schema validation), never trust the client.
- **AuthN + AuthZ**: JWT, role guards, resource-ownership checks (a seller can only edit *their* products).
- **Pagination + indexed queries** everywhere a list is returned (no `SELECT *` unbounded).
- **Idempotent checkout** (double-click / retry cannot create two orders or double-charge).
- **Atomic stock decrement** inside the order transaction (no overselling).
- **Consistent API error contract** (`{ code, message, details }`, correct HTTP status codes).
- **Secrets in env/vault**, never in the repo; least-privilege DB creds.
- **Structured logging + request IDs**, basic health checks, and graceful error boundaries in the UI.
- **Accessibility & responsive** UI (keyboard nav, semantic HTML, mobile-first).

---

## 3. Functional Requirements (detailed)

> IDs are stable references for the HLD/LLD docs. **M** = must (V1), **S** = should (V1 if time), **D** = deferred.

### FR-A — Identity & Access
- **FR-A1 (M)** User can register with email + password; passwords stored hashed (bcrypt/argon2).
- **FR-A2 (M)** User can log in and receive a short-lived **access token** + **refresh token**.
- **FR-A3 (M)** Roles: `BUYER` (default), `SELLER` (after onboarding), `ADMIN` (seeded).
- **FR-A4 (M)** RBAC guards enforce role + ownership on every protected route.
- **FR-A5 (S)** Password reset via email link.

### FR-B — Seller Onboarding & Trust
- **FR-B1 (M)** A buyer can apply to become a seller (business name, contact, category).
- **FR-B2 (M)** Email verification + **phone OTP** required before a seller can publish listings.
- **FR-B3 (M)** Each seller has a **Trust Score (0–100)** computed from verification state, account age, order fulfilment, rating, dispute/flag rate (see Doc 04).
- **FR-B4 (M)** Buyers see a **trust badge + "Sold by {seller}"** on every listing and product page.
- **FR-B5 (S)** KYC document upload (stored, pending manual admin approval) — placeholder flow for V1.

### FR-C — Catalog & Listings
- **FR-C1 (M)** Seller (or Admin for first-party) can create/edit/delete a product: title, description, price, currency, category, condition (new/used), stock, images (1–6).
- **FR-C2 (M)** Products flagged `is_first_party` render a **"Shipped & sold by Bazario"** badge.
- **FR-C3 (M)** Image upload to object storage; only image MIME types, size-limited, served via CDN.
- **FR-C4 (M)** Listing lifecycle: `DRAFT → PENDING_REVIEW → ACTIVE → (SOLD_OUT | DISABLED)`.
- **FR-C5 (M)** On create/update, the listing is **embedded** (vector) and **fraud-scored** (async-in-request for V1).
- **FR-C6 (M)** Inventory: stock cannot go below 0; sold-out listings are not purchasable.

### FR-D — Discovery (Search, Browse, Recommend)
- **FR-D1 (M)** Keyword search over title/description with filters (category, price range, condition, seller trust ≥ N) and sort (relevance, price, newest).
- **FR-D2 (M)** **AI natural-language search**: free-text query ("gift for my dad who likes fishing under ₹2000") → ranked **real product results with links** via semantic (vector) retrieval + re-ranking.
- **FR-D3 (M)** **Personalised recommendations** ("Recommended for you", "Similar items") from the user's recent views/searches using vector similarity.
- **FR-D4 (M)** Product detail page shows "Frequently viewed together" / similar items.
- **FR-D5 (S)** Trending / newest on home for cold-start (no history) users.

### FR-E — AI Shopping Assistant
- **FR-E1 (M)** Chat widget where a buyer asks in natural language; assistant uses **tool-use** to call catalog search and returns **product cards with working links** (never hallucinated products).
- **FR-E2 (M)** Assistant answers only from retrieved catalog data (grounded / RAG); if nothing matches, it says so.
- **FR-E3 (S)** Assistant can add a product to cart via a tool action (with user confirmation).

### FR-F — AI Seller Listing Assistant
- **FR-F1 (M)** Seller uploads a photo + a few words; model returns **title, description, suggested category, suggested price range** (editable before publish).
- **FR-F2 (M)** Seller always reviews/edits AI output before publishing (human-in-the-loop).

### FR-G — Cart & Checkout
- **FR-G1 (M)** Add/update/remove items; cart may contain items from **multiple sellers**.
- **FR-G2 (M)** Checkout creates a **Stripe test-mode** Checkout Session; on success, an **Order** with per-seller **OrderItems** is created transactionally.
- **FR-G3 (M)** Checkout is **idempotent** (idempotency key) and **decrements stock atomically**; failure rolls back.
- **FR-G4 (M)** Payment webhook confirms payment and flips order to `PAID`; unpaid/expired sessions never fulfil.

### FR-H — Orders
- **FR-H1 (M)** Buyer sees order history with status (`PENDING → PAID → SHIPPED → DELIVERED | CANCELLED`).
- **FR-H2 (M)** Seller sees a queue of **only their** order line items and can mark `SHIPPED`.
- **FR-H3 (S)** Buyer can rate seller + product after `DELIVERED` (feeds trust score).

### FR-I — Trust & Safety
- **FR-I1 (M)** Every new/edited listing is **fraud-scored** (price-anomaly rule + AI scam-text classifier). High-risk → `PENDING_REVIEW` instead of `ACTIVE`.
- **FR-I2 (M)** Buyers can **report** a listing/seller; reports feed the admin queue and the seller trust score.
- **FR-I3 (M)** Admin review queue to approve/reject flagged listings and suspend sellers.
- **FR-I4 (S)** Duplicate-listing / repeated-scam-seller detection via embedding similarity.

### FR-J — Notifications
- **FR-J1 (M)** Transactional email on order confirmation.
- **FR-J2 (S)** **Price-drop alerts**: buyer saves a search + target price; a scheduled job emails them when a matching listing appears at/below target. *(This is the OLX-flavoured feature; stretch for V1.)*

---

## 4. Non-Functional Requirements

| Category | V1 Target | How |
|---|---|---|
| **Performance** | Catalog/product pages TTFB < 500 ms at demo load; search p95 < 800 ms | SSR/ISR + CDN on frontend; indexed queries + pgvector ANN; paginated APIs |
| **Scalability (design-for)** | Horizontally scalable stateless backend; DB is the known bottleneck | Stateless JWT API (no server session); clear scale path in Doc 02 |
| **Availability** | Best-effort on free tier; no single in-memory state that loses data on restart | State in Postgres/Storage, not in process memory |
| **Security** | OWASP Top-10 conscious | Hashed passwords, JWT, RBAC + ownership checks, input validation, parameterised queries (ORM), signed upload URLs, Stripe webhook signature verification, rate limiting on auth + AI endpoints |
| **Data integrity** | No overselling, no double orders | DB transactions, unique constraints, idempotency keys |
| **Observability** | Debuggable in prod | Structured logs + request IDs, health endpoint, error tracking hook |
| **Cost** | **₹0 / $0 for V1** | Everything on free tiers (see §8) |
| **Maintainability** | Readable by a senior reviewer | Layered architecture, DTOs, typed end-to-end, migrations, env-config, README |

---

## 5. Tech Stack — Decisions

> For each layer: **the choice**, **why it's optimal for V1**, and **why not the main alternatives**. These
> are the answers to recruiter questions like *"why this stack?"* and *"why not X?"*.

### 5.1 Architecture style — **3-tier, two repos + managed DB**
- **Frontend repo** (presentation tier) → **Backend repo** (application/API tier) → **Managed cloud Postgres** (data tier).
- **Why:** clean separation of concerns, each tier deploys & scales independently, the backend API is reusable by a future **mobile client**, and the boundary forces explicit, documented contracts (good for review and for the "senior" signal you want).
- **Why not a single Next.js monolith (API routes)?** Faster to build, but it couples UI and business logic, can't scale the API independently of the web tier, and can't be reused by other clients. We *acknowledge* the monolith is a valid faster path and deliberately choose separation to demonstrate system design. *(This is a trade-off you can defend out loud.)*
- **Why not microservices?** Massive operational overhead (service discovery, inter-service auth, distributed tracing) for a V1 with one team and modest load — premature. The modular monolith backend is the correct altitude now and splits cleanly later (see Doc 02 scale path).

### 5.2 Frontend — **Next.js 14 (App Router) + TypeScript + Tailwind + shadcn/ui**
- **Why:** e-commerce lives on **SEO & fast first paint** — Next.js gives SSR/ISR + image optimisation + CDN caching out of the box. shadcn/ui + Tailwind produce a **polished, consistent, accessible** UI fast. TypeScript end-to-end catches contract drift.
- **Why not plain React SPA (Vite/CRA)?** No SSR ⇒ poor SEO and slower first paint — a real problem for product-discovery pages. An SPA would also need a separate SEO strategy.
- **Why not Angular?** Heavier, slower to produce a beautiful UI in the time budget; React has the larger component/hiring ecosystem.
- **Note:** Next.js *can* host an API, but here it is used **purely as the presentation tier**, calling the backend API — consistent with our 3-tier decision.

### 5.3 Backend — **NestJS (Node.js + TypeScript)**
- **Why:** NestJS enforces a **modular, layered, dependency-injected** architecture (controllers → services → repositories), first-class **DTO validation (class-validator)**, guards for **RBAC**, and interceptors for logging — i.e. it structurally pushes you toward *production* code, not a toy. Shares TypeScript + types with the frontend.
- **Why not bare Express?** Faster to start but unopinionated — you hand-roll structure, validation, and DI, which tends to drift into spaghetti. NestJS *is* Express under the hood with batteries + conventions.
- **Why not Python/FastAPI or Django?** Both are excellent; we pick Node/Nest to keep **one language (TypeScript) across the whole stack**, share DTO types, and reduce context-switching under a 15-hour budget. (FastAPI would be my second choice and is defensible.)
- **API style — REST (OpenAPI-documented).** Why not GraphQL? GraphQL shines with many client-driven shapes; for a focused V1 it adds schema/resolver overhead and caching complexity. REST + pagination is simpler and well-understood. (Noted as a future option.)

### 5.4 Data — **PostgreSQL (managed, cloud) + `pgvector` + Drizzle ORM**
- **Why Postgres:** the domain is **relational and transactional** — users, sellers, products, orders, order_items need **foreign keys and ACID** (checkout must be atomic). **`pgvector`** lets us do AI semantic search **inside the same database**, so V1 needs *no separate vector DB*.
- **Why not MongoDB?** Orders/inventory with multi-row transactional integrity are awkward in a document store; relational constraints prevent overselling and orphaned data. Marketplaces are a textbook relational domain.
- **Why not a dedicated vector DB (Pinecone/Weaviate) now?** Unnecessary at V1 scale and adds a service + cost. `pgvector` handles thousands–tens-of-thousands of items comfortably; we document the migration trigger (Doc 02).
- **Why Drizzle (not Prisma):** Drizzle is TypeScript-native, lightweight (no query-engine binary), has **first-class `pgvector` support**, and — decisively — runs on **PGlite** (embedded in-process Postgres) so the *same schema and code* power fast local/CI tests with **zero Docker and zero external DB**. Migrations are schema-as-code SQL, reviewable in Git. (Prisma is the more familiar name but needs raw SQL for vectors and can't run against an in-process Postgres for tests.)

### 5.5 AI — **Gemini for generation + local embeddings (transformers.js), `pgvector` for retrieval**
- **Generation (assistant, fraud scam-classifier, listing drafts):** **Google Gemini** (`gemini-flash-latest`) on the free tier. Abstracted behind an `LlmProvider` interface → swap to Claude/OpenAI in production with one adapter.
- **Embeddings (semantic search + recommendations):** **local `transformers.js`** (`all-MiniLM-L6-v2`, 384-dim), behind a separate `EmbeddingProvider` interface. **Why local:** the available Gemini key exposes *no embedding model*, and running embeddings locally is **free, offline, and private** — a strictly better story for a demo than depending on a paid embedding API. Swapping to a hosted embedder (Voyage/OpenAI) is a one-adapter change.
- **Why two interfaces?** Generation and embeddings are different concerns (often different vendors). Splitting them is cleaner and let us use the best free option for each.
- **Why not OpenAI / Anthropic Claude for V1?** Higher quality but **not free for ongoing use**; chosen for *production*. The provider abstractions make that swap trivial. *This abstraction is itself the senior move.*
- **Resilience:** every LLM call is **time-bounded (18s) and degrades** — search falls back to keyword, fraud to the price-anomaly rule, the assistant to a templated reply. The app never hangs on AI.

### 5.6 Payments — **Stripe (test mode)**
- **Why:** industry standard, fully functional checkout + webhooks in **test mode at no cost**, nothing fake.
- **Marketplace note:** true fund-splitting to sellers is **Stripe Connect**; V1 uses standard Checkout to the platform and documents Connect as the production step (Doc 02/04). Deliberate, defensible scope cut.

### 5.7 Object storage & email
- **Images:** managed **object storage** (Supabase Storage / Cloudinary free) with signed uploads + CDN delivery. Why not store in Postgres/base64? Bloats the DB and is slow — binaries belong in object storage.
- **Email:** **Resend** free tier for transactional email + alerts (clean API, good deliverability for a demo).

### 5.8 Background jobs — **in-process scheduler (NestJS `@nestjs/schedule`)**, **no Redis in V1**
- **Why:** per your call, V1 load doesn't justify Redis/BullMQ. Scheduled work (price alerts, trust recompute) runs via the backend's cron scheduler, and fraud-scoring runs inline on write.
- **Why document it:** we state the **exact trigger** to introduce **Redis + BullMQ** (a real queue) later — load, retry needs, or decoupling (Doc 02). Choosing *not* to add Redis yet, with a written reason, is the point.

---

## 6. System Context (who talks to what)

```
                         ┌─────────────────────────────┐
         Browser  ─────▶ │  FRONTEND (Next.js, Vercel) │  Presentation tier
                         └──────────────┬──────────────┘
                                        │ HTTPS / REST (JWT)
                                        ▼
                         ┌─────────────────────────────┐
                         │  BACKEND API (NestJS)        │  Application tier
                         │  Auth · Catalog · Orders ·   │
                         │  Search · AI · Trust&Safety  │
                         └───┬───────┬───────┬───────┬──┘
                             │       │       │       │
             ┌───────────────┘   ┌───┘   ┌───┘   ┌───┘
             ▼                   ▼       ▼       ▼
     ┌──────────────┐   ┌─────────────┐ ┌──────────┐ ┌──────────┐
     │ Postgres +   │   │ Object      │ │ Gemini   │ │ Stripe   │
     │ pgvector     │   │ Storage/CDN │ │ (AI)     │ │ (test)   │
     │ (Data tier)  │   │ (images)    │ │          │ │ + Email  │
     └──────────────┘   └─────────────┘ └──────────┘ └──────────┘
```

---

## 7. Repository Strategy (3-tier → 2 repos + managed DB)

| Repo | Contains | Deploys to (free) |
|---|---|---|
| `bazario-web` | Next.js app, UI, API client, types | Vercel (Hobby) |
| `bazario-api` | NestJS app, modules, Drizzle schema + SQL migrations, tests | Render / Railway free |
| *(no DB repo)* | **Managed Postgres in the cloud** (Neon/Supabase) — schema lives as **Drizzle migrations inside `bazario-api`** | Neon / Supabase free |

> The database is **cloud-managed**, not a repo. Its *schema* is version-controlled as migrations in the API
> repo — so the DB is reproducible and reviewable without hosting a DB server ourselves.

---

## 8. Cost Plan — V1 is $0

| Concern | Service | Free tier used |
|---|---|---|
| Frontend host | Vercel Hobby | Static + SSR, CDN |
| Backend host | Render / Railway free | 1 small web service (note: cold starts — see Doc 02) |
| Database | Neon / Supabase | Postgres + `pgvector` |
| Images | Supabase Storage / Cloudinary | ~1 GB |
| AI | Google Gemini free tier | chat + vision + embeddings |
| Payments | Stripe test mode | unlimited test |
| Email | Resend free | transactional + alerts |

**Demo-load target:** comfortably serve **10–20 concurrent users**, because catalog/product pages are
**statically rendered + CDN-cached (ISR)**, so most traffic never touches the backend or DB; AI responses
for common queries are cached. Scale path for real load is in Doc 02.

---

## 9. Explicitly Deferred (NOT in V1) — and why

> Stating these out loud demonstrates judgement. Each has a one-line "production answer".

| Deferred | Why deferred | Production answer |
|---|---|---|
| **Stripe Connect** (seller payouts / fund split) | KYC + payout accounts + webhooks = large scope | Destination charges + platform commission + payouts |
| **Redis / BullMQ queue** | V1 load doesn't need it | Introduce when async volume/retries demand decoupling |
| **Price-drop alerts (FR-J2)** | Nice-to-have; build only if time remains | Already designed; cron matcher + email |
| **Full KYC / ID verification** | Needs a KYC vendor | Integrate Stripe Identity / Onfido |
| **Ratings & reviews (full)** | Trust score works without it in V1 | Post-delivery review flow feeding trust score |
| **Real-time chat buyer↔seller** | Out of V1 critical path | WebSocket/Ably service |
| **Search service (OpenSearch)** | pgvector + SQL suffices now | Move to OpenSearch at large catalog size |
| **Mobile app** | API is designed to support it later | React Native client on the same API |

---

## 10. Definition of Done (V1 / Beta)
- All **(M)** FRs implemented and manually verified end-to-end (seller lists → buyer searches with AI → buys → both see order).
- All §2.2 quality bars met.
- Deployed: public frontend URL + public API + cloud DB, all on free tier.
- `README` per repo: setup, env vars, architecture summary, and the "why this stack / why not others" notes.
- These 4 design docs committed to the repo.

*See Doc 02 (HLD), Doc 03 (LLD), Doc 04 (AI + Trust & Safety).*
