# Bazario API — Trust-first Multi-Vendor Marketplace (Backend)

A production-shaped NestJS backend for a multi-vendor e-commerce marketplace (Amazon-Marketplace + OLX
hybrid): first-party **and** third-party sellers, a unified catalog, real checkout, a **seller trust &
AI fraud-detection** layer, and AI features — **semantic natural-language search, personalised
recommendations, a grounded shopping assistant, and an AI listing assistant.**

> Design docs (scope, HLD, LLD, AI & Trust-Safety) are in [`docs/`](./docs).

---

## Highlights

- **3-tier architecture**, stateless API → managed Postgres. Scales horizontally; clear scale path.
- **Drizzle ORM + Postgres + pgvector**. Runs on **Supabase** in deployment and on **embedded PGlite**
  locally/in tests — same code, zero Docker, zero external DB needed to develop.
- **Security by default**: JWT access/refresh, argon2id hashing, role + ownership guards, DTO validation,
  rate limiting, helmet, consistent error contract, idempotent checkout, atomic stock (no overselling),
  Stripe webhook signature verification.
- **AI, abstracted**: `LlmProvider` (Gemini, text generation) and `EmbeddingProvider` (local
  transformers.js, free & offline) are swappable in one place. Every AI output is **grounded in real DB
  rows** — the assistant and search never invent products.
- **Tested end-to-end** on embedded Postgres: 14 unit + 5 e2e specs covering the full seller→buyer journey.

## Tech stack & why

| Layer | Choice | Why |
|---|---|---|
| Framework | **NestJS 12 (TypeScript, ESM)** | Modular, DI, guards, DTO validation → production structure, not a toy |
| ORM / DB | **Drizzle + Postgres + `pgvector`** | Relational + transactional domain; native vector search in one DB; first-class Nest fit; **PGlite** gives in-memory Postgres for tests |
| Auth | **@nestjs/jwt + @node-rs/argon2** | Stateless JWT (horizontal scale); argon2id (prebuilt, no native build) |
| AI (generation) | **Google Gemini** (`gemini-flash-latest`) | Free-tier text generation for assistant / fraud / listing |
| AI (embeddings) | **transformers.js** (`all-MiniLM-L6-v2`, 384-d) | Free, offline, local — semantic search without a paid embedding API |
| Payments | **Stripe** (test mode) | Real checkout + webhooks at no cost; Stripe Connect is the production step |
| Email | **Resend** | Transactional email + price alerts |
| Storage | **Supabase Storage** | Signed direct-to-storage image uploads |

See `01_FUNCTIONAL_REQUIREMENTS_AND_TECH_STACK.md` for the full "why this / why not alternatives".

---

## Quick start

```bash
npm install
cp .env.example .env          # fill in secrets (see below). Defaults run fully locally.
npm run db:generate           # (re)generate SQL migrations from the schema (already committed)
npm run seed                  # build + seed demo data into the local PGlite DB
npm run start:dev             # http://localhost:3000  (Swagger: /api/docs)
```

- **No database server needed locally**: `DB_DRIVER=pglite` runs an embedded Postgres (file `./.pglite`).
- To use **Supabase** instead: set `DB_DRIVER=postgres` and `DATABASE_URL` to the Supabase **Session
  pooler** connection string (port 5432), then `npm run start`.

### Demo logins (after `npm run seed`) — password `password123`
- `admin@bazario.test` (ADMIN — review queue), `gadgethub@bazario.test` (verified seller),
  `deals@bazario.test` (low-trust seller). Buyers can self-register.
- The seed includes a deliberately under-priced "clearance" listing that the fraud layer holds for review.

---

## Scripts

| Script | Purpose |
|---|---|
| `npm run start:dev` | Watch-mode dev server |
| `npm run start` / `start:prod` | Run (prod build in `dist/`) |
| `npm run build` | Compile to `dist/` |
| `npm test` | Unit specs (Vitest) |
| `npm run test:e2e` | End-to-end specs (boots the app on embedded Postgres) |
| `npm run db:generate` | Generate Drizzle SQL migrations from `src/db/schema.ts` |
| `npm run seed` | Build + seed demo data |
| `npm run lint` | oxlint |

---

## Environment

All config is validated at boot (`src/config/env.ts`) — the app refuses to start if misconfigured.
Secrets are **never** committed (`.env` is git-ignored; use `.env.example` as the template). Everything
except the database has a graceful fallback, so the app runs with only a DB configured.

| Var | Notes |
|---|---|
| `DB_DRIVER` | `pglite` (local/tests) or `postgres` (Supabase). |
| `DATABASE_URL` | Supabase **Session pooler** string when `DB_DRIVER=postgres`. |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | ≥16 chars. |
| `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL` | Generative AI (assistant/fraud/listing). Degrades if unset. |
| `EMBEDDINGS` | `local` (default) or `off`. Local = free semantic search via transformers.js. |
| `STRIPE_SECRET`, `STRIPE_WEBHOOK_SECRET` | Test-mode checkout + webhook. Dev-confirm path used when unset. |
| `RESEND_API_KEY` | Email. Logs instead of sends when unset. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Signed image uploads. Optional (products also accept image URLs). |

---

## API overview (prefix `/api`, Swagger at `/api/docs`)

- **auth**: `POST /auth/register|login|refresh`, `GET /auth/me`
- **sellers**: `POST /sellers/apply`, `POST /sellers/verify-phone`, `GET /sellers/:id`
- **catalog**: `GET /products`, `GET /products/:id`, `POST|PATCH|DELETE /products`, `GET /categories`,
  `GET /seller/products`, `POST /products/images/sign`
- **discovery**: `POST /search/ai`, `GET /recommendations`, `POST /events`
- **ai**: `POST /assistant/chat`, `POST /ai/listing-draft`
- **cart**: `GET /cart`, `POST /cart/items`, `PATCH|DELETE /cart/items/:id`
- **orders**: `POST /checkout` (idempotent), `GET /orders`, `GET /seller/orders`, `PATCH /seller/orders/:id`
- **payments**: `POST /payments/webhook` (Stripe, signature-verified)
- **trust & safety**: `POST /reports`, `GET /admin/review-queue`, `PATCH /admin/products/:id`,
  `PATCH /admin/sellers/:id`
- **health**: `GET /health`

---

## Notable engineering decisions

- **Embedded Postgres for tests (PGlite)** — real Postgres + pgvector behaviour in-process; no Docker, no
  network, no global installs. The same Drizzle code runs on Supabase in production.
- **Embeddings are local** because the available Gemini key exposes no embedding model; running them
  locally is also *free and offline*, and the `EmbeddingProvider` interface makes a hosted embedder a
  one-adapter swap.
- **LLM calls are time-bounded** (18s) and always degrade: search falls back to keyword, fraud falls back
  to the price-anomaly rule, the assistant falls back to a templated reply — the app never hangs on AI.
- **Fraud price-anomaly needs ≥5 comparables** before judging, avoiding false positives in thin categories.

## Security notes

- Rotate every credential before go-live. `.env` is git-ignored.
- Passwords: argon2id. Tokens: short-lived access + rotating refresh, separate secrets.
- Authorization enforces both **role** and **resource ownership** (a seller can only touch their own
  products/orders).
- Checkout is idempotent and decrements stock atomically inside a transaction (no overselling / no double
  orders). Stripe webhooks are signature-verified.

## Deployment (free tier)

- **DB**: Supabase (Postgres + pgvector). Use the Session pooler URL.
- **API**: Render/Railway free. Build `npm run build`, start `node dist/main.js`. Set env vars as secrets.
- CI (`.github/workflows/ci.yml`) lints, type-checks, tests, and builds on every push/PR.
