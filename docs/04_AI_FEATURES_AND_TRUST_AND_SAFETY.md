# Bazario — AI Features & Trust-and-Safety Design

> Companion to Doc 01–03. This explains **each AI feature end-to-end** (what, why it's useful, how it works,
> which model, free-tier plan, and *why this approach over alternatives*), and the **Trust & Safety / fraud
> system** that makes the marketplace "Amazon/OLX-grade" instead of a toy. The recurring theme: **the AI
> understands the product and the catalog end-to-end, and every AI output is grounded in real data.**

---

## 0. AI Design Principles (apply to every feature)
1. **Grounded, never hallucinated.** The model may *rank, explain, summarise, or draft* — it may **never
   invent a product, price, or link.** Anything shown as a product comes from our DB (RAG pattern).
2. **Human-in-the-loop for writes.** AI drafts listings and *flags* fraud; a human (seller / admin) confirms.
3. **Provider-abstracted.** All AI goes through one `LlmProvider` interface (`embed`, `chat`, `vision`,
   `classify`). V1 adapter = **Gemini (free tier)**; production can swap to Claude/OpenAI with no app changes.
4. **Off the critical path + cached.** Pages render without waiting on AI; AI panels hydrate progressively,
   and repeated queries are cached (protects UX *and* the free-tier rate limit).
5. **Degrade gracefully.** If AI/quota is unavailable, fall back to keyword search / trending — the site
   still works.

```
            ┌────────────────── LlmProvider (interface) ──────────────────┐
            │ embed(text) · chat(messages,tools) · vision(img) · classify │
            └───────────────┬───────────────────────────┬────────────────┘
          V1 adapter ▼                        Prod swap ▼
                 GeminiAdapter (free)             ClaudeAdapter / OpenAIAdapter
```
> **Why this abstraction matters (say it in interview):** it decouples the *product* from the *model vendor*.
> We get a free demo today and a one-file upgrade to a premium model in production — a real engineering
> decision, not a lock-in.

---

## 1. AI Feature #1 — Natural-Language Product Search (the hero)

**What:** A buyer types intent in plain language — *"a gift for my dad who likes fishing, under ₹2000"* —
and gets **ranked, real products with working links**, each with a one-line reason.

**Why it's useful (product depth):** keyword search fails on *intent* ("gift", "for dad", "fishing" →
tackle box, thermos, cap). Semantic search maps **meaning → catalog**, which is exactly where marketplaces
lose buyers. It turns vague intent into a purchase.

**How it works (end-to-end):**
```
query ─▶ Gemini embed ─▶ qvec
qvec + SQL filters (price, category, status=ACTIVE, trust≥N) ─▶ pgvector ANN (cosine) ─▶ top-K real rows
top-K ─▶ (optional) Gemini re-rank/explain, grounded strictly in those rows ─▶ ordered products + reasons
```
- **Embeddings** of `title+description+category` are precomputed on product write (Doc 02 §5).
- **Retrieval first, generation second (RAG):** the LLM only ever sees/returns the K rows we retrieved, so
  **every link resolves to a real listing** (satisfies FR-E2 / Principle 1).

**Why this approach, not alternatives:**
- *Why not pure keyword/ILIKE?* Misses synonyms and intent ("present for dad" ≠ any product word).
- *Why not "just ask the LLM for products"?* It would **hallucinate** products/links — unacceptable in commerce.
- *Why pgvector, not a vector DB?* Sufficient at V1 scale, transactional, free (Doc 02 §2.4).

**Free-tier plan:** one embedding call per *distinct* query (cached by query hash); re-rank only top-K;
cache full results briefly. Comfortably inside Gemini free RPM for demo traffic.

---

## 2. AI Feature #2 — Shopping Assistant (conversational, tool-use)

**What:** A chat widget. Buyer: *"I need noise-cancelling headphones under 3k from a trusted seller."* The
assistant **calls catalog tools**, then replies with **product cards (real links)** and a short rationale;
optionally adds to cart (with confirmation).

**Why it's useful:** conversational discovery + refinement ("cheaper", "only NEW", "something for gym")
without re-typing filters — a concierge that understands the *whole catalog*.

**How it works — Claude/Gemini-style tool-use (function calling):**
```
system: "You help users shop. You MUST find products ONLY via tools. Never invent products."
tools:  search_products(query,filters) · get_product(id) · add_to_cart(product_id,qty)
loop:   model → tool_call(search_products) → API runs real DB query → results → model composes grounded reply
UI:     render returned product[] as cards; add_to_cart requires explicit user confirm
```
- The model **cannot output a product** except via a tool result from our DB → grounded by construction.
- Streaming reply for responsiveness.

**Why this approach, not alternatives:**
- *Why tool-use, not stuffing the catalog into the prompt?* Catalog is too large, changes constantly, and
  prompt-stuffing invites hallucination + cost. Tools = live, accurate, cheap.
- *Why confirm before cart writes?* Human-in-the-loop (Principle 2) — the AI never spends the user's intent silently.

**Free-tier plan:** short tool loops, cap turns, cache common intents; falls back to the search endpoint if quota hit.

---

## 3. AI Feature #3 — Personalised Recommendations

**What:** "Recommended for you" (home) and "Similar items" (PDP), from the user's recent views/searches.

**Why it's useful:** raises discovery + basket size; the core of why marketplaces feel "sticky".

**How it works:** build a **profile vector** = mean of embeddings of the user's last-N viewed/added products
→ `pgvector` ANN for nearest items (exclude seen), **boosted by seller trust**. Cold start (no history) →
trending/newest/category-popular. (Algorithm in Doc 03 §4.2.)

**Why this approach:** embedding similarity needs no training pipeline and reuses the same vectors as search
— high value, low cost. (Collaborative filtering is a *Scale* upgrade once we have purchase volume.)

**Free-tier plan:** no LLM call at all — pure vector math on stored embeddings. Essentially free.

---

## 4. AI Feature #4 — Seller Listing Assistant (vision + generation)

**What:** Seller uploads a photo + a few words → model returns **title, description, suggested category, and
a suggested price range**; seller edits, then publishes.

**Why it's useful:** the biggest friction in C2C/OLX-style selling is *writing a good listing*. This removes
it (seconds to list) and **improves catalog quality** (consistent, searchable descriptions → better search).
It directly ties to your original "margin/price" idea via the **price suggestion**.

**How it works:**
```
image ─▶ Gemini vision (what is it, attributes) + hint text
     ─▶ generate {title, description, category}
price range ─▶ median of similar ACTIVE listings (vector/category) ± band, explained by the model
seller reviews/edits (human-in-the-loop) ─▶ publish ─▶ embed + fraud-score (Doc 02 §4.3)
```
**Why this approach:** grounded price from *our own* comparable listings (not the model guessing a market),
and the seller always approves — accurate and safe.

**Free-tier plan:** one vision+generation call per listing draft (an occasional, seller-initiated action) —
very low volume, well within free tier.

---

## 5. Trust & Safety — "how do we know a seller isn't a cheater?"

This is the part most portfolio projects omit and the part a real marketplace is *built on*. Bazario treats
trust as a first-class, buyer-visible system — the Amazon/OLX problem stated directly.

### 5.1 The threat model (what we defend against)
- **Scam listings** (unreal deals, phishing in descriptions, "pay outside the platform").
- **Untrustworthy new sellers** (no history, high risk).
- **Repeat offenders / duplicate scam listings.**
- **Non-fulfilment** (takes money, never ships).

### 5.2 Layer 1 — Seller verification (identity gate) — FR-B
A seller **cannot publish** until gated steps pass:
`email verified → phone OTP verified → (KYC placeholder) → account age accrues`.
Each cleared step raises trust and unlocks capability. (KYC document upload is a V1 placeholder with
`PENDING` admin approval; production = Stripe Identity/Onfido — Doc 01 §9.)

### 5.3 Layer 2 — Trust Score (0–100, buyer-visible) — FR-B3
A single, explainable number shown as a **TrustBadge** on every listing/PDP.
```
trust_score =  30 * verification(email,phone,kyc)      # identity
             + 15 * accountAgeFactor                   # tenure
             + 30 * fulfilmentRate(delivered/paid)     # does it actually ship
             + 15 * avgRating                           # buyer satisfaction (S)
             - 20 * disputeRate                         # chargebacks/complaints
             - 20 * openReportsFactor                   # active flags
             → clamp 0..100   (recompute on events + nightly cron)
```
- **Why a visible score:** it moves trust to the **point of decision** (the buyer *sees who they buy from*),
  and it gives honest sellers a reason to behave (score is an asset).
- **Explainable, not a black box:** badge tooltip lists the signals ("Phone verified · 120 orders · 4.7★").

### 5.4 Layer 3 — Listing fraud detection (at write time) — FR-I1
Every create/edit is scored **before** going live:
- **Price-anomaly rule (statistical):** z-score of price vs category median — an iPhone at ₹500 is the
  classic scam tell → high risk.
- **AI scam-text classifier (Gemini):** detects phishing patterns, "contact me on WhatsApp / pay outside",
  fake-urgency, counterfeit language → returns probability + reasons.
- **New-seller factor:** low-trust seller × high-value listing = extra scrutiny.
- **Decision:** `risk_score ≥ threshold` → listing enters **`PENDING_REVIEW`** (hidden from buyers) → admin
  queue; else `ACTIVE`. (Flow in Doc 02 §4.3, algo in Doc 03 §4.4.)

### 5.5 Layer 4 — Community reporting + Admin review — FR-I2/I3
- Buyers **report** a listing/seller → feeds the admin **review queue** and the trust score (`openReports`).
- Admin can **approve/reject** listings and **suspend** sellers; suspension hides all their listings.

### 5.6 Layer 5 — Duplicate / repeat-offender detection (S) — FR-I4
- Reuse product **embeddings**: a new listing that is near-identical (high cosine similarity) to a previously
  removed/scam listing is auto-flagged — catches a banned seller re-posting the same scam.

### 5.7 Buyer protection at checkout
- Only `ACTIVE`, in-stock listings from non-suspended sellers are purchasable.
- Payment flows **through the platform** (not seller-direct), so funds aren't released on a scam signal;
  in production, **Stripe Connect** holds/escrows and releases on fulfilment (Doc 01 §9).

### 5.8 Why this design (vs alternatives)
- *Why not pure ML fraud model?* No labelled data at V1, and it's opaque. **Rules + LLM classifier + a
  transparent score** is explainable, buyer-facing, and effective immediately; an ML model is a *Scale*
  upgrade once we have labelled outcomes.
- *Why surface the score to buyers?* Trust only works if it changes the *buyer's* decision — hiding it wastes it.

---

## 6. How the AI "understands the product end-to-end" (the narrative to tell)
A single product flows through the whole AI/trust system, and that coherence is the point:
```
Seller drafts (vision+LLM writes it) ─▶ embedded (meaning captured) ─▶ fraud-scored (is it safe?)
      ─▶ discoverable by semantic search & assistant (meaning matched to intent)
      ─▶ recommended via the same vectors (meaning matched to a person)
      ─▶ sold only if the seller is trusted (trust gates the sale)
```
The **same embedding** powers search, recommendations, *and* duplicate-scam detection; the **same
LlmProvider** powers listing, assistant, and fraud classification. One coherent AI spine, reused — not four
bolted-on gimmicks. **That reuse is the senior-engineering story.**

---

## 7. AI Cost / Rate-Limit Plan (free tier, concretely)
| Feature | AI calls | Volume control |
|---|---|---|
| Semantic search | 1 embed (+opt. re-rank) | cache by query hash; embed only distinct queries |
| Assistant | short tool loop | cap turns; cache common intents; fallback to /search |
| Recommendations | **0 LLM** (vector math) | precomputed embeddings |
| Listing assistant | 1 vision+gen per draft | seller-initiated, low volume |
| Fraud classify | 1 classify per write | only on create/edit |
> Reads dominate and most are cached or LLM-free, so Gemini free-tier RPM is ample for a 10–20 user demo.
> **Degrade-gracefully** fallbacks mean quota exhaustion never breaks the site.

---

## 8. Production Upgrade Path (what changes beyond V1)
- Swap `GeminiAdapter → ClaudeAdapter/OpenAIAdapter` for higher-quality chat/classification (one file).
- Move embeddings/fraud-scoring to a **BullMQ queue** (async, retryable) once write volume grows.
- Move vectors to a dedicated **vector DB** / Search service at large catalog size.
- Replace KYC placeholder with **Stripe Identity**; replace platform-hold with **Stripe Connect** escrow.
- Add a **labelled-data ML fraud model** on top of the rules once outcomes accumulate.

*End of design set. See Doc 01 (scope/stack), Doc 02 (HLD/flows/scale), Doc 03 (schema/API/components).*
