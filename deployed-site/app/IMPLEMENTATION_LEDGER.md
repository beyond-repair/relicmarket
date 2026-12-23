# RelicMarket implementation ledger

Statuses: **Implemented** (real server and UI behavior), **Verified** (exercised by Vitest, Playwright, or a local HTTP check), **Simulated** (a labeled stand-in, not a provider), **Blocked** (needs the owner or a provider), **Not implemented**.

Payment lines also use: Tested, Deployed, Configured externally, Awaiting provider approval.

Seed and demo rows are not verification. This run did not load a demo catalog of listings. Categories in the database are the reference catalog from `src/server/catalog.ts`, applied by `pnpm db:migrate`.

## Milestone summary

| Milestone | Status |
| --- | --- |
| M1 Project, database, auth, roles, homepage | Implemented, Verified |
| M2 Categories, listings, uploads, search, product pages | Implemented, Verified |
| M3 Dashboards, favorites, offers, messaging | Implemented, Verified on the server flows and the message UI |
| M4 Cart, checkout, commission, payouts | Implemented, Verified for local settlement. Stripe Connect not configured |
| M5 Auctions, proxy bidding, anti-sniping, notifications | Implemented, Verified in Vitest. Email delivery not configured |
| M6 Owner/admin, analytics, disputes, refunds, moderation | Implemented, Verified for fees, refunds, and authorization |
| M7 Security, tests, production deploy | Tests Verified locally. Production deploy Blocked on the owner |

Latest local test run: Vitest 4 files, 19 tests passed. Playwright 2 tests passed (seller lists with a real PNG upload and a buyer messages; mobile nav opens). `pnpm build` completed. `GET /api/health` returned database up, payments `local`, `liveCharges: false`.

## Business model

| Feature | Status |
| --- | --- |
| Buyer and seller registration | Implemented, Verified (Playwright and Vitest) |
| No monthly fee, no listing fee | Implemented. Nothing in checkout charges a subscription |
| Commission percent stored in `marketplace_settings` | Implemented, Verified. Owner can edit it. Admin cannot |
| Buyer and seller fees, fixed and percent | Implemented, Verified in `tests/money.test.ts` |
| Processor fees separate from commission | Implemented, Verified. A $100 sale at 7% records $7 commission before any processor fee |
| Paid promoted listings | Not implemented |
| Staff featuring and homepage banners | Implemented. Empty until a staff member creates a promotion |

## Catalog and listings

| Feature | Status |
| --- | --- |
| Hierarchical categories from the owner list | Implemented, Verified. Homepage renders all seven top-level shelves |
| Admin create/rename/reparent | Implemented (`saveCategory`). Not covered by Playwright |
| Category attributes for trading cards and license plates | Implemented. Required plate fields are enforced on publish |
| Listing create with photos | Implemented, Verified. Public photos use `BLOB_PUBLIC_BASE_URL` + the object key (or the URL returned by Blob). Private documents stay on `GET /api/media/<key>`, which reads local disk in development and fetches private Blob objects when `BLOB_READ_WRITE_TOKEN` is set |
| Conditions, authenticity labels | Implemented, Verified. Sellers cannot set platform-verified. The product page says seller-described items are not verified |
| Pause, relist | Implemented. Pause is on the seller dashboard. Relist copies a listing into a new draft |
| Video and authenticity document upload | Implemented in the upload endpoint (type and size checks). The sell form in the UI submits photos |
| Demo listings | Not loaded. `is_demo` exists so a future seed can be labeled |

## Search

| Feature | Status |
| --- | --- |
| Postgres full text, filters, sorts | Implemented, Verified for text match in the sale-flow test. Search page is server-rendered |
| Dynamic category filters | Attribute definitions load for the selected category. The search form exposes the shared filters (condition, price, year, brand, grade, location, type, sort) |
| Path to a dedicated engine | Documented in the README. No second engine is connected |
| Load test at hundreds of thousands of rows | Not implemented |

## Buyer, seller, trust

| Feature | Status |
| --- | --- |
| Favorites and follow seller | Implemented. Favorite toggle is on the product page |
| Offers, counter, accept | Implemented, Verified in Vitest, including fee snapshot on the accepted price |
| Messaging | Implemented, Verified in Playwright |
| Personal collection | Implemented. Estimates are stored as `user_entered` and labeled as not an appraisal |
| Reviews | Implemented on the server (`addReview`). The order page does not yet have a review form |
| Reports | Implemented. Staff can dismiss or mark actioned |
| Disputes | Implemented. Opening a dispute holds the payout. Staff can release the seller |
| Verified seller badge | Implemented. Only staff can set it. It is not automatic |
| Policies | Implemented. Pages read `marketplace_settings.policies` |

## Auctions

| Feature | Status |
| --- | --- |
| Server-authoritative bids, row locks | Implemented, Verified |
| Proxy / maximum bids | Implemented, Verified. Other bidders do not receive the maximum |
| Reserve and minimum increment | Implemented, Verified |
| Anti-sniping extension | Implemented, Verified |
| Close job, single winner, one order | Implemented, Verified. Running the close twice does not create a second order. A read or a late bid settles an expired auction under the same row lock, so the result does not wait on the cron |
| Two bidders cannot both win | Implemented, Verified by concurrent `placeBid` calls |
| Seller bidding | Rejected. Verified |
| On-screen countdown | Display only. The bid endpoint checks `ends_at` on the server |
| Buy-it-now on an auction | Not implemented |
| Public durations | 1, 3, 5, 7, or 10 days through the server function. Tests use shorter durations through the domain function |

## Payments

| Feature | Status | Tested | Deployed | Configured externally | Awaiting provider approval |
| --- | --- | --- | --- | --- | --- |
| Fee math in integer cents | Implemented | Yes | n/a | n/a | n/a |
| Order totals frozen at creation | Implemented | Yes | n/a | n/a | n/a |
| Local settlement | Simulated provider, real ledger | Yes | No | Dev/test only | n/a |
| Stripe test-mode webhook signature check | Implemented | Yes, with Stripe's test header helper | No | No API keys in this environment | n/a |
| Stripe destination charge parameter builder | Implemented | Yes, pure function | No | No | Connect platform |
| Stripe Checkout call against Stripe | Not configured | No | No | No | Owner must create a test-mode platform |
| Live charges | Blocked in `assertPaymentsAvailable` and `verifyStripeWebhook` even if the three gate variables are set | Refusal tested | No | No | Stripe Connect platform approval |
| Raw card storage | Not implemented, on purpose | n/a | n/a | n/a | n/a |
| Idempotent payment events | Implemented | Yes | No | n/a | n/a |
| Amount mismatch rejected | Implemented | Yes. The order stays unpaid | n/a | n/a | n/a |
| Full refunds before payout is sent | Implemented | Yes, local provider | No | n/a | n/a |
| Partial refunds | Not implemented | n/a | n/a | n/a | n/a |
| Chargeback event holds payout | Implemented in `applyProviderEvent` | Not driven through a live Stripe dispute | No | No | n/a |
| Payout request | Implemented | Yes. Status becomes `requested`, `paid_at` stays null, transfer is `awaiting_provider` | No | Stripe Connect account required before a transfer | Connect platform |
| Seller Stripe onboarding UI | Not implemented as a hosted Connect flow | No | No | No | Connect platform |

Local settlement writes the same commission, payment, and payout rows as a provider event. The UI says the server confirms payment. It is not a card network charge and it is disabled when `NODE_ENV=production` unless someone sets `LOCAL_PAYMENT_PROVIDER`, which production should not set.

## Admin and security

| Feature | Status |
| --- | --- |
| Owner role separate from admin | Implemented, Verified. Admin cannot change fees or suspend the owner |
| Buyers cannot open owner actions | Implemented, Verified |
| Audit log for fee changes and moderation | Implemented, Verified for fee edits |
| Analytics from SQL | Implemented. GMV is paid item subtotal excluding canceled and refunded orders |
| Rate limits on register, login, upload | Implemented |
| Upload magic-byte and size checks | Implemented, Verified for PNG versus SVG |
| CSRF middleware on server functions | Implemented (`src/start.ts`) |
| Security headers | In `vercel.json` for the deployed app |
| Sessions | httpOnly, 30 days, hash stored, cleared on ban |
| OpenTelemetry | Implemented, off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The disabled path is tested |
| Background jobs | `POST /api/jobs/run`. Header must be `Authorization: Bearer <CRON_SECRET>` (the word Bearer, one space, then the secret). Missing or wrong secret returns 401. Vercel Hobby cron in `vercel.json` is `0 6 * * *` (06:00 UTC daily). An external scheduler can call the same path more often |
| Production deploy to Vercel team beyond-repair | Blocked on the owner. See below |
| Production Postgres | Blocked on the owner |
| Production object storage | Blocked on the owner |
| Real email | Not configured. Messages are queued in `email_outbox` with provider `outbox` |

## What the owner has to do

1. **Database.** Create a Postgres database (Neon or Supabase via the Vercel Marketplace). Vercel Postgres is no longer offered. Put the connection string in `DATABASE_URL`. Run `pnpm db:migrate` and `pnpm setup:owner`.
2. **Vercel.** The published repo is `atomicdreamlabs/relicmarket` on Origin. Do not mirror it to GitHub. From a checkout, log the Vercel CLI into team `beyond-repair`, run `vercel link`, set the environment variables, and `vercel deploy`. Hobby rejects crons more frequent than once a day, so the in-repo cron is daily. Set `CRON_SECRET`. Auction settlement also runs on read and on bid. A Cloudflare Worker (or anything else) may `POST /api/jobs/run` with `Authorization: Bearer <CRON_SECRET>`.
3. **Images.** Create a Vercel Blob store or an S3 bucket. Until one of those is set, production has nowhere durable to put photos. Local disk is only for this machine.
4. **Stripe Connect.** Apply for a Connect platform in Stripe test mode. After approval, set `STRIPE_SECRET_KEY` to an `sk_test_...` key and `STRIPE_WEBHOOK_SECRET`. Point the test webhook at `/api/webhooks/stripe`. Do not set `sk_live_`, `REAL_MONEY_ENABLED`, `PAYMENTS_SECURITY_GATE`, or `STRIPE_CONNECT_PLATFORM_APPROVED`. This release refuses live charges even if those variables are present. Live payments stay **Blocked / Awaiting provider approval**.
5. **Email.** Choose a provider later. Nothing in the repo sends mail.
6. **Backups.** Turn on the host’s point-in-time recovery and a scheduled `pg_dump` stored off the app. Object storage needs its own retention. Restore steps are in the README.

## Explicitly not implemented

AI item identification, AI descriptions, image recognition, sold comps, collection valuation, wish lists, saved searches, price-drop alerts, seller storefront themes, premium subscriptions, live auctions, bulk import, grading-service integrations, community forums, and a public API.
