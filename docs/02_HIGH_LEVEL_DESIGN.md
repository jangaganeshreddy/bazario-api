# Bazario — High-Level Design (HLD)

> Companion to Doc 01 (Requirements & Stack). This document explains the **architecture**, **why it is
> optimal for V1**, **why not the alternatives**, the **key runtime flows**, and the **scalability roadmap**
> from a free-tier beta to real traffic.

---

## 1. Architectural Overview — Classic 3-Tier

Bazario is a **3-tier web architecture**: a **presentation tier** (Next.js), a **stateless application
tier** (NestJS API), and a **managed data tier** (cloud Postgres + `pgvector`), with external managed
services for storage, AI, payments, and email.

```
                                 ┌──────────────────────────────────────────┐
                                 │                 CLIENTS                    │
                                 │   Web browser (desktop / mobile)           │
                                 └───────────────────┬────────────────────────┘
                                                     │ HTTPS
                                                     ▼
┌───────────────────────────────── PRESENTATION TIER ───────────────────────────────────┐
│  Next.js 14 (App Router) on Vercel  +  Global CDN                                        │
│  • SSR / ISR product & catalog pages (SEO, fast first paint)                             │
│  • Client components for cart, chat, seller dashboard                                    │
│  • Calls Backend API over REST with JWT; never talks to DB directly                     │
└───────────────────────────────────────┬─────────────────────────────────────────────────┘
                                         │ REST/JSON (Bearer JWT)
                                         ▼
┌───────────────────────────────── APPLICATION TIER ────────────────────────────────────┐
│  NestJS (TypeScript) — STATELESS, horizontally scalable                                 │
│                                                                                         │
│   Auth ─ Users ─ Sellers/Trust ─ Catalog ─ Search ─ Recommend ─ Cart ─ Orders ─        │
│   Payments ─ AI-Assistant ─ AI-Listing ─ TrustSafety ─ Notifications ─ Admin            │
│                                                                                         │
│   Cross-cutting: Validation (DTO) · RBAC Guards · Logging/RequestID · Error filter ·    │
│                  Rate limiting · Idempotency · @nestjs/schedule (cron, no Redis in V1)  │
└───┬───────────────┬───────────────┬────────────────┬──────────────┬────────────────────┘
    │               │               │                │              │
    ▼               ▼               ▼                ▼              ▼
┌────────┐   ┌──────────────┐  ┌──────────┐    ┌──────────┐   ┌──────────┐
│Postgres│   │ Object Store │  │  Gemini  │    │  Stripe  │   │  Resend  │
│+pgvector│  │  + CDN (img) │  │ LLM/embed│    │  (test)  │   │  (email) │
│DATA TIER│  │              │  │  /vision │    │ +webhook │   │          │
└────────┘   └──────────────┘  └──────────┘    └──────────┘   └──────────┘
```

### Tier responsibilities
| Tier | Owns | Must NOT |
|---|---|---|
| **Presentation** (Next.js) | Rendering, UX, caching/CDN, calling the API, auth token handling | Hold business rules or touch the DB |
| **Application** (NestJS) | All business logic, authZ, validation, transactions, orchestration of AI/payments | Hold user session state in memory |
| **Data** (Postgres) | Durable state, relational integrity, vector index | Contain logic beyond constraints/simple functions |

---

## 2. Why This Architecture Is Optimal for V1 (and why not the alternatives)

### 2.1 Why 3-tier with a **stateless** application tier
- **Statelessness = horizontal scale.** JWT (no server-side session) means any API instance can serve any
  request, so we scale by **adding instances behind a load balancer** — no sticky sessions, no shared RAM.
- **Clear contracts.** The REST boundary is documented (OpenAPI) and independently testable; frontend and
  backend evolve on their own cadence and can be built/reviewed in parallel.
- **Client reuse.** A future **mobile app** uses the exact same API — no rework.

### 2.2 Why **not** a Next.js monolith (API routes only)
Valid and *faster* to build, but: UI and business logic are coupled; you cannot scale the compute-heavy API
(AI, checkout) independently of the web tier; serverless function limits (duration/cold start) make long AI
calls and webhooks awkward; and no clean reuse by other clients. **We consciously trade a little build speed
for a system that demonstrates real separation of concerns.**

### 2.3 Why **not** microservices (yet)
Microservices solve *organisational* and *independent-scaling-at-scale* problems we don't have at V1. They
cost us service discovery, inter-service auth, network failure handling, distributed transactions, and
tracing — enormous overhead for one team and modest load. Our backend is a **modular monolith**: separate
Nest modules with clear boundaries that can later be **extracted into services along existing seams**
(Search, AI, Payments are the natural first extractions). This is the correct altitude.

### 2.4 Why **Postgres + pgvector** instead of a separate vector DB
One datastore for relational + vector keeps V1 simple, transactional, and free. A dedicated vector DB is an
extra moving part justified only by catalog size/latency we don't yet have. **Migration trigger is written
below**, so the decision is explicit, not accidental.

### 2.5 Why **no Redis** in V1
Redis would add caching + a real job queue, but at 10–20 concurrent users the DB + CDN + Next.js caching are
ample, and in-process cron covers our scheduled work. Introducing Redis now would be **infrastructure we
can't justify** — we document the exact point where it earns its place (§6).

---

## 3. Deployment Topology (free tier)

```
  ┌──────────────┐        ┌───────────────────┐        ┌────────────────────┐
  │   Vercel     │  REST  │   Render/Railway  │  SQL   │   Neon / Supabase   │
  │ bazario-web  │ ─────▶ │   bazario-api     │ ─────▶ │ Postgres + pgvector │
  │ (CDN + SSR)  │        │ (stateless Nest)  │        │   (managed cloud)   │
  └──────────────┘        └───────┬───────────┘        └────────────────────┘
                                  │  calls out to:
                 ┌────────────────┼───────────────┬──────────────┐
                 ▼                ▼                ▼              ▼
             Gemini AI      Object Storage      Stripe         Resend
           (free tier)        + CDN           (test mode)      (email)
```

**Free-tier realities we design around:**
- **Backend cold starts** (Render/Railway free sleep when idle). Mitigations: a lightweight **uptime pinger**
  (cron-job.org) hits `/health` to keep it warm during the demo; the frontend stays instant because catalog
  pages are **statically rendered/ISR-cached** and don't block on the API.
- **AI rate limits** (free tier RPM): mitigated by **caching AI results** for repeated queries and keeping
  AI off the critical render path (progressive enhancement — the page renders, AI panels hydrate).

---

## 4. Key Runtime Flows (sequence)

### 4.1 AI Natural-Language Search (FR-D2) — returns real product links
```mermaid
sequenceDiagram
    participant U as Buyer
    participant W as Next.js (Web)
    participant A as NestJS API (Search)
    participant E as Gemini (embeddings)
    participant DB as Postgres+pgvector
    participant L as Gemini (LLM re-rank)
    U->>W: "gift for dad who likes fishing under 2000"
    W->>A: POST /search/ai { query }
    A->>A: check AI cache (query hash)
    alt cache miss
        A->>E: embed(query)
        E-->>A: query vector
        A->>DB: ANN search (vector) + SQL filters (price<=2000, ACTIVE, trust>=N)
        DB-->>A: top-K candidate products
        A->>L: re-rank/explain candidates vs query (grounded)
        L-->>A: ordered product IDs + short reason
        A->>A: cache result
    end
    A-->>W: products[] (id, title, price, seller, trust, URL)
    W-->>U: result cards with working product links
```
> **Grounding rule:** the LLM only ranks/explains **products retrieved from our DB**; it never invents a
> product. Every returned link resolves to a real listing. (Anti-hallucination — detailed in Doc 04.)

### 4.2 Checkout (FR-G) — idempotent, atomic, no overselling
```mermaid
sequenceDiagram
    participant U as Buyer
    participant W as Web
    participant A as API (Orders/Payments)
    participant S as Stripe (test)
    participant DB as Postgres
    U->>W: Checkout
    W->>A: POST /checkout (Idempotency-Key)
    A->>DB: BEGIN TX: validate stock, lock rows
    A->>S: create Checkout Session
    S-->>A: session url
    A->>DB: create Order(PENDING)+items, COMMIT
    A-->>W: redirect to Stripe
    U->>S: pay (test card)
    S-->>A: webhook checkout.session.completed (signed)
    A->>A: verify signature + idempotency
    A->>DB: TX: Order->PAID, decrement stock atomically
    A-->>U: order confirmation + email
```
> Stock is only *reserved/decremented* within transactions; a failed/expired payment never fulfils. The
> idempotency key + webhook signature prevent duplicate orders and double processing.

### 4.3 Listing create → embed + fraud-score (FR-C5 / FR-I1)
```mermaid
sequenceDiagram
    participant Sr as Seller
    participant A as API (Catalog/TrustSafety)
    participant E as Gemini (embed)
    participant L as Gemini (classifier)
    participant DB as Postgres
    Sr->>A: POST /products (title, desc, price, imgs)
    A->>E: embed(title+desc) 
    A->>L: scam-text classify + price-anomaly rule
    A->>DB: save product + embedding + risk_score
    alt risk high
        A->>DB: status=PENDING_REVIEW (hidden until admin ok)
    else
        A->>DB: status=ACTIVE
    end
    A-->>Sr: created (status)
```

---

## 5. Data Flow for AI (the embedding pipeline)

```
  Product write ──▶ build text(title+desc+category) ──▶ Gemini embed ──▶ store vector in products.embedding (pgvector)
  User activity ──▶ store recent views/searches ──▶ build user profile vector (avg of viewed items)
  Query/Recs    ──▶ embed query OR read profile vector ──▶ pgvector ANN (cosine) + SQL filters ──▶ (optional LLM re-rank) ──▶ results
```
- **Index:** `products.embedding` with an IVFFlat/HNSW index for approximate nearest-neighbour.
- **Freshness:** embeddings recomputed on every product create/update (inline in V1).
- **Cold start (no history):** fall back to trending/newest + category popularity.

---

## 6. Scalability Roadmap (the recruiter's favourite question)

**Principle:** the app tier is stateless and scales horizontally for near-free; **the database is the real
bottleneck**, so the roadmap is mostly about protecting it.

| Stage | Trigger | Change | Why |
|---|---|---|---|
| **V1 (now)** | 10–20 concurrent | ISR + CDN for catalog; stateless API; pgvector; in-process cron; no Redis | Most reads served from CDN; DB barely touched |
| **Scale-1** | Sustained traffic, repeated hot reads | Add **Redis cache** (catalog, sessions, AI results) + **rate limiting** backing store | Take read load off Postgres; cheap latency win |
| **Scale-2** | DB connection pressure (serverless opens many conns) | Add **connection pooling** (PgBouncer / platform pooler) | #1 thing that breaks first under load |
| **Scale-3** | Read-heavy catalog, write contention | **Read replicas** for catalog/search; keep writes on primary | Scale reads independently |
| **Scale-4** | Async volume / need retries / decoupling | **Redis + BullMQ** queue for emails, embeddings, fraud-scoring, alerts | Move slow work off the request path, make it retryable |
| **Scale-5** | Payments to sellers | **Stripe Connect** (destination charges, payouts, commission) | Real marketplace money movement |
| **Scale-6** | Large catalog / search latency | Extract **Search** to a service + **OpenSearch** or dedicated vector DB | Specialised search scale |
| **Scale-7** | Org/independent scaling | Peel **Search / AI / Payments** into services along module seams | Microservices only when justified |

**One-sentence version to say aloud:**
> *"It's static-first and stateless, so it scales horizontally for free at demo load; under real traffic the
> database is the bottleneck, which I'd protect with caching, connection pooling, and read replicas before
> adding a queue, and only split into services once a seam actually needs independent scaling."*

---

## 7. Cross-Cutting Concerns (how, in one place)

| Concern | Approach |
|---|---|
| **AuthN** | JWT access (short TTL) + refresh token; passwords hashed (argon2/bcrypt) |
| **AuthZ** | Role guard (BUYER/SELLER/ADMIN) + **ownership checks** (seller edits only own products; seller sees only own order items) |
| **Validation** | DTOs + class-validator on every endpoint; reject unknown fields |
| **Error contract** | Global exception filter → `{ code, message, details }` + correct HTTP status |
| **Idempotency** | Idempotency-Key on checkout; unique constraints prevent duplicates |
| **Rate limiting** | Throttle on auth + AI endpoints (abuse + free-tier protection) |
| **Secrets** | Env vars / platform secret store; never in repo; Stripe webhook signature verified |
| **Observability** | Structured JSON logs + request ID; `/health`; error-tracking hook |
| **Caching** | CDN + Next.js ISR (pages); in-memory/short-TTL AI result cache (V1) → Redis later |
| **Jobs** | `@nestjs/schedule` cron (trust recompute, alerts) in V1 → BullMQ later |

---

## 8. Component → Requirement Traceability

| Backend module | Serves FRs |
|---|---|
| Auth / Users | FR-A* |
| Sellers / Trust | FR-B*, FR-I3 |
| Catalog | FR-C* |
| Search / Recommend | FR-D* |
| AI-Assistant | FR-E* |
| AI-Listing | FR-F* |
| Cart / Orders / Payments | FR-G*, FR-H* |
| Trust & Safety | FR-I* |
| Notifications | FR-J* |
| Admin | FR-B5, FR-I3 |

*Detailed schemas, endpoints, and component trees are in Doc 03 (LLD). AI internals + trust scoring in Doc 04.*
