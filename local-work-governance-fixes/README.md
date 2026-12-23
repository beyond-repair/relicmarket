# RelicMarket

A marketplace for memorabilia, collectibles, antiques, and vintage goods. Sellers list pieces, buyers search, message, offer, bid, and pay, and the platform records a commission that the owner can change. William Ware, Atomic Dream Labs, operates the house account.

Progress, including what is only local or blocked on an external account, is in [IMPLEMENTATION_LEDGER.md](IMPLEMENTATION_LEDGER.md).

## Stack

- React 19, TypeScript, TanStack Start, Nitro, Tailwind CSS 4
- PostgreSQL, Kysely, SQL migrations in `migrations/`
- Zod validation, scrypt password hashing, httpOnly session cookies
- Stripe test-mode adapter. Live charges are refused in this release
- Local disk uploads, with Vercel Blob or S3 when those environment variables are set
- Vitest and Playwright
- OpenTelemetry export only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set

Vercel runs the production build on Fluid Compute (Node). This workspace used Node 22. Set `DATABASE_URL` to Neon, Supabase, or another Postgres host. Vercel no longer offers Vercel Postgres.

## Local setup

PostgreSQL 16 is required. Copy `.env.example` to `.env` and set `DATABASE_URL`. Do not commit `.env`.

```bash
pnpm install
pnpm db:migrate
pnpm setup:owner
pnpm dev
```

`pnpm setup:owner` reads `OWNER_EMAIL` and `OWNER_PASSWORD` from the environment and grants the owner and admin roles. It does not create a default password in the repository.

`pnpm test` needs `DATABASE_URL` pointed at a separate database. `pnpm test:e2e` runs against the dev server.

## Money

All amounts are integer cents, calculated on the server from `marketplace_settings`. Commission is a percentage of the item subtotal. Shipping is not commissioned. Processor fees are recorded separately and are not included in the commission. A browser success screen never marks an order paid. Payment status changes only inside the provider event handler, which is idempotent.

Local settlement is available when `LOCAL_PAYMENT_PROVIDER=enabled` and `NODE_ENV` is not `production`. It is not a card charge. Stripe live keys are rejected. See the ledger before anyone sets a live key.

## Auctions

Bids run in a database transaction that locks the auction row. Proxy bids store a private maximum. The public price is the second price plus the minimum increment, raised to the reserve once a maximum meets it. A bid in the extension window pushes the server close time. The on-screen clock is only a display.

An expired auction is settled on the server when that listing is read or when someone tries to bid, inside the same row lock as a normal close. The outcome does not wait for a cron. `POST /api/jobs/run` still closes anything left over (expired orders, payouts, and auctions). It accepts only:

```
Authorization: Bearer <CRON_SECRET>
```

The header value is the word `Bearer`, one space, then the secret. Vercel Hobby allows one cron a day, so `vercel.json` schedules that sweep at 06:00 UTC (`0 6 * * *`). A separate scheduler, such as a Cloudflare Worker cron every minute, can call the same endpoint with that header.

## Search and backups

Listings use a Postgres `tsvector` and GIN indexes, plus btree indexes for status, category, price, and auction end time. Category attributes are JSONB with a GIN index. That is the path to a dedicated search engine later. It is not wired to one.

Backups: take `pg_dump` of the production database on a schedule the host provides (Neon and Supabase both have point-in-time recovery on paid plans). Keep the dump off the app server. Restore by creating a new database, loading the dump, and pointing `DATABASE_URL` at it. Migration history in `schema_migrations` must be restored with the data. Do not edit old migration files. Uploads on local disk are not durable. Production should use Vercel Blob or S3, and that bucket needs its own retention policy.

## Deploy

The app builds with `pnpm build` (Nitro, `framework: tanstack-start`). Connecting this Origin repository to the Vercel team `beyond-repair` is an owner step. Vercel's Git import does not take Origin remotes, and this project must not be mirrored to GitHub. From a checkout, with the Vercel CLI logged into that team:

1. Create a Postgres database (Neon or Supabase through the Vercel Marketplace) and set `DATABASE_URL`.
2. Create a Blob store or S3 bucket and set `BLOB_READ_WRITE_TOKEN` or `S3_BUCKET` and `S3_REGION`. For Blob, also set `BLOB_PUBLIC_BASE_URL` to the store's public origin (no trailing slash) so listing photos load from that URL. Private documents stay on `GET /api/media/<key>` and require a signed-in owner or staff member.
3. Set `SESSION_SECRET`, `CRON_SECRET`, and `APP_URL`. Leave `REAL_MONEY_ENABLED` unset.
4. Add Stripe test keys only after the Connect platform application exists. Do not add live keys for this release.
5. Run `pnpm db:migrate` against the production database and `pnpm setup:owner` once.
6. `vercel link` and `vercel deploy`. Hobby plan crons can run once a day, so `vercel.json` calls `POST /api/jobs/run` at 06:00 UTC. Auction close does not depend on that schedule. An external scheduler can call the same path every minute with `Authorization: Bearer <CRON_SECRET>`.

## Not in this release

AI identification, price history, wish lists, saved searches, live video auctions, bulk import, grading-service APIs, and a public API are not built. User-entered collection values are not appraisals. Paid promoted listings are not sold. Admin featuring is.
