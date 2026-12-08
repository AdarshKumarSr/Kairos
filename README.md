<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/kairos-logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/kairos-logo-light.svg">
    <img alt="Kairos" src=".github/assets/kairos-logo-light.svg" width="220">
  </picture>
</p>

<p align="center">
  <strong>Deterministic paper-trading centralized cryptocurrency exchange</strong><br />
  In-memory matching engine, zero-float <code>BigInt</code> arithmetic, event-driven microservices, and a Next.js trading terminal.
</p>

---

## Overview

Modern centralized exchanges must guarantee deterministic order matching, strict balance conservation, and low-latency market data distribution without sacrificing auditability. Kairos models this architecture end to end in a self-contained local environment:

- **Paper-trading scope:** All assets, balances, deposits, and withdrawals are simulated on an internal ledger. Kairos does not connect to blockchains, external custody providers, or real-money payment rails.
- **Deterministic core:** Order validation, balance locking, price-time matching, and fee settlement execute synchronously inside a single-threaded engine process using `10^8`-scaled `BigInt` integers (`@cex/money`), eliminating floating-point rounding errors.
- **Event-driven persistence and streaming:** State transitions are published to Redis Streams and asynchronously projected to PostgreSQL/TimescaleDB for durable history and to Redis Pub/Sub for real-time WebSocket delivery.

---

## Key Features

### Matching Engine & Order Management
- **Order types & execution flags:** Supports `LIMIT` and `MARKET` orders on both `BUY` and `SELL` sides, including `postOnly` (maker-only), `ioc` (Immediate-or-Cancel), `quoteQuantity` budgets for market buys, and `clientOrderId` idempotency.
- **Price-time priority book:** In-memory order book organized by sorted price levels and doubly-linked FIFO order queues.
- **Pre-trade & matching controls:** Validates market status (`ACTIVE`, `HALTED`, `DELISTED`), tick size, lot size, minimum notional value, available balances, and self-trade prevention (`SELF_TRADE`).
- **Crash recovery:** Appends commands to a CRC32-checksummed write-ahead log (WAL) and writes periodic state snapshots (`ENGINE_DATA_DIR`) for deterministic replay on restart.

### Balance & Ledger Accounting
- **Atomic balance locking:** Tracks `available` and `locked` balances per user and asset in memory, locking funds on order placement, settling trades with basis-point maker/taker fees (rounded up via ceiling division), and refunding price improvement on limit buys.
- **Simulated wallet & ledger projection:** Records `Balance`, `Deposit`, `Withdrawal`, `Trade`, `Order`, and `LedgerEntry` records in PostgreSQL via the database worker.

### API Gateway & Authentication
- **REST API (`/api/v1`):** Fastify service providing authentication, market discovery, order book depth, k-line queries, order placement/cancellation, order/trade history, simulated wallet operations, and admin controls.
- **Security & validation:** Argon2id password hashing, JWT access tokens, rotating refresh tokens, Zod request validation, Helmet headers, CORS, and route-level rate limiting on sign-in.
- **Interactive API docs:** OpenAPI 3.1 specification exposed in non-production environments.

### Market Data & Real-Time Streaming
- **Market data service:** Maintains an in-memory book mirror, throttled depth deltas, rolling 24-hour ticker statistics, and OHLCV candles.
- **WebSocket server:** Authenticates private user streams via JWT, serves initial order book depth snapshots from Redis, and fans out live depth deltas, trades, tickers, k-lines, and user order/balance updates.
- **Time-series storage:** TimescaleDB hypertable on `Trade` with continuous aggregates (`candle_1m`, `candle_5m`, `candle_15m`, `candle_1h`, `candle_1d`).

### Web Trading Terminal
- **Trading interface (`/trade/[symbol]`):** TradingView `lightweight-charts` candlestick chart, live order book ladder, recent market trades, `BigInt`-validated order entry panel, and live user order/balance tabs.
- **Account & operations views:** Portfolio wallet (`/wallet`) with simulated deposit/withdrawal flows, order history (`/orders`), user profile/settings (`/profile`, `/settings`), and admin console (`/admin`) for market creation, fee/status management, withdrawal approvals, and audit logs.

---

## System Architecture

Kairos separates the latency-sensitive matching path from durable database writes and client fan-out using Redis Streams and Redis Pub/Sub.

```mermaid
flowchart LR
    Web["Web App (Next.js 14)"] -->|HTTP /api/v1| API["API Gateway (Fastify)"]
    Web -->|WebSocket /ws| WS["WebSocket Server (ws)"]

    API -->|Read queries & auth| PG[("PostgreSQL 16 + TimescaleDB")]
    API -->|XADD engine.commands| RedisStreams[("Redis 7 Streams & Pub/Sub")]
    RedisStreams -->|engine.replies| API

    RedisStreams -->|XREADGROUP engine.commands| Engine["Matching Engine (In-Memory + WAL/Snapshots)"]
    Engine -->|XADD engine.replies & engine.events| RedisStreams

    RedisStreams -->|XREADGROUP engine.events| DBW["DB Worker (Event Projector)"]
    DBW -->|Prisma transactions| PG
    DBW -->|Failed events| Dead["engine.events.dead"]

    RedisStreams -->|XREADGROUP engine.events| MD["Market Data Service"]
    MD -->|SET snapshots & PUBLISH md:*, user:*| RedisStreams
    RedisStreams -->|PSUBSCRIBE md:*, user:*| WS
```

### Service Responsibilities & Data Flow

1. **Client Request (`apps/web` -> `apps/api-gateway`):**
   - Users authenticate via `/api/v1/auth/*` and submit trading or wallet actions over HTTPS/HTTP.
   - `api-gateway` validates payloads with Zod, checks market configuration cache, enqueues a `Command` onto the `engine.commands` Redis Stream (enforcing `MAX_QUEUE_LEN` backpressure), and waits for the matching `EngineReply` on `engine.replies`.
2. **Deterministic Execution (`apps/engine`):**
   - Consumes `engine.commands` under consumer group `engine`.
   - Executes order matching and balance updates in memory, persists to the WAL/snapshot directory (`ENGINE_DATA_DIR`), publishes the reply to `engine.replies`, and appends domain `Event` records to `engine.events`.
3. **Asynchronous Projection (`apps/db-worker`):**
   - Consumes `engine.events` under consumer group `dbw` and projects orders, trades, balances, and ledger entries into PostgreSQL inside atomic Prisma transactions.
   - Events that exceed retry attempts are routed to the `engine.events.dead` dead-letter stream. A `dbw:rebuild` CLI is available to replay/rebuild projections.
4. **Market Data & WebSocket Fan-Out (`apps/market-data` -> `apps/ws-server`):**
   - `market-data` consumes `engine.events` under consumer group `md`, updates its book mirror, rolling 24h stats, and candle state, stores snapshots (`depth:<market>`, `ticker:<market>`, `kline:<interval>:<market>`) in Redis, and publishes updates to `md:*` and `user:<userId>` Pub/Sub channels.
   - `ws-server` subscribes to `md:*` and `user:*`, delivers an initial `depthSnapshot` on subscription, and pushes real-time deltas and private user updates to connected clients.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Language & Runtime** | TypeScript 5.6 (`NodeNext` ESM), Node.js 20+ |
| **Monorepo Tooling** | npm workspaces, `tsx`, `concurrently` |
| **API & WebSockets** | Fastify 5, `@fastify/jwt`, `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/cookie`, `ws`, `jsonwebtoken`, `argon2`, `zod` |
| **Messaging & Caching** | Redis 7 (Streams + Pub/Sub) via `ioredis` |
| **Database & Time-Series** | PostgreSQL 16 with TimescaleDB, Prisma 6 |
| **Frontend** | Next.js 14 (App Router), React 18, Tailwind CSS, Zustand, TradingView `lightweight-charts`, `lucide-react` |
| **Logging & Testing** | Winston (`@cex/logger`), Vitest, `fast-check`, ESLint, Prettier |

---

## Repository Structure

The codebase is organized under [`cex-monorepo/`](./cex-monorepo/):

```text
Kairos/
├── README.md
└── cex-monorepo/
    ├── apps/
    │   ├── api-gateway/     # Fastify REST API, auth, OpenAPI docs, Redis command client
    │   ├── db-worker/       # Redis Stream -> PostgreSQL/TimescaleDB event projector & rebuild CLI
    │   ├── engine/          # Single-threaded matching engine, balance manager, WAL & snapshots
    │   ├── market-data/     # Order book mirror, 24h rolling stats, k-lines, throttled feed publisher
    │   ├── web/             # Next.js 14 trading terminal, wallet, order history & admin UI
    │   └── ws-server/       # WebSocket gateway for public market feeds & private user streams
    ├── packages/
    │   ├── config/          # Zod-validated environment configuration loader (@cex/config)
    │   ├── db/              # Prisma schema, migrations, seed script, and client (@cex/db)
    │   ├── logger/          # Structured Winston logging with secret redaction (@cex/logger)
    │   ├── money/           # Zero-float 1e8 BigInt arithmetic and fee helpers (@cex/money)
    │   └── types/           # Shared domain enums, commands, events, and wire types (@cex/types)
    ├── documentation/       # Architecture notes, guidelines, and internal design docs
    ├── docker-compose.yml   # Local TimescaleDB (PostgreSQL 16) and Redis 7 services
    ├── start-dev.ps1        # PowerShell helper to start Docker dependencies and all 6 apps
    └── package.json         # Workspace scripts for building, running, linting, and testing
```

---

## Getting Started

### Prerequisites

- **Node.js** 20 LTS (or newer)
- **npm** 10+
- **Docker & Docker Compose** (for PostgreSQL/TimescaleDB and Redis)

### 1. Install Dependencies

All workspace commands run from inside `cex-monorepo`:

```bash
cd cex-monorepo
npm install
```

### 2. Configure Environment Variables

Copy the example environment file and adjust values as needed for local development:

```bash
cp .env.example .env
```

> **Port note:** [`docker-compose.yml`](./cex-monorepo/docker-compose.yml) exposes PostgreSQL on host port `5433` (`127.0.0.1:5433:5432`), while `.env.example` defaults `DATABASE_URL` to port `5432`. If you use the provided Docker Compose file, update `DATABASE_URL` in `.env` to use port `5433` (e.g., `postgresql://cex_user:cex_dev_pw@localhost:5433/cex_db`).

### 3. Start PostgreSQL (TimescaleDB) and Redis

```bash
docker compose up -d
```

### 4. Build Shared Packages, Run Migrations & Seed

Build the shared workspace packages, apply Prisma migrations (including the TimescaleDB hypertable and continuous aggregates), and seed default assets (`USDT`, `SOL`, `BTC`), markets (`SOL_USDT`, `BTC_USDT`), and the local admin account (`admin@cex.local`):

```bash
npm run build
npm --workspace=@cex/db run db:migrate
npm --workspace=@cex/db run db:seed
```

### 5. Run All Services Locally

Start all six applications (`engine`, `api-gateway`, `ws-server`, `market-data`, `db-worker`, and `web`) concurrently:

```bash
npm run dev:all
```

Or on Windows PowerShell, run Docker Compose + all services together:

```powershell
./start-dev.ps1
```

You can also start individual services in separate terminals:

```bash
npm run dev:engine
npm run dev:api
npm run dev:ws
npm run dev:market
npm run dev:dbw
npm run dev:web
```

Once running, the default local endpoints are:
- **Web Terminal:** `http://localhost:3000`
- **API Gateway:** `http://localhost:4000/api/v1` (Health check: `http://localhost:4000/api/v1/healthz`)
- **WebSocket Server:** `ws://localhost:8080`

---

## Environment Configuration

Environment variables are validated at startup by [`@cex/config`](./cex-monorepo/packages/config/src/index.ts). Never commit real secrets or production credentials.

| Variable | Purpose | Example / Default |
|---|---|---|
| `NODE_ENV` | Runtime mode (`development`, `test`, `production`) | `development` |
| `DATABASE_URL` | PostgreSQL / TimescaleDB connection string | `postgresql://cex_user:cex_dev_pw@localhost:5433/cex_db` |
| `REDIS_URL` | Redis connection string for Streams & Pub/Sub | `redis://:cex_dev_redis@localhost:6379` |
| `JWT_ACCESS_SECRET` | Signing secret for short-lived JWT access tokens | Placeholder string in `.env.example` |
| `JWT_REFRESH_SECRET` | Signing secret for refresh tokens | Placeholder string in `.env.example` |
| `ACCESS_TOKEN_TTL` | Access token lifetime | `15m` |
| `REFRESH_TOKEN_TTL` | Refresh token lifetime | `7d` |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:3000` |
| `API_PORT` | Port for `@cex/api-gateway` | `4000` |
| `WS_PORT` | Port for `@cex/ws-server` | `8080` |
| `MAX_QUEUE_LEN` | Backpressure cap on `engine.commands` stream length | `50000` |
| `ENGINE_DATA_DIR` | Directory for engine WAL journals and snapshots | `./data/engine` |
| `ENGINE_FSYNC_MS` | WAL fsync interval in milliseconds | `50` |
| `SNAPSHOT_EVERY_N` | Command count interval between engine state snapshots | `100000` |
| `SEED_FROM_DB` | Whether to hydrate market configs from Postgres on startup | `true` |
| `ENGINE_ASSERT` | Enables extra runtime invariant checks in the engine | `false` |
| `DEV_DEPOSIT_MAX` | Maximum simulated deposit amount (scaled `1e8`) | `100000000000` |
| `SEED_ADMIN_PASSWORD` | Password used by `db:seed` for `admin@cex.local` | Placeholder string in `.env.example` |
| `NEXT_PUBLIC_API_URL` | Base API URL used by `@cex/web` | `http://localhost:4000/api/v1` |
| `NEXT_PUBLIC_WS_URL` | WebSocket URL used by `@cex/web` | `ws://localhost:8080/ws` |
| `LOG_LEVEL` | Winston log level (`info`, `debug`, `error`, etc.) | `info` |

---

## Development & Testing

Run the following verified scripts from `cex-monorepo/`:

```bash
# Build all packages and apps
npm run build

# Run TypeScript type checks (backend workspaces + Next.js frontend)
npm run typecheck

# Run ESLint across all TypeScript files (zero warnings allowed)
npm run lint

# Run the Vitest test suite
npm test
```

Additional operational CLIs provided by the workspace:

```bash
# Verify engine WAL journal and snapshot integrity
npm run engine:verify

# Trigger an immediate engine snapshot
npm run engine:snapshot-now

# Rebuild PostgreSQL projections from engine events
npm run dbw:rebuild
```

> **Note on integration tests:** Database and Redis integration tests expect the local Docker Compose services (PostgreSQL/TimescaleDB and Redis) to be running.

---

## Future Direction

Kairos is actively evolving from a local paper-trading platform into a more resilient, operationally complete exchange simulation. Intended future capabilities include:

- **Administrative asset & market lifecycle management:** Expanded controls for listing, configuring, and managing simulated assets and trading pairs.
- **Controlled demo-asset provisioning:** Scoped, environment-guarded mechanisms for provisioning paper-trading balances and test liquidity without unrestricted minting.
- **Reliability & data-integrity hardening:** Stronger reconciliation between engine events and PostgreSQL ledger projections, cold-boot market hydration, and automated dead-letter recovery.
- **Deployment & observability:** Production containerization (`Dockerfile`s for each service), reverse-proxy/TLS configuration, Prometheus metrics, Grafana dashboards, and automated load and chaos testing.

---

## Disclaimer

Kairos is an educational and engineering-oriented **paper-trading** project. It does not facilitate real-money trading, fiat onboarding, blockchain settlement, or custody of real digital assets, and it should not be deployed to handle real user funds.
