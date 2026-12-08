# Kairos CEX — Live-Readiness Diagnosis

**Audited:** `c:/Users/Adarsh/OneDrive/Desktop/Kairos/cex-monorepo`  
**Date:** November 29, 2026  

---

## Executive Verdict

**No — Kairos CEX is NOT ready to go live.** While the project has an impressive architectural foundation (deterministic single-threaded matching engine, CRC32-checksummed WAL journaling, zero-float `BigInt` scaled arithmetic in `@cex/money`, Argon2id password hashing, and rotating refresh tokens), it is currently in a **local-development / paper-trading state** (v0.1.0, Phases 18–20 unstarted). Going live right now would expose the platform to **critical security vulnerabilities** (complete CSRF bypass, hardcoded WebSocket JWT fallback secret, unrestricted balance minting in production), **silent data corruption/loss** (multi-fill trades dropped by a Postgres unique constraint, `ORDER_REJECTED` overwriting live orders, zeroed `LedgerEntry` deltas), a **double `/api/v1/api/v1/` frontend URL bug**, and **zero production deployment infrastructure** (no Dockerfiles, no CI/CD, no TLS/reverse proxy, no monitoring).

---

## Scorecard

| Dimension | Score | Summary |
|---|---:|---|
| **Security & Authentication** | **3 / 10** | Strong Argon2id + refresh token rotation, but broken CSRF check, hardcoded WS JWT fallback, unrestricted `/wallet/deposit` minting, `localStorage` tokens, and missing rate limits. |
| **Engine & Matching** | **6 / 10** | Pure, deterministic core + CRC32 WAL, but cold-boot starts with 0 markets, journal writes before `process()`, unimplemented `paramsHash`, and `O(L)` price-level splicing. |
| **API & Data Layer** | **4 / 10** | Clean Zod/Fastify structure, but multi-fill trades silently dropped, `ORDER_REJECTED` overwrites live orders, `LedgerEntry` deltas are `0`, dual-writer races, and zero-backoff DB retries. |
| **Frontend & UX** | **5 / 10** | Clean trading UI & themes, but `NEXT_PUBLIC_API_URL` double-prefix `/api/v1` bug, no error/404 boundaries, no favicon/SEO, open redirect on signin, and fake data fallbacks. |
| **Infrastructure & Deployment** | **1 / 10** | Dev-only `docker-compose.yml` (Postgres + Redis only). Zero `Dockerfile`s, zero CI/CD, no Nginx/TLS, no Prometheus/Grafana, and `tsx` used in `start` scripts. |
| **Testing & Reliability** | **5 / 10** | 25 test files (179 test cases) with strong engine/DB tests when infra is up, but 0 auth route tests, 0 React/UI component tests, 0 E2E tests, and no load/chaos tests. |
| **Overall Live-Readiness** | **4 / 10** | **Not Ready.** Requires fixing ~12 critical blockers and completing production infra (Phases 18–19) before public launch. |

---

## 🔴 Critical Blockers (Must Fix Before Live)

### 1. Hardcoded Fallback `JWT_ACCESS_SECRET` in WebSocket Server
- **Where:** `apps/ws-server/src/server.ts:38-41`, `apps/ws-server/src/index.ts:10-11`
- **Issue:** `WsServer` does not validate environment variables via `@cex/config`. If `JWT_ACCESS_SECRET` is unset, it silently falls back to `'test-jwt-access-secret-minimum-32-chars-long'`.
- **Why it's critical:** Any attacker can forge valid JWTs with that public string and subscribe to any user's private `'user'` WebSocket stream (live orders, fills, balances).
- **Fix:** Validate env vars via `loadConfig()` in `apps/ws-server/src/index.ts` and throw immediately in `WsServer` if `jwtSecret` is missing (outside explicit test injection).

### 2. Complete CSRF Validation Bypass & Wrong Cookie Checked on `/refresh`
- **Where:** `apps/api-gateway/src/routes/auth.ts:16-22, 63-64, 100-101`
- **Issue:** `assertCsrf(cookie, header)` returns without throwing in **all 4 combinations** of cookie/header presence (line 19 allows `cookie && !header`), making `throw new AppError('CSRF_INVALID', ...)` unreachable dead code. Additionally, `POST /api/v1/auth/refresh` (line 64) passes `REFRESH_COOKIE` (`refreshToken`) instead of `CSRF_COOKIE` (`csrfToken`) to `assertCsrf`.
- **Why it's critical:** Double-submit CSRF protection on `/refresh` and `/signout` is completely disabled.
- **Fix:** Require `Boolean(cookie && header && timingSafeEqual(...))` inside `assertCsrf`, and pass `request.cookies[CSRF_COOKIE]` on `POST /refresh`.

### 3. Unrestricted Balance Minting (`POST /wallet/deposit`) in Production
- **Where:** `apps/api-gateway/src/routes/trading.ts:422-476`, `apps/api-gateway/src/schemas/trading.ts:97-100`
- **Issue:** `POST /api/v1/wallet/deposit` is active regardless of `NODE_ENV === 'production'`. Worse, if `body.asset` doesn't exist, it **auto-creates an `Asset` row** for any string, and the 24h deposit cap has a TOCTOU race condition (no transaction lock).
- **Why it's critical:** Any user can mint unlimited funds and pollute the `Asset` table with arbitrary symbols (`USDT_1`, `USDT_2`) to bypass limits.
- **Fix:** Gate simulated deposits behind `NODE_ENV !== 'production'` (or replace with real custody/webhook deposits), disallow auto-creating assets, and enforce limits atomically.

### 4. Multi-Fill Trades Are Silently Dropped in Postgres
- **Where:** `packages/db/prisma/schema.prisma:146`, `apps/engine/src/engine/matcher.ts:247-270`, `apps/db-worker/src/projector.ts:248-259`
- **Issue:** `Trade` has `@@unique([engineSeq, createdAt])`. When a single taker order sweeps multiple resting maker orders, `matcher.ts` emits multiple `TRADE` events with the **exact same `engineSeq` and `createdAt`**. `EventProjector` runs `ON CONFLICT ("engineSeq", "createdAt") DO NOTHING`, silently dropping every fill after the first.
- **Why it's critical:** Trade history, fee accounting, and maker/taker records are permanently lost on any multi-fill execution.
- **Fix:** Remove `@@unique([engineSeq, createdAt])` and use `@@unique([id, createdAt])` (since `id` includes `tradeIndex`) so each fill persists cleanly.

### 5. `ORDER_REJECTED` Overwrites Live/Filled Orders in Postgres
- **Where:** `apps/db-worker/src/projector.ts:201-225`, `apps/engine/src/engine/engine.ts:189-221`
- **Issue:** If User B tries to cancel User A's live `OPEN` order (or anyone tries to cancel a `FILLED` order), the engine emits `ORDER_REJECTED` with that `orderId` and a newer `engineSeq`. `EventProjector` updates the existing `Order` row whenever `EXCLUDED."engineSeq" >= "Order"."engineSeq"`, overwriting `OPEN`/`FILLED` to `REJECTED`.
- **Why it's critical:** Any user who guesses or sees an `orderId` can corrupt its database status to `REJECTED`.
- **Fix:** Do not update an existing `Order` row to `REJECTED` on `CANCEL_ORDER` rejections (`NOT_OWNER`, `ORDER_NOT_FOUND`).

### 6. All `TRADE` & `CANCEL_ORDER` `LedgerEntry` Rows Record `delta = 0`
- **Where:** `apps/engine/src/engine/matcher.ts:440-452`, `apps/engine/src/engine/engine.ts:270-282`, `apps/db-worker/src/projector.ts:271-273`
- **Issue:** `BALANCE_UPDATED` events emitted during matching and cancellations omit `delta`, and `EventProjector` defaults missing `delta` to `0n`.
- **Why it's critical:** Financial reconciliation and audit trails via `LedgerEntry` are impossible because all trade/fee/cancel balance changes show `0`.
- **Fix:** Emit accurate signed `delta` values on every `BALANCE_UPDATED` event and remove dual-write mutations in `api-gateway` (`trading.ts`) that race with `db-worker`.

### 7. Engine Cold-Boot Starts with Zero Markets & Skips Queued Commands
- **Where:** `apps/engine/src/index.ts:14`, `apps/engine/src/runner/runner.ts:177-178, 299-311, 366-381`
- **Issue:**
  1. `EngineRunner.createWithRecovery()` never passes `marketConfigs` or `SEED_FROM_DB`, so on a fresh deploy `state.markets` is empty and all orders fail with `MARKET_NOT_ACTIVE`.
  2. `XGROUP CREATE engine.commands engine $ MKSTREAM` starts at `$`, skipping commands queued before engine boot.
  3. Commands are appended to the WAL journal **before** `Engine.process()` runs—if `process()` throws, the engine enters an infinite crash-replay boot loop.
- **Why it's critical:** Fresh deployments cannot trade, and any malformed command can brick the engine permanently.
- **Fix:** Hydrate markets from Postgres when `SEED_FROM_DB=true` on cold boot, start consumer group at `'0'`, and write to the WAL only after `Engine.process()` succeeds (or catch & emit a rejection).

### 8. Double `/api/v1/api/v1/` URL Bug in Frontend
- **Where:** `apps/web/src/lib/api.ts:201, 269, 316`, `.env`, `.env.example`
- **Issue:** `api.ts` prepends `NEXT_PUBLIC_API_URL` to endpoints that already start with `/api/v1/...`, while `.env` and `.env.example` set `NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1`. Requests resolve to `http://localhost:4000/api/v1/api/v1/...` (404).
- **Why it's critical:** Every API call fails with 404 when `NEXT_PUBLIC_API_URL` includes `/api/v1`.
- **Fix:** Set `NEXT_PUBLIC_API_URL=http://localhost:4000` (origin only, no `/api/v1`) or normalize trailing `/api/v1` in `ApiClient`.

### 9. Open Redirect on Sign-In (`?redirect=`)
- **Where:** `apps/web/src/app/signin/page.tsx:17, 42`
- **Issue:** `searchParams.get('redirect')` is passed straight into `router.push(redirectUrl)` with zero validation.
- **Why it's critical:** An attacker can craft `/signin?redirect=https://evil.com` or `//evil.com` to phish users right after login.
- **Fix:** Only allow relative paths starting with a single `/` (and not `//`), otherwise default to `/trade/SOL_USDT`.

### 10. Zero Production Containerization, Reverse Proxy, TLS, or CI/CD
- **Where:** Repository root (`docker-compose.yml`, missing `Dockerfile`s, missing `.github/workflows/`)
- **Issue:** There are **0 Dockerfiles**, **0 CI/CD workflows**, **0 Nginx/TLS configs**, **0 Prometheus/Grafana configs**, and `docker-compose.yml` only runs Postgres + Redis with hardcoded dev passwords (`cex_dev_pw`, `cex_dev_redis`). Furthermore, `db-worker` and `market-data` `start` scripts invoke `tsx src/index.ts` instead of compiled `node dist/index.js`, and `@cex/db` lacks `prisma migrate deploy`.
- **Why it's critical:** There is no repeatable, secure, TLS-terminated way to build, migrate, deploy, or monitor the 6 services in production.
- **Fix:** Complete Phase 19: multi-stage non-root `Dockerfile`s for all 6 apps, production `docker-compose.yml` with internal networking, Nginx with TLS/HSTS/WS-upgrade, `prisma migrate deploy` init container, `/metrics` + alerting, and GitHub Actions CI.

---

## 🟡 High Priority (Should Fix Before Live)

1. **Missing Rate Limits & Email Lockout DoS (`apps/api-gateway/src/index.ts:76`, `routes/auth.ts:27, 33-37, 63, 100`):**
   - `@fastify/rate-limit` has `global: false`. `/auth/signup` (heavy Argon2id hashing), `/auth/refresh`, `/auth/signout`, and `/wallet/*` have **no rate limits**.
   - `/auth/signin` locks an email globally for 1 hour after 10 failures regardless of IP, allowing trivial targeted account lockout DoS.
   - Missing `trustProxy` in `Fastify(...)` (`index.ts:40`), meaning behind Nginx/LB every user shares the proxy's IP rate-limit bucket.
2. **Weak Secret & Env Validation (`packages/config/src/index.ts:5-15`, `.env`):**
   - `JWT_ACCESS_SECRET` only enforces `z.string().min(1)`, allowing placeholder strings or 1-char secrets in production.
   - `CORS_ORIGINS` allows `*` alongside `credentials: true`.
   - `ws-server`, `db-worker`, `market-data`, and `rebuild.ts` bypass `loadConfig()` and fall back to hardcoded `cex_dev_redis`.
3. **Client `localStorage` Token Storage (`apps/web/src/lib/api.ts:206, 219`, `stores/useAuth.ts:32`):**
   - Access JWT and CSRF token are persisted in `localStorage`, exposing them to any XSS payload. Keep `accessToken` in memory only and rely on the `httpOnly` refresh cookie on page load.
4. **WebSocket DoS & Resync Storm (`apps/ws-server/src/server.ts:70-74`, `redis-subscriber.ts:142-146`):**
   - No `maxPayload` (defaults to 100 MiB in `ws`), no `Origin` check, no per-IP connection cap, and `jwt.verify` lacks `{ algorithms: ['HS256'] }` and post-auth expiry enforcement.
   - `handleDepthDelta` triggers a full snapshot re-fetch whenever `deltaSeq > lastSeq + 1n` on a **global** `engineSeq`, causing continuous resync storms whenever other markets or commands advance `engineSeq`.
5. **Fake / Synthetic Market Data Masking API Failures (`apps/web/src/app/page.tsx`, `trade/[symbol]/page.tsx`, `PriceChart.tsx`, `MarketTrades.tsx`):**
   - When API calls fail or return empty, the UI silently displays hardcoded prices (`142.50`), synthetic order books, fake trades, and generated candles. On a live exchange, fabricating market data on failure is dangerous; show an explicit degraded/offline banner instead.
6. **Zero-Backoff DB Retries & MarketData State Loss (`apps/db-worker/src/worker.ts:263-355`, `apps/market-data/src/service.ts:44-48`):**
   - `db-worker` retries transient Postgres errors 3 times in a synchronous loop with 0ms delay before dead-lettering to `engine.events.dead` (which has no consumer).
   - `MarketDataService` holds order book mirrors, 24h stats, and active candles purely in memory—restarting it wipes live market state.
7. **Missing Frontend Error & 404 Boundaries (`apps/web/src/app/`):**
   - Zero `error.tsx`, `global-error.tsx`, `not-found.tsx`, or `loading.tsx` files. Any unhandled `BigInt` or chart error crashes to an unstyled Next.js error screen, and unknown `/trade/[symbol]` routes silently fall back to `SOL_USDT` instead of 404.
8. **Silent `catch` Blocks & Division-by-Zero Risk (`apps/api-gateway/src/schemas/trading.ts`, `routes/trading.ts`):**
   - `createMarketSchema` / `updateMarketSchema` allow `tickSize: "0"` / `lotSize: "0"` (`RangeError: Division by zero`).
   - Scaled numeric inputs have no `<= INT64_MAX` upper bound (risking Postgres `BIGINT` overflow 500s).
   - `EngineRunner.runLoop` (`runner.ts:228`) and `EngineClient.runReplyConsumer` swallow errors with zero logging.

---

## 🟠 Medium Priority

- **Frontend Metadata, Favicon & Fonts (`apps/web/src/app/layout.tsx`, `next.config.mjs`):** Missing `favicon.ico` / app icons, missing `openGraph`/`twitter`/`metadataBase`, external `<link>` Google Fonts instead of `next/font/google`, and missing security headers (`CSP`, `X-Frame-Options`, `poweredByHeader: false`) in `next.config.mjs`.
- **WebSocket Heartbeat Validation (`apps/web/src/lib/ws.ts:402-409`):** Client sends `PING` every 20s but never checks for missed `PONG`s to force a reconnect on dead half-open sockets.
- **Admin Stale Claims & Unbounded Queries (`apps/api-gateway/src/middleware/auth.ts`, `routes/trading.ts`):** `requireRole(Role.ADMIN)` trusts stateless JWT claims for up to 15 minutes after demotion/deactivation; `POST /admin/withdrawals/:id/approve|reject` marks Postgres `COMPLETED`/`REJECTED` even if `engineReply.status === 'PENDING'`; `GET /admin/fees` loads all `Trade` rows into memory instead of using `groupBy`.
- **Missing Database Indexes (`packages/db/prisma/schema.prisma`):** Missing query indexes on `Deposit(userId, asset, createdAt)`, `Withdrawal(userId, createdAt)`, `Withdrawal(status, createdAt)`, `LedgerEntry(userId, createdAt)`, and `AuditLog(createdAt)`. Also `GET /trades/mine` ignores `query.cursor`, and `GET /klines` returns oldest candles (`ORDER BY bucket ASC`) instead of latest and ignores `from`/`to`.
- **Engine Snapshot Scaling & `MARKET BUY` Dust (`apps/engine/src/engine/engine.ts:586-597`, `matcher.ts:298`):** Up to 1M idempotency records are pretty-printed synchronously with `JSON.stringify(snapshot, null, 2)` + `fsyncSync`, stalling the event loop; `MARKET BUY` with unspent dust emits `ORDER_CANCELLED` instead of `FILLED`; `idempotency` ignores `paramsHash`.
- **Cookie Scoping & Unused Secrets (`apps/api-gateway/src/routes/auth.ts:10-14, 104-105`):** `refreshToken` uses `path: '/'` instead of `path: '/api/v1/auth'`; `clearCookie` omits matching `httpOnly`/`secure`/`sameSite` options; `JWT_REFRESH_SECRET` is required by config but unused.

---

## 🟢 What's Already Solid

- **Zero-Float Financial Arithmetic (`packages/money/src/index.ts`):** Deterministic `BigInt` math at $10^8$ scale with explicit `mulDiv` (floor) and `mulDivCeil` (ceiling) rounding so fees and buy locks never undercharge.
- **Deterministic Matching Core (`apps/engine/src/engine/engine.ts`, `book/`):** Pure synchronous `Engine.process()` with price-time priority (`SortedPriceLevels` + `DoublyLinkedList` `O(1)` FIFO queues) and `BalanceManager.checkInvariants()`.
- **WAL Journaling (`apps/engine/src/persistence/journal.ts`):** CRC32-checksummed binary/record WAL with `fsync()` before Redis ack/reply publishing.
- **Password & Refresh Token Architecture (`apps/api-gateway/src/services/auth-service.ts`):** Argon2id password hashing and SHA-256 hashed single-use rotating refresh tokens with token-family reuse detection.
- **TimescaleDB Integration (`packages/db/prisma/migrations/20261103211812_timescale/`):** `Trade` hypertable with automated `1m`, `5m`, `15m`, `1h`, and `1d` continuous aggregate candlestick views.
- **Admin RBAC Coverage & Clean Codebase:** All `/api/v1/admin/*` endpoints consistently enforce `requireRole(Role.ADMIN)`, and there are **0 `TODO`/`FIXME`/`HACK` comments** left in source files.

---

## ⚪ Nice-to-Have (Post-Launch)

- **Mobile Terminal Tabs (`apps/web/src/app/trade/[symbol]/page.tsx`):** Replace vertical stacking on `<1024px` screens with Chart / OrderBook / Trades / Orders tabs; adjust `Toast.tsx` width on `<400px` screens.
- **`SortedPriceLevels` Tree/Skip-List Upgrade (`apps/engine/src/book/sorted-price-levels.ts`):** Upgrade `Array.prototype.splice` (`O(L)`) to a balanced tree / skip-list (`O(log L)`) for deep order books.
- **Persist User Workspace Preferences (`apps/web/src/app/settings/page.tsx`):** Persist `soundEnabled` and `confirmOrders` in `localStorage` and wire them to order execution; replace static `"All systems normal"` / `"< 5μs match"` footer badges with live health polling.
- **Centralize Shared Money Math & Clean `console.error`:** Replace inline `(price * qty) / 100_000_000n` calculations with `@cex/money` helpers, and replace the 4 `console.error` calls in `apps/web/src` with structured error reporting/banners.
- **Structured Auth Audit Logs & Generic Signup Errors:** Log successful sign-in/sign-out events to `AuditLog` and avoid `EMAIL_TAKEN` enumeration on `/signup`.

---

## Architecture Overview

Kairos CEX is a 6-app, 5-package TypeScript ESM monorepo (`cex-monorepo`):
- **Apps:**
  - `apps/web` — Next.js 14 (App Router, Tailwind, Zustand, Lightweight Charts v4) on `:3000`
  - `apps/api-gateway` — Fastify 5 REST API, Auth, Zod validation, and Redis Stream producer on `:4000`
  - `apps/ws-server` — `ws` WebSocket gateway with Redis Pub/Sub fanout on `:8080`
  - `apps/engine` — Single-threaded in-memory matching engine, WAL journal + snapshotter
  - `apps/db-worker` — Redis Stream (`engine.events`) consumer projecting orders, trades, balances, and ledger rows to Postgres
  - `apps/market-data` — Redis Stream (`engine.events`) aggregator maintaining in-memory L2 depth mirrors, 24h rolling stats, and live candles
- **Shared Packages:** `@cex/config`, `@cex/db` (Prisma + Postgres 16 / TimescaleDB), `@cex/logger` (Winston), `@cex/money`, `@cex/types`.

---

## Test Coverage Summary

Running `npx vitest run` (with PostgreSQL and Redis offline) yielded **17 passed, 8 failed** test files (**133 passed, 6 failed, 40 skipped** out of 179 tests):

| Module | Test Files | Coverage & Gaps |
|---|---:|---|
| **`packages/money`** | 1 | Scaled math & wire serialization covered. |
| **`packages/logger`, `config`, `db`, `types`** | 5 | Logger covered; `config`/`db`/`types` are mostly smoke tests (`trade.integration.test.ts` requires DB). |
| **`apps/engine`** | 5 | Book, matcher, balance, journal/recovery covered; **1 CPU benchmark failed** (`72,732` vs `>= 100k` orders/s). Missing direct unit tests for `validatePlaceOrder` flags, `paramsHash`, `NOT_OWNER` cancel, and CLI scripts. |
| **`apps/api-gateway`** | 2 | Trading integration suite covers core flows (requires Redis + DB), but **`auth.ts` routes (`/signup`, `/signin`, `/refresh`, `/me`, `/signout`) have 0 route tests**, and `EngineClient` / `MarketConfigCache` lack unit tests. |
| **`apps/db-worker`** | 2 | Projector & worker integration tests (require Redis + DB); missing error-branch coverage. |
| **`apps/market-data`** | 2 | Candle manager & service integration tests (require Redis); missing private event tests. |
| **`apps/ws-server`** | 1 | Basic WS integration (requires Redis); missing invalid/expired JWT & malformed topic tests. |
| **`apps/web`** | 7 | Pure helper/store unit tests only (33 tests). **0 React component/page tests**, **0 `ws.ts` / `useAuth.ts` tests**, and **0 E2E tests** (Playwright/Cypress). |

---

## Deployment Checklist

### Security & Config
- [ ] Fix `assertCsrf` and pass `CSRF_COOKIE` in `apps/api-gateway/src/routes/auth.ts`
- [ ] Remove hardcoded JWT/Redis fallbacks in `ws-server`, `db-worker`, `market-data`, `engine`, and enforce `loadConfig()` everywhere
- [ ] Enforce `min(64)` on `JWT_ACCESS_SECRET` and reject placeholder/wildcard `CORS_ORIGINS` in `packages/config`
- [ ] Disable or remove `POST /api/v1/wallet/deposit` and `GET /api/v1/admin/test` in `NODE_ENV=production`
- [ ] Enable `global` rate limiting, route limits on `/signup` & `/refresh`, and Fastify `trustProxy`
- [ ] Move web `accessToken` out of `localStorage` into memory; validate `?redirect=` on `/signin`
- [ ] Add `maxPayload`, `Origin` validation, connection limits, and `{ algorithms: ['HS256'] }` + expiry checks to `ws-server`

### Engine & Data Integrity
- [ ] Fix `Trade` unique constraint (`@@unique([id, createdAt])`) so multi-fill trades are not dropped
- [ ] Stop `ORDER_REJECTED` from overwriting existing `Order` rows in `EventProjector`
- [ ] Emit real `delta` values on all `BALANCE_UPDATED` events and remove racing `api-gateway` DB writes
- [ ] Hydrate markets on engine cold start (`SEED_FROM_DB`), start `engine.commands` group from `'0'`, and append WAL after `process()`
- [ ] Add exponential backoff before dead-lettering in `db-worker` + build a DLQ replay/alert mechanism
- [ ] Fix `ws-server` per-market depth sequence tracking and `MarketDataService` startup hydration
- [ ] Add missing DB indexes (`Deposit`, `Withdrawal`, `LedgerEntry`, `AuditLog`) and fix `tickSize`/`lotSize` `> 0` + `INT64_MAX` bounds

### Frontend
- [ ] Fix `NEXT_PUBLIC_API_URL` double `/api/v1` prefix bug and use `wss://` for `NEXT_PUBLIC_WS_URL`
- [ ] Remove silent fake/synthetic market data fallbacks or gate behind explicit error banners
- [ ] Add `error.tsx`, `global-error.tsx`, `not-found.tsx`, `loading.tsx`, favicon/icons, and SEO metadata
- [ ] Add security headers + `poweredByHeader: false` in `next.config.mjs`

### Infrastructure, Observability & Testing
- [ ] Create multi-stage non-root `Dockerfile`s for all 6 apps and fix `db-worker`/`market-data` `start` scripts to run `node dist/index.js`
- [ ] Create production `docker-compose.yml` with internal network, `prisma migrate deploy` job, resource limits, and Nginx TLS reverse proxy
- [ ] Add `/metrics` Prometheus endpoints, Grafana dashboards, alerting rules, and automated Postgres + WAL backups
- [ ] Set up GitHub Actions CI (lint, typecheck, unit/integration tests with Postgres+Redis services, `npm audit`, `gitleaks`)
- [ ] Add auth route tests, E2E tests (Playwright), and run k6 load + chaos + reconciliation tests (Phase 18)
