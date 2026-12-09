# Kairos Admin Panel & Asset / Market / Funding Guide

## 1. Overview
The Kairos Admin Dashboard (`/admin`) provides authorized administrators (`Role.ADMIN`) with end-to-end management for:
- **Asset Management** (`/api/v1/admin/assets`)
- **Market Management** (`/api/v1/admin/markets`)
- **User Asset Funding (`ADMIN_CREDIT`)** (`/api/v1/admin/funding`, `/api/v1/admin/users`)
- **Withdrawals, Fee Reports & Audit Trail**

All assets and balances in Kairos are simulated paper-trading assets.

---

## 2. Admin Authorization & Security
- Every `/api/v1/admin/*` route is protected by `requireRole(Role.ADMIN)`.
- Unauthenticated requests receive `401`; authenticated `USER` accounts receive `403`.
- The frontend `AuthGuard requireAdmin` redirects non-admins away from `/admin`.
- The acting administrator ID (`adminId` / `actorId`) is always derived from `request.user.sub` (JWT) and never trusted from request payloads.

---

## 3. Asset Lifecycle
- **Statuses:** `ACTIVE`, `SUSPENDED`, `RETIRED` (with `isActive` kept in sync for backward compatibility).
- **Rules:**
  - `symbol` is unique uppercase alphanumeric.
  - `decimals` (`0`–`18`, default `8`) is locked once an asset is referenced in `Balance`, `Market`, `Deposit`, `Withdrawal`, or `AdminCredit` (`422 ASSET_PRECISION_LOCKED`).
  - `SUSPENDED` assets block new funding/market activation while preserving existing balances.
  - `RETIRED` permanently disables new usage without deleting historical records.
  - Unknown assets are never auto-created by deposits or trading.

---

## 4. Market Lifecycle & Configuration Synchronization
- **Statuses:** `DRAFT`, `ACTIVE`, `HALTED`, `RETIRED` (plus legacy `DELISTED`).
- **Validation:**
  - Both `baseAsset` and `quoteAsset` must exist (and be `ACTIVE` when activating).
  - `baseAsset !== quoteAsset`; duplicate symbols or pairs are rejected.
  - `tickSize`, `lotSize`, `minQty`, `maxQty`, `minNotional` use scaled `BigInt` integer strings.
- **Synchronization & Versioning:**
  - Every configuration/status update increments `Market.version` and sends a `MARKET_CONFIG` / `HALT_MARKET` / `RESUME_MARKET` command to the matching engine **before** marking a market `ACTIVE` in Postgres/`MarketConfigCache` (Redis `marketcfg:{symbol}`).
  - If the engine is unreachable or rejects synchronization, API Gateway returns `503 ENGINE_SYNC_FAILED`, records an `AuditLog` failure, and does not falsely mark the market `ACTIVE`.
  - The engine ignores stale `MARKET_CONFIG` commands with `version < existing.version`.
- **Halt Behavior with Open Orders:**
  - `HALTED` and `DRAFT` markets reject new `PLACE_ORDER` commands with `422 MARKET_NOT_ACTIVE`.
  - Existing open orders remain on the book during `HALTED` and can still be cancelled via `DELETE /api/v1/order/:orderId`.

---

## 5. User Asset Funding (`ADMIN_CREDIT`) & Ledger Accounting
1. Admin selects target user, `ACTIVE` asset, human-readable amount (converted via pure `BigInt` string math `@cex/money`), and mandatory reason.
2. UI displays current balance and **expected resulting available balance** and requires explicit modal confirmation.
3. API Gateway validates user, active asset, amount > 0, and `asset.decimals` precision, then atomically claims `AdminCredit.idempotencyKey`.
4. API Gateway sends `Command { type: 'ADMIN_CREDIT', commandId: credit.id, ... }` to `apps/engine`.
5. `Engine.process` credits `BalanceManager`, enforces conservation invariants, and emits `BALANCE_UPDATED` (`reason: 'ADMIN_CREDIT'`, `delta: +amount`, `refId: credit.id`).
6. `apps/db-worker` (`EventProjector`) projects `Balance` and inserts an immutable `LedgerEntry` with `reason = 'ADMIN_CREDIT'` and `delta = +amount`.
7. `AuditLog` records `ADMIN_CREDIT` (or `ADMIN_CREDIT_FAILED` on failure) with `actorId`, `targetId`, `refId`, `before`, and `after`.
8. Replaying or concurrently retrying the same `idempotencyKey` never credits the user twice.

---

## 6. Local Setup & Manual Testing Procedure
1. **Start infrastructure & apply migrations:**
   ```powershell
   cd cex-monorepo
   docker compose up -d
   npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma
   ```
2. **Bootstrap Admin & Demo Trader User (local dev only):**
   Set `SEED_USER_PASSWORD` in your shell (alongside `SEED_ADMIN_PASSWORD` from `.env`) and run:
   ```powershell
   $env:SEED_USER_PASSWORD="choose-a-local-dev-password"
   npx tsx packages/db/prisma/seed.ts
   ```
   *(Admin email: `admin@cex.local`, Demo trader email: `trader@cex.local` — or sign up any user via `/signup`.)*
3. **Start all services:**
   ```powershell
   npm run dev:all
   ```
4. **Access Admin Dashboard:**
   - Open `http://localhost:3000/signin` and sign in as `admin@cex.local`.
   - Click **Admin** in the top navigation bar (or visit `http://localhost:3000/admin`).
5. **Test User Asset Funding:**
   - Open the **User Asset Funding** tab.
   - Search and select `trader@cex.local`.
   - Select asset `USDT`, enter amount `10000`, enter a reason (e.g. `Manual QA credit`), review the expected resulting balance, and click **Review & Confirm Credit** → **Confirm Credit**.
   - Verify the success banner shows the `Ref ID` and updated available balance, and that the operation appears in **Administrative Funding History** and **Withdrawals & Audit → Administrative Audit Trail**.
   - Verify in PostgreSQL (`LedgerEntry` where `reason = 'ADMIN_CREDIT'` and `Balance`), and sign in as `trader@cex.local` at `http://localhost:3000/wallet` to confirm the wallet displays the `10,000.0000 USDT` balance.
