# Kairos CEX — Structured Live-Readiness Remediation Plan

**Reference Report:** [`kairos-live-readiness-report.md`](./kairos-live-readiness-report.md)  
**Created:** November 29, 2026  

---

## Execution Workflow & Rules

Every bug in this plan follows a strict 5-step lifecycle:

1. **Align & Clarify First:** Before writing any code for a bug, explain clearly **what the bug is**, **how we will fix it**, and ask any **clarifying questions** (or confirm the approach if none).
2. **Mark `in-process`:** Update the bug's status from `pending` to `in-process` in this document before editing code.
3. **Implement & Self-Verify:** Apply the best possible production-grade fix and run unit/integration tests, typecheck, and build checks.
4. **User Verification:** Present the changes and exact test steps for you to test and verify.
5. **Approval & Transition:** Only after you reply **"approved"** (or confirm it's good), mark the bug `done` and move to the next item.

**Allowed Status Values:** `pending` | `in-process` | `done`

---

## Master Status Tracker

### Phase 1: Critical Blockers (`CB`)
| ID | Title | Area | Status |
|---|---|---|---|
| `CB-1` | Hardcoded `JWT_ACCESS_SECRET` Fallback in WebSocket Server | Security / WS | `done` |
| `CB-2` | Complete CSRF Validation Bypass & Wrong Cookie on `/refresh` | Security / Auth | `done` |
| `CB-3` | Unrestricted Balance Minting (`POST /wallet/deposit`) in Production | Security / API | `done` |
| `CB-4` | Multi-Fill Trades Silently Dropped by Postgres Unique Constraint | Data / DB | `done` |
| `CB-5` | `ORDER_REJECTED` Overwrites Live/Filled Orders in Postgres | Data / DB Worker | `done` |
| `CB-6` | `TRADE` & `CANCEL_ORDER` `LedgerEntry` Rows Record `delta = 0` | Engine / Data | `in-process` |
| `CB-7` | Engine Cold-Boot Starts with 0 Markets, Skips Queue & WAL Boot-Loops | Engine / Runner | `pending` |
| `CB-8` | Double `/api/v1/api/v1/` URL Bug in Frontend API Client | Frontend / Config | `pending` |
| `CB-9` | Open Redirect Vulnerability on Sign-In (`?redirect=`) | Security / Frontend | `pending` |
| `CB-10` | Missing Production Dockerfiles, Compose Stack, TLS Proxy & CI/CD | Infra / DevOps | `pending` |

### Phase 2: High Priority (`HP`)
| ID | Title | Area | Status |
|---|---|---|---|
| `HP-1` | Missing Rate Limits (`/signup`, `/refresh`, `/wallet/*`), Email Lockout DoS & `trustProxy` | Security / API | `pending` |
| `HP-2` | Weak Secret/Env Validation & Hardcoded Redis Password Fallbacks | Security / Config | `pending` |
| `HP-3` | Client `localStorage` Storage of JWT Access & CSRF Tokens | Security / Frontend | `pending` |
| `HP-4` | WebSocket DoS Protections (`maxPayload`, `Origin`, Limits, Alg Pinning, Expiry) | Security / WS | `pending` |
| `HP-5` | WebSocket Depth Sequence Gap Resync Storm & MarketData Cold-Restart State Loss | Market Data / WS | `pending` |
| `HP-6` | Fake/Synthetic Market Data Masking Real API Failures | Frontend / UX | `pending` |
| `HP-7` | Zero-Backoff DB Retries & Unconsumed Dead-Letter Queue (`engine.events.dead`) | Data / DB Worker | `pending` |
| `HP-8` | Missing Frontend Error, 404 & Loading Boundaries + Input Validation Gaps | Frontend / API | `pending` |

### Phase 3: Low Priority & Hardening (`LP`)
| ID | Title | Area | Status |
|---|---|---|---|
| `LP-1` | Admin Stale JWT Claims, Unchecked `engineReply.status` & Unbounded `/admin/fees` | API / Admin | `pending` |
| `LP-2` | Missing Database Indexes, Ignored `cursor` in `/trades/mine` & `/klines` Query Fixes | Data / DB | `pending` |
| `LP-3` | Cookie Scoping (`path: '/api/v1/auth'`), `clearCookie` Options & Unused `JWT_REFRESH_SECRET` | Auth / Config | `pending` |
| `LP-4` | Engine Snapshot Blocking/Size, `paramsHash` Idempotency & `MARKET BUY` Dust Status | Engine | `pending` |
| `LP-5` | Silent `catch` Blocks, Unchecked `pipeline.exec()` & Stream Trimming | Reliability / Logs | `pending` |
| `LP-6` | Frontend SEO, Favicon, `next/font/google`, Security Headers & WS `PONG` Timeout | Frontend | `pending` |
| `LP-7` | Disable `/api/v1/admin/test` in Production & Fix `429` Error Message | API Gateway | `pending` |
| `LP-8` | Centralize Inline Scaled Math (`@cex/money`), `INT64_MAX` & `tickSize > 0` Bounds | Validation / Math | `pending` |
| `LP-9` | Mobile Terminal Tabs, Toast Width, Persistent Settings & Live Footer Status | Frontend / UX | `pending` |
| `LP-10` | `SortedPriceLevels` `O(log L)` Upgrade & `BookMirror` Heap/Index Optimization | Performance | `pending` |
| `LP-11` | Test Coverage Gaps (Auth Routes, UI Components, Playwright E2E, k6 Load & Chaos) | Testing | `pending` |

---

## Phase 1: Critical Blockers (Must Fix Before Live)

### `CB-1` — Hardcoded Fallback `JWT_ACCESS_SECRET` in WebSocket Server
- **Status:** `done`
- **Where:** `apps/ws-server/src/server.ts:38-41`, `apps/ws-server/src/index.ts:10-11`
- **Problem:** `WsServer` does not validate environment variables through `@cex/config`. If `JWT_ACCESS_SECRET` is unset, it falls back to `'test-jwt-access-secret-minimum-32-chars-long'`, allowing any attacker to forge valid JWTs and subscribe to any user's private `'user'` WebSocket stream.
- **Best Possible Solution:**
  1. Call `loadConfig()` (or a shared service-specific Zod env loader from `@cex/config`) in `apps/ws-server/src/index.ts` at startup so missing/weak `JWT_ACCESS_SECRET` or `REDIS_URL` causes an immediate fail-fast exit.
  2. In `WsServer` constructor (`apps/ws-server/src/server.ts`), require `options.jwtSecret ?? process.env.JWT_ACCESS_SECRET` and throw an Error if neither is provided (never fall back to a hardcoded string).
  3. Update `apps/ws-server/src/server.test.ts` to explicitly pass `jwtSecret` in test options if not already doing so.
- **Verification:** Run `ws-server` unit/integration tests and verify startup throws when `JWT_ACCESS_SECRET` is unset.

---

### `CB-2` — Complete CSRF Validation Bypass & Wrong Cookie Checked on `/refresh`
- **Status:** `done`
- **Where:** `apps/api-gateway/src/routes/auth.ts:16-22, 63-64, 100-101`
- **Problem:** `assertCsrf(cookie, header)` returns without error in all 4 combinations of presence/absence (`if (cookie && !header) return;` makes the `throw` unreachable dead code). Furthermore, `POST /api/v1/auth/refresh` passes `request.cookies[REFRESH_COOKIE]` instead of `request.cookies[CSRF_COOKIE]` to `assertCsrf`.
- **Best Possible Solution:**
  1. Fix `assertCsrf(cookie, header)` to strictly require both `cookie` and `header` to be non-empty strings of equal length and match via `crypto.timingSafeEqual(Buffer.from(cookie), Buffer.from(header))`. Otherwise throw `new AppError('CSRF_INVALID', 'Invalid CSRF token', 403)`.
  2. In `POST /api/v1/auth/refresh` (line 64), pass `request.cookies[CSRF_COOKIE]` instead of `request.cookies[REFRESH_COOKIE]`.
  3. Verify the frontend (`apps/web/src/lib/api.ts`) sends the `x-csrf-token` header matching the `csrfToken` cookie on both `/refresh` and `/signout`.
- **Verification:** Write integration tests covering missing CSRF cookie, missing `x-csrf-token` header, mismatched token (expecting `403 CSRF_INVALID`), and valid double-submit flow (expecting `200`).

---

### `CB-3` — Unrestricted Balance Minting (`POST /wallet/deposit`) in Production
- **Status:** `done`
- **Where:** `apps/api-gateway/src/routes/trading.ts:422-476`, `apps/api-gateway/src/schemas/trading.ts:97-100`
- **Problem:** `POST /api/v1/wallet/deposit` is active in all environments including `production`, auto-creates arbitrary `Asset` rows if `body.asset` doesn't exist, reads `process.env.DEV_DEPOSIT_MAX` directly, and has a TOCTOU race condition on the 24h deposit limit check.
- **Best Possible Solution:**
  1. Guard the simulated deposit route behind `if (app.gatewayConfig.NODE_ENV !== 'production')` (or an explicit `ENABLE_SIMULATED_DEPOSITS=true` flag that is strictly disallowed when `NODE_ENV === 'production'`).
  2. Remove automatic `prisma.asset.create` — reject unknown assets with `400 INVALID_ASSET` by validating against existing active `Asset` records.
  3. Wrap the 24h sum check + `Deposit` creation inside a serializable Postgres transaction or advisory lock (`pg_advisory_xact_lock`) keyed on `(userId, asset)` and read `DEV_DEPOSIT_MAX` from `app.gatewayConfig`.
- **Verification:** Test that `POST /wallet/deposit` returns `404`/`403` in production mode, rejects unknown assets, and enforces `DEV_DEPOSIT_MAX` under concurrent requests.

---

### `CB-4` — Multi-Fill Trades Silently Dropped by Postgres Unique Constraint
- **Status:** `done`
- **Where:** `packages/db/prisma/schema.prisma:146`, `apps/engine/src/engine/matcher.ts:247-270`, `apps/db-worker/src/projector.ts:248-259`
- **Problem:** `Trade` defines `@@unique([engineSeq, createdAt])`. When a single taker order sweeps multiple resting maker orders, `matcher.ts` emits multiple `TRADE` events with the identical `engineSeq` and `createdAt`, differing only by `tradeIndex` in `id` (`t-${engineSeq}-${tradeIndex}`). `EventProjector` executes `ON CONFLICT ("engineSeq", "createdAt") DO NOTHING`, silently dropping every fill after the first.
- **Best Possible Solution:**
  1. Create a new Prisma migration replacing `@@unique([engineSeq, createdAt])` on `Trade` with `@@unique([id, createdAt])` (or relying on the composite primary key `(id, createdAt)` required by TimescaleDB hypertables) and adding a non-unique index `@@index([engineSeq])`.
  2. Update `EventProjector` (`apps/db-worker/src/projector.ts`) to use `ON CONFLICT ("id", "createdAt") DO NOTHING`.
  3. Update `packages/db/src/trade.integration.test.ts` to verify that multiple fills sharing the same `engineSeq` and `createdAt` (with distinct `id`s) all persist while duplicate `id`s are idempotently ignored.
- **Verification:** Verified — migration `20261129193800_trade_multi_fill` applied cleanly to live PostgreSQL/TimescaleDB, `packages/db/src/trade.integration.test.ts` passed against the live DB, and Prisma validation, `@cex/db-worker` build, monorepo typecheck, `projector.test.ts`, and ESLint all passed.

---

### `CB-5` — `ORDER_REJECTED` Overwrites Live/Filled Orders in Postgres
- **Status:** `done`
- **Where:** `apps/db-worker/src/projector.ts:201-225`, `apps/engine/src/engine/engine.ts:189-221`
- **Problem:** When User B attempts to cancel User A's live `OPEN` order (or anyone tries to cancel an already `FILLED` order), the engine emits `ORDER_REJECTED` carrying that `orderId` and a newer `engineSeq`. `EventProjector` updates the existing `Order` row whenever `EXCLUDED."engineSeq" >= "Order"."engineSeq"`, corrupting the live/filled order's status to `REJECTED`.
- **Best Possible Solution:**
  1. Separate rejection semantics: either emit a distinct `CANCEL_REJECTED` event type from `Engine.process` for failed cancellations, OR in `EventProjector` only apply `ORDER_REJECTED` if no `Order` row exists yet (`ON CONFLICT ("id") DO NOTHING` for `ORDER_REJECTED`), since a valid existing order in Postgres should never transition from `OPEN`/`PARTIAL`/`FILLED` to `REJECTED`.
  2. Add an `ORDER_REJECTED` test in `apps/db-worker` proving an unauthorized cancel does not mutate an existing `OPEN` or `FILLED` order.
- **Verification:** Verified — `EventProjector` routes `ORDER_REJECTED` to `ON CONFLICT ("id") DO NOTHING` (preserving `(userId, clientOrderId)` invariant checks), and `projector.test.ts` (5/5), live PostgreSQL/Redis `worker.test.ts` (8/8), `@cex/db-worker` build, monorepo typecheck, and ESLint all passed.

---

### `CB-6` — `TRADE` & `CANCEL_ORDER` `LedgerEntry` Rows Record `delta = 0`
- **Status:** `in-process`
- **Where:** `apps/engine/src/engine/matcher.ts:440-452`, `apps/engine/src/engine/engine.ts:270-282`, `apps/db-worker/src/projector.ts:271-273`, `apps/api-gateway/src/routes/trading.ts:128-155, 199-206, 495-530`
- **Problem:** `BALANCE_UPDATED` events emitted during matching and order cancellation omit `delta`, causing `EventProjector` to write `delta = 0n` into `LedgerEntry`. Meanwhile, `api-gateway` performs direct `prisma.order` / `prisma.balance` writes that race with `db-worker`.
- **Best Possible Solution:**
  1. Update `BalanceManager.settleTrade` / `unlock` and `matcher.ts` / `engine.ts` to track exact signed `delta` (`availableDelta` / total balance delta) for every `BALANCE_UPDATED` event emitted during `TRADE`, `CANCEL_ORDER`, and `PLACE_ORDER` lock/unlock.
  2. Update `EventProjector` to persist the accurate `delta` in `LedgerEntry` and verify conservation (`sum(delta) == 0` across users + fee account per asset on trades).
  3. Eliminate racing DB writes in `apps/api-gateway/src/routes/trading.ts` (`POST /order`, `DELETE /order/:id`, `POST /wallet/deposit`) or guard them strictly by `engineSeq` so `db-worker` is the single authoritative projector of engine state.
- **Verification:** Verified (awaiting final approval) — `LedgerEntry.delta = (available + locked)_after - (available + locked)_before` across `DEPOSIT`, `WITHDRAW_*`, `PLACE_ORDER`, `CANCEL_ORDER`, `TRADE`, and `__fee__` (`FEE`), missing mandatory `delta` rejected in `EventProjector`, and `api-gateway` writes guarded by `engineSeq < replySeq` / `lastEngineSeq < replySeq`. Passed: `engine.test.ts` + `balance.test.ts` (24/24), live PostgreSQL/Redis `worker.test.ts` + `projector.test.ts` (15/15 including out-of-order 105 vs 104, duplicate deposit, and missing-delta tests), `deposit.test.ts` + `trading.test.ts` (28/28), all package builds, `npm run typecheck`, and ESLint on `db-worker`/`api-gateway`/`market-data` (0 errors; 4 pre-existing unrelated ESLint errors in `engine`).

---

### `CB-7` — Engine Cold-Boot Starts with 0 Markets, Skips Queue & WAL Boot-Loops
- **Status:** `pending`
- **Where:** `apps/engine/src/index.ts:14`, `apps/engine/src/runner/runner.ts:177-178, 299-311, 366-381`, `apps/engine/src/persistence/recovery.ts`
- **Problem:**
  1. `EngineRunner.createWithRecovery()` does not pass `marketConfigs` or `SEED_FROM_DB` into `recoverEngine()`, so on a cold boot `state.markets` is empty and all orders fail with `MARKET_NOT_ACTIVE`.
  2. `XGROUP CREATE engine.commands engine $ MKSTREAM` uses `$`, dropping any commands pushed before engine startup.
  3. `JournalWriter.append()` runs *before* `Engine.process()`, so any command that throws an uncaught exception gets persisted to the WAL and crashes the engine in an infinite boot loop on restart.
- **Best Possible Solution:**
  1. In `apps/engine/src/index.ts`, when `SEED_FROM_DB=true` and no snapshot/journal exists (or to sync new markets), load active `Market` configs (and initial balances if cold) from Postgres and pass them into `createWithRecovery()`.
  2. Change initial `XGROUP CREATE` in `runner.ts:178` from `'$'` to `'0'` so unconsumed queued commands are processed on first boot.
  3. Wrap `Engine.process()` in `try/catch` *before* writing to the journal: if `process()` throws on a malformed command, log the error, emit an internal rejection reply without appending the poison command to the WAL, and `XACK` it (or route to a dead-letter stream). Only append valid processed records to the WAL.
- **Verification:** Test cold boot from an empty `./data/engine` directory with pre-queued Redis commands and verify markets load, queued commands execute, and poison commands do not boot-loop.

---

### `CB-8` — Double `/api/v1/api/v1/` URL Bug in Frontend API Client
- **Status:** `pending`
- **Where:** `apps/web/src/lib/api.ts:201, 269, 316`, `.env`, `.env.example`
- **Problem:** `api.ts` concatenates `${this.baseUrl}${endpoint}` where every `endpoint` already begins with `/api/v1/...`, while `.env` and `.env.example` set `NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1`, producing `http://localhost:4000/api/v1/api/v1/...` (404).
- **Best Possible Solution:**
  1. Standardize `NEXT_PUBLIC_API_URL` in `.env` and `.env.example` to `http://localhost:4000` (origin only, or empty string `""` when served behind Next.js rewrites / Nginx reverse proxy).
  2. Make `ApiClient` defensive in `apps/web/src/lib/api.ts`: strip any trailing `/api/v1` or `/` from `baseUrl` in the constructor so even if an environment passes `https://api.example.com/api/v1`, it never double-prefixes.
- **Verification:** Add unit tests in `apps/web/src/lib/api.test.ts` testing `baseUrl` normalization with `""`, `"http://localhost:4000"`, and `"http://localhost:4000/api/v1"`.

---

### `CB-9` — Open Redirect Vulnerability on Sign-In (`?redirect=`)
- **Status:** `pending`
- **Where:** `apps/web/src/app/signin/page.tsx:17, 42`
- **Problem:** `searchParams.get('redirect')` is passed directly into `router.push(redirectUrl)` without validating that it is a safe same-origin relative path (e.g., `?redirect=//evil.com` or `?redirect=https://evil.com`).
- **Best Possible Solution:**
  1. Create a `getSafeRedirectUrl(raw: string | null, fallback = '/trade/SOL_USDT')` helper that only accepts paths starting with a single `/` and not `//` or `/\` (and no protocol/control chars), returning `fallback` otherwise.
  2. Apply it in `apps/web/src/app/signin/page.tsx` and cover it with unit tests.
- **Verification:** Unit-test `getSafeRedirectUrl` against `https://evil.com`, `//evil.com`, `/\evil.com`, `javascript:alert(1)`, and valid paths like `/wallet`.

---

### `CB-10` — Missing Production Dockerfiles, Compose Stack, TLS Proxy & CI/CD
- **Status:** `pending`
- **Where:** Monorepo root (`docker-compose.yml`, `apps/*/package.json`, `packages/db/package.json`, `.github/workflows/`)
- **Problem:** No `Dockerfile`s exist for the 6 apps; `docker-compose.yml` only runs dev Postgres/Redis with hardcoded credentials; `db-worker` and `market-data` `start` scripts run `tsx src/index.ts` instead of compiled `node dist/index.js`; `@cex/db` has no `prisma migrate deploy` script; and there is no Nginx TLS proxy, Prometheus/Grafana stack, or GitHub Actions CI.
- **Best Possible Solution:**
  1. Fix `start` scripts in `apps/db-worker/package.json` and `apps/market-data/package.json` to `node dist/index.js`, and add `"db:migrate:deploy": "prisma migrate deploy"` to `packages/db/package.json`.
  2. Create optimized multi-stage, non-root `Dockerfile`s for all 6 apps (`api-gateway`, `engine`, `db-worker`, `market-data`, `ws-server`, `web`) plus a migration job.
  3. Create `docker-compose.prod.yml` with internal Docker networking, `restart: unless-stopped`, resource limits, `engine-data` persistent volume, environment-injected secrets, and an `nginx` reverse proxy (TLS, HTTP→HTTPS redirect, `/api/` → `api-gateway`, `/ws` WS upgrade → `ws-server`, `/` → `web`).
  4. Add `/metrics` Prometheus endpoints + basic `prometheus.yml` / Grafana provisioning, and `.github/workflows/ci.yml` running lint, typecheck, tests (with Postgres + Redis service containers), and Docker image build checks.
- **Verification:** Run `docker compose -f docker-compose.prod.yml config`, build all 6 images locally, and verify full-stack boot and health checks.

---

## Phase 2: High Priority (Should Fix Before Live)

### `HP-1` — Missing Rate Limits, Email Lockout DoS & Fastify `trustProxy`
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/index.ts:40, 76`, `apps/api-gateway/src/routes/auth.ts:27, 33-37, 63, 100`, `apps/api-gateway/src/routes/trading.ts:422, 675`
- **Problem:** `@fastify/rate-limit` uses `global: false`, leaving `/auth/signup` (CPU-heavy Argon2id), `/auth/refresh`, `/auth/signout`, and `/wallet/*` completely unthrottled. Meanwhile, `/auth/signin` locks an email globally for 1 hour after 10 failures regardless of IP (enabling targeted lockout DoS), and missing `trustProxy` causes all proxied clients to share one IP bucket.
- **Best Possible Solution:**
  1. Configure `trustProxy: config.NODE_ENV === 'production' ? 1 : false` (or configurable `TRUST_PROXY`) on Fastify initialization.
  2. Enable a reasonable global rate limit (e.g., `120` req/min/IP) and explicit strict route limits on `/auth/signup`, `/auth/refresh`, `/auth/signout`, and `/wallet/*`.
  3. Key login failure throttling on `(ip, email)` or apply progressive backoff instead of global 1-hour account lockouts.
- **Verification:** Integration tests verifying `429` responses on `/signup` and `/refresh` bursts, `X-Forwarded-For` IP isolation, and non-global lockout behavior.

---

### `HP-2` — Weak Secret/Env Validation & Hardcoded Redis Password Fallbacks
- **Status:** `pending`
- **Where:** `packages/config/src/index.ts:5-15`, `apps/ws-server/src/server.ts:46-49`, `apps/db-worker/src/worker.ts:58-61`, `apps/db-worker/src/cli/rebuild.ts:38-40`, `apps/market-data/src/service.ts:63-66`, `apps/engine/src/runner/runner.ts:116`, `apps/api-gateway/src/engine/engine-client.ts:66`
- **Problem:** `configSchema` only enforces `min(1)` on `JWT_ACCESS_SECRET`, `SEED_ADMIN_PASSWORD`, and `CORS_ORIGINS` (allowing `replace-with-...` placeholders and `*` with `credentials: true`). Meanwhile, 4 services bypass `loadConfig()` and embed `'redis://:cex_dev_redis@localhost:6379'` as fallbacks.
- **Best Possible Solution:**
  1. Strengthen `packages/config/src/index.ts`: in `production`, require `JWT_ACCESS_SECRET.length >= 32` (rejecting `"replace-with-"` strings), validate `CORS_ORIGINS` entries as valid URLs (rejecting `*`), and make `SEED_ADMIN_PASSWORD` optional outside seed scripts.
  2. Use `@cex/config` across `ws-server`, `db-worker`, `market-data`, and `engine` entrypoints, and remove hardcoded `cex_dev_redis` credential fallbacks from production runtime classes.
- **Verification:** Test `loadConfig()` rejection of weak/placeholder secrets and wildcard CORS in `NODE_ENV=production`.

---

### `HP-3` — Client `localStorage` Storage of JWT Access & CSRF Tokens
- **Status:** `pending`
- **Where:** `apps/web/src/lib/api.ts:206, 219, 229-230, 328`, `apps/web/src/stores/useAuth.ts:32, 56, 108`
- **Problem:** Storing `kairos_token` and `kairos_csrf` in `localStorage` exposes bearer tokens to any XSS script.
- **Best Possible Solution:**
  1. Keep `accessToken` strictly in memory (inside `ApiClient` / `useAuth` Zustand state).
  2. On initial app mount (`AuthGuard` / `Providers`), call `POST /api/v1/auth/refresh` (which uses the `httpOnly` `refreshToken` cookie + double-submit `csrfToken` cookie read from `document.cookie`) to silently obtain a fresh in-memory `accessToken`.
  3. Remove `kairos_token` and `kairos_csrf` from `localStorage`.
- **Verification:** Refresh the browser after signing in and verify session continuity works cleanly via the `httpOnly` cookie with zero tokens in `localStorage`.

---

### `HP-4` — WebSocket DoS Protections (`maxPayload`, `Origin`, Limits, Alg Pinning & Expiry)
- **Status:** `pending`
- **Where:** `apps/ws-server/src/server.ts:70-74, 138-159, 277-295, 328-358`, `apps/api-gateway/src/index.ts:75`
- **Problem:** `WebSocketServer` allows 100 MiB frames (default `maxPayload`), performs no `Origin` check on upgrade, has no per-IP/global connection limits, skips `{ algorithms: ['HS256'] }` pinning, never disconnects when the 15m JWT expires, and accepts arbitrary unvalidated subscription topic strings.
- **Best Possible Solution:**
  1. Set `maxPayload: 16 * 1024` (16 KB) on `WebSocketServer`, add `verifyClient` checking `Origin` against `CORS_ORIGINS` in production, and enforce max connections per IP and globally.
  2. Pin `{ algorithms: ['HS256'] }` in both `@fastify/jwt` and `ws-server`'s `jwt.verify`, store `decoded.exp` on `ConnectionState`, and revoke/close `'user'` streams upon expiration (or require fresh `AUTH` token).
  3. Validate `SUBSCRIBE` topic names against a strict regex and active market list from Redis.
- **Verification:** Test oversized frame rejection, invalid `Origin` rejection, expired JWT rejection/disconnect, and invalid topic errors.

---

### `HP-5` — WebSocket Depth Resync Storm & MarketData Cold-Restart State Loss
- **Status:** `pending`
- **Where:** `apps/ws-server/src/redis-subscriber.ts:142-146`, `apps/market-data/src/service.ts:44-48, 113-139, 156-161, 243-254`
- **Problem:**
  1. `RedisSubscriber` checks `deltaSeq > lastSeq + 1n` on a **global** `engineSeq` (which increments across all markets and non-depth commands, and is coalesced by `DepthThrottler`), triggering constant full-snapshot re-fetches.
  2. `MarketDataService` holds `BookMirror`, `Rolling24hStats`, and `CandleManager` only in memory—restarting it wipes live books, 24h stats, and active candles. Also `stop()` flushes before `await this.loopPromise`, and malformed entries are ACKed early.
- **Best Possible Solution:**
  1. Track a per-market monotonic `depthSeq` in `DepthThrottler` / `MarketDataService` (e.g., `prevDepthSeq` + `depthSeq` on each emitted `DEPTH_DELTA` and `depth:<market>` snapshot) so `ws-server` detects real market-level gaps without false positives from global `engineSeq` jumps.
  2. On `MarketDataService.start()`, seed active markets and hydrate initial `BookMirror` / `CandleManager` state (from Postgres recent trades / engine snapshot or Redis), fix `stop()` to `await this.loopPromise` *before* `flushDepthDeltas()`, and validate messages before adding to `ackIds`.
- **Verification:** Place orders across two markets concurrently and verify incremental `DEPTH_DELTA` frames flow without triggering snapshot resync storms; restart `market-data` and verify state recovery.

---

### `HP-6` — Fake/Synthetic Market Data Masking Real API Failures
- **Status:** `pending`
- **Where:** `apps/web/src/app/page.tsx`, `apps/web/src/app/trade/[symbol]/page.tsx`, `apps/web/src/components/trading/PriceChart.tsx`, `apps/web/src/components/trading/MarketTrades.tsx`
- **Problem:** When backend requests fail or return empty, the frontend silently renders fabricated prices (`142.50`), synthetic order books, fake trades, and synthetic candles without warning the user.
- **Best Possible Solution:**
  1. Remove synthetic order-book/trade/ticker fallbacks in `page.tsx`, `trade/[symbol]/page.tsx`, and `MarketTrades.tsx`; instead display an explicit empty state or `"Live market data unavailable — retrying..."` error banner when API calls fail.
  2. For `PriceChart.tsx`, only show real `/api/v1/klines` candles (with a clear `"No historical trades yet"` empty overlay when 0 candles exist, rather than inventing fake price action in production).
- **Verification:** Stop `api-gateway` and confirm the UI clearly surfaces a connection/API error state rather than displaying fake prices.

---

### `HP-7` — Zero-Backoff DB Retries & Unconsumed Dead-Letter Queue (`engine.events.dead`)
- **Status:** `pending`
- **Where:** `apps/db-worker/src/worker.ts:140-170, 263-355`
- **Problem:** `handlePoisonEntry` and `handleFailedBatch` retry 3 times in a synchronous tight loop with **0ms delay**, moving valid financial events into `engine.events.dead` (which has no consumer or alerting) during any brief Postgres hiccup. `recoverPending()` also lacks error handling.
- **Best Possible Solution:**
  1. Add exponential backoff (e.g., `100ms`, `500ms`, `2000ms`) for transient DB/network errors before dead-lettering, and distinguish transient connection errors (keep retrying / pause consumption) from permanent schema/data errors (DLQ + error log/metric).
  2. Wrap `recoverPending()` in retry/error handling and provide a CLI script (`dbw:replay-dead`) to inspect and replay `engine.events.dead` safely.
- **Verification:** Unit-test transient failure backoff in `worker.test.ts` and verify DLQ replay script.

---

### `HP-8` — Missing Frontend Error, 404 & Loading Boundaries + Input Validation Gaps
- **Status:** `pending`
- **Where:** `apps/web/src/app/` (`error.tsx`, `global-error.tsx`, `not-found.tsx`, `loading.tsx`, `trade/[symbol]/page.tsx:107`, `signin/page.tsx`, `signup/page.tsx`, `lib/api.ts:16-19, 301`)
- **Problem:**
  1. No `error.tsx`, `global-error.tsx`, `not-found.tsx`, or `loading.tsx` routes exist (`Skeleton.tsx` is unused), and invalid `/trade/[symbol]` URLs silently redirect to `SOL_USDT` instead of 404.
  2. `api.ts` has duplicate `AuthResponse` interfaces, fails on `204` responses, has no fetch timeout (`AbortController`), and interpolates URL params without `encodeURIComponent`.
  3. `signin`/`signup` don't trim email before submission and lack `noValidate` + `aria-invalid`/`aria-describedby`.
- **Best Possible Solution:**
  1. Add `app/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx`, and `loading.tsx` (using `Skeleton.tsx`), and call `notFound()` when `[symbol]` does not match any active market.
  2. Clean up `api.ts` (remove duplicate `AuthResponse`, handle `204`/empty bodies, add `AbortController` timeout, wrap params with `encodeURIComponent`).
  3. Trim email in `signin`/`signup`, add `noValidate`, and wire `aria-invalid` / `aria-describedby` in `Input.tsx`.
- **Verification:** Visit `/trade/INVALID_PAIR` (expect 404), trigger a component error (expect styled recovery UI), and run `next build` + `vitest`.

---

## Phase 3: Low Priority, Medium Hardening & Post-Launch (`LP`)

### `LP-1` — Admin Stale JWT Claims, Unchecked `engineReply.status` & Unbounded `/admin/fees`
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/middleware/auth.ts:7-19`, `apps/api-gateway/src/routes/trading.ts:1031-1041, 1083-1093, 1123-1136`
- **Problem:** `requireRole(Role.ADMIN)` trusts stateless JWT claims without checking current DB `role`/`isActive`; admin withdrawal approve/reject updates Postgres even if `engineReply.status === 'PENDING'`; `GET /admin/fees` loads all `Trade` rows into memory.
- **Best Possible Solution:** Query `User.role` & `User.isActive` in `requireRole(Role.ADMIN)` (or short-TTL cache invalidated on user update), require `engineReply.status === 'OK'` (or return `202`) on withdrawal actions, and replace the full `Trade` table scan with `prisma.trade.groupBy`.
- **Verification:** Integration test demoting an admin or timing out engine on withdrawal approval.

---

### `LP-2` — Missing Database Indexes, Ignored `cursor` in `/trades/mine` & `/klines` Query Fixes
- **Status:** `pending`
- **Where:** `packages/db/prisma/schema.prisma`, `apps/api-gateway/src/routes/trading.ts:331-350, 626-636`
- **Problem:** Missing query indexes on `Deposit(userId, asset, createdAt)`, `Withdrawal(userId, createdAt)`, `Withdrawal(status, createdAt)`, `LedgerEntry(userId, createdAt)`, `AuditLog(createdAt)`, and `RefreshToken(userId)`; `GET /trades/mine` ignores `query.cursor`; `GET /klines` uses `$queryRawUnsafe` with `ORDER BY bucket ASC` (returning oldest candles) and ignores `from`/`to`.
- **Best Possible Solution:** Add a Prisma migration with all missing indexes, wire `cursor` pagination in `/trades/mine`, and replace `$queryRawUnsafe` in `/klines` with static per-interval `$queryRaw` queries supporting `from`/`to` and returning the latest `limit` buckets in ascending order.
- **Verification:** Run Prisma migration and test `/trades/mine` cursor pagination and `/klines` `from`/`to` + latest-candle ordering.

---

### `LP-3` — Cookie Scoping (`path: '/api/v1/auth'`), `clearCookie` Options & Unused `JWT_REFRESH_SECRET`
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/routes/auth.ts:10-14, 104-105`, `packages/config/src/index.ts:8`
- **Problem:** `refreshToken` uses `path: '/'` (sent on every API call); `clearCookie` omits `httpOnly`/`secure`/`sameSite`; `JWT_REFRESH_SECRET` is validated in config but never used.
- **Best Possible Solution:** Scope `refreshToken` cookie to `path: '/api/v1/auth'`, pass identical cookie options to `clearCookie`, and either remove `JWT_REFRESH_SECRET` from `configSchema` or use it as an HMAC pepper for refresh tokens.
- **Verification:** Inspect `Set-Cookie` headers on `/signin`, `/refresh`, and `/signout` in auth integration tests.

---

### `LP-4` — Engine Snapshot Scaling, `paramsHash` Idempotency & `MARKET BUY` Dust Status
- **Status:** `pending`
- **Where:** `apps/engine/src/engine/engine.ts:99-110, 514, 586-597, 643-649`, `apps/engine/src/persistence/snapshot.ts:32-46`, `apps/engine/src/engine/matcher.ts:298, 390-414`
- **Problem:** Up to 1M idempotency records are serialized with blocking pretty-printed `JSON.stringify(snapshot, null, 2)` + `fsyncSync`; `paramsHash` is never checked (reusing `clientOrderId` with changed params silently replays old result instead of `DUPLICATE_ORDER`); `MARKET BUY` with unspent dust emits `ORDER_CANCELLED` instead of `FILLED`; `book.add()` return value is ignored; `avgPrice` is unpopulated.
- **Best Possible Solution:** Compute and verify `paramsHash` on `PLACE_ORDER` idempotency; mark practically filled `MARKET BUY` orders (remaining budget < 1 lot * best ask or >0 executed with dust) appropriately or document semantics cleanly; compact JSON snapshot (no `null, 2` indentation) and bound idempotency retention; assert `book.add()` returns `true`.
- **Verification:** Add unit tests for `DUPLICATE_ORDER` on mismatched params with same `clientOrderId`, `avgPrice` calculation, and compact snapshot round-trip.

---

### `LP-5` — Silent `catch` Blocks, Unchecked `pipeline.exec()` & Stream Trimming
- **Status:** `pending`
- **Where:** `apps/engine/src/runner/runner.ts:228-232`, `apps/engine/src/persistence/journal.ts:118-120`, `apps/api-gateway/src/engine/engine-client.ts:92-94, 191-200`, `apps/api-gateway/src/routes/trading.ts:583, 605`, `apps/market-data/src/service.ts`
- **Problem:** Multiple `catch` blocks swallow errors silently (including `runLoop`, `runReplyConsumer`, `fsyncSync`, and `GET /ticker` `JSON.parse`), `pipeline.exec()` results are unchecked, and `engine.commands`/`engine.replies` Redis streams are never trimmed.
- **Best Possible Solution:** Replace silent catches with structured `@cex/logger` logging (re-throwing on fatal disk `fsyncSync` failures), assert `pipeline.exec()` returns no per-command errors, and periodically `XTRIM` `engine.commands` and `engine.replies` (`MAXLEN ~`).
- **Verification:** Verify Redis error handling and stream lengths stay bounded under test load.

---

### `LP-6` — Frontend SEO, Favicon, `next/font/google`, Security Headers & WS `PONG` Timeout
- **Status:** `pending`
- **Where:** `apps/web/src/app/layout.tsx`, `apps/web/next.config.mjs`, `apps/web/src/lib/ws.ts:402-409`
- **Problem:** Missing `favicon.ico` / app icons, OpenGraph/Twitter/canonical SEO tags, `next/font/google`, HTTP security headers (`CSP`, `X-Frame-Options`, `poweredByHeader: false`) in `next.config.mjs`, and WS heartbeat doesn't force reconnect on missed `PONG`s.
- **Best Possible Solution:** Add favicon/SVG icon in `src/app/`, complete `metadata` (`openGraph`, `twitter`, `metadataBase`), migrate to `next/font/google`, add security headers + `poweredByHeader: false` in `next.config.mjs`, and add a `PONG` timeout watchdog in `ws.ts`.
- **Verification:** Verify headers via `curl -I`, check `<head>` tags and font loading, and unit-test missed-PONG reconnect in `ws.ts`.

---

### `LP-7` — Disable `/api/v1/admin/test` in Production & Fix `429` Error Message
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/index.ts:81-83, 106`
- **Problem:** `GET /api/v1/admin/test` remains active in `production`, and all `429` rate-limit errors hardcode `"Too many authentication attempts."` even on `POST /api/v1/order`.
- **Best Possible Solution:** Gate `/api/v1/admin/test` behind `config.NODE_ENV !== 'production'` and return a generic `"Rate limit exceeded. Please slow down."` message on 429s (or route-specific message).
- **Verification:** Verify `/api/v1/admin/test` returns `404` when `NODE_ENV=production` and `POST /order` 429 message is accurate.

---

### `LP-8` — Centralize Inline Scaled Math (`@cex/money`), `INT64_MAX` & `tickSize > 0` Bounds
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/schemas/trading.ts:4-149`, `apps/api-gateway/src/routes/trading.ts:74-93`, `apps/engine/src/engine/validation.ts`, `apps/web/src/lib/orderValidation.ts:126`, `packages/money/src/index.ts:61-64`, `packages/db/prisma/seed.ts`
- **Problem:** `createMarketSchema` / `updateMarketSchema` allow `"0"` for `tickSize`/`lotSize` (division by zero); numeric strings lack `<= 9223372036854775807n` bounds (Postgres `BIGINT` overflow); `placeOrderSchema` allows invalid combos (`MARKET` + `price`); `MARKET SELL` skips `minNotional`; `orderValidation.ts` uses floor instead of `ceil` for `LIMIT BUY`; `seed.ts` and `MarketConfigCache.DEFAULT_MARKETS` drift (`ETH_USDT` missing from `seed.ts`).
- **Best Possible Solution:** Enforce `> 0n` and `<= INT64_MAX` (`9223372036854775807n`) + `.strict()` + symbol regex/max-lengths in `schemas/trading.ts`; unify `quoteAmount`/`lockForBuyLimit` usage across gateway, market-data, and web; align `seed.ts` and `DEFAULT_MARKETS`; add `remainingQuantity`, `volume`, `quoteVolume` to `SCALED_WIRE_KEYS`.
- **Verification:** Unit tests for zero `tickSize`, `INT64_MAX + 1` rejection, and `LIMIT BUY` rounding consistency.

---

### `LP-9` — Mobile Terminal Tabs, Toast Width, Persistent Settings & Live Footer Status
- **Status:** `pending`
- **Where:** `apps/web/src/app/trade/[symbol]/page.tsx`, `apps/web/src/components/ui/Toast.tsx:73`, `apps/web/src/app/settings/page.tsx:78-79`, `apps/web/src/components/Footer.tsx:37`, `apps/web/src/app/profile/page.tsx:41`
- **Problem:** Mobile `<1024px` terminal stacks all panels vertically with no tab switcher and `min-w-[320px]` overflow risk; `Toast` can clip on `<400px` screens; settings toggles (`soundEnabled`, `confirmOrders`) aren't persisted; `Footer` hardcodes `"All systems normal"` / `"< 5μs match"`; `Profile` falls back to `'Nov 16, 2026'`.
- **Best Possible Solution:** Add mobile Chart/Book/Order/Orders tabs on `/trade/[symbol]`, constrain `Toast` with `left-4 right-4 sm:left-auto`, persist settings in `localStorage` via a store, wire footer status to `/health`, and show `'N/A'` if `createdAt` is absent.
- **Verification:** Test responsive layouts at `360px` and `768px` viewports and verify settings persist across reloads.

---

### `LP-10` — `SortedPriceLevels` `O(log L)` Upgrade & `BookMirror` Optimization
- **Status:** `pending`
- **Where:** `apps/engine/src/book/sorted-price-levels.ts:44, 55`, `apps/market-data/src/book-mirror.ts:44-84`
- **Problem:** `SortedPriceLevels` uses `Array.prototype.splice` (`O(L)`), and `BookMirror` linearly scans all levels on `getBestBid`/`getBestAsk` and re-sorts on every batch.
- **Best Possible Solution:** Track cached `bestBid`/`bestAsk` in `BookMirror` and evaluate a B-tree / skip-list for `SortedPriceLevels` if book depth grows beyond a few hundred levels, benchmarking against the 100k orders/sec engine target.
- **Verification:** Run `apps/engine` performance benchmark and verify `>= 100,000` orders/sec.

---

### `LP-11` — Test Coverage Gaps (Auth Routes, UI Components, Playwright E2E, k6 Load & Chaos)
- **Status:** `pending`
- **Where:** `apps/api-gateway/src/routes/auth.test.ts` (missing), `apps/web/` (0 component/E2E tests), `vitest.config.ts` (coverage thresholds), Phase 18 scripts (`k6`, `reconcile.ts`, `docs/chaos.md`)
- **Problem:** Zero route tests for `/auth/*`, zero React component/page tests, zero E2E tests (Playwright), no coverage thresholds configured, and Phase 18 load/chaos/reconciliation deliverables are missing.
- **Best Possible Solution:** Add `auth.test.ts` covering signup/signin/refresh/CSRF/me/signout, add `@testing-library/react` component tests for `OrderPanel`/`AuthGuard`, set up Playwright E2E for the core trade journey, configure `@vitest/coverage-v8` thresholds, and add `scripts/reconcile.ts` + `k6` load test scripts.
- **Verification:** Full `vitest run --coverage` + Playwright E2E + k6 load test pass with zero failures.
