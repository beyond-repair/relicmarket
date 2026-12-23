# RelicMarket deploy notes (not in repo)

Status (Dec 14, 2026): SEE UPDATE AT BOTTOM: deployed to production on 14ead77 (earlier cron block resolved).

## IDs
- Source: Origin atomicdreamlabs/relicmarket main, commit f1daebe50c18ef3485083d10611951f0531494e3 (files fetched via the Origin connector; plain git clone needs auth the box lacks). Local copy: /workspace/streams/relicmarket/app (deploy-only, unmodified).
- Neon project: crimson-math-19931826 (aws-us-east-1, Postgres 17, free_v3), db neondb. Free plan PITR window: 6 hours.
- Vercel project: prj_98Gc9iB7fmTXOTrS1pc6jH9oFehN (team beyond-repair, team_4aDQrUagdcT5IAYmdRTxQPOd). Blob store: store_W60sEsiqj67wpbcT (relicmarket-images, public).
- Env var names on project: DATABASE_URL, DATABASE_URL_UNPOOLED, SESSION_SECRET, CRON_SECRET, BLOB_READ_WRITE_TOKEN.
- Owner: atomic.dream.labs@gmail.com; password only in /workspace/streams/relicmarket/owner-login.txt (mode 600).
- Connection strings: /workspace/streams/relicmarket/.env.production.local (mode 600).

## Rerun migrations from the box (port 5432 is blocked; Neon over WebSocket 443 works)
```
cd /workspace/streams/relicmarket/app
set -a; . ../.env.production.local; set +a
DATABASE_URL="$DATABASE_URL_UNPOOLED" NODE_OPTIONS="--require /workspace/streams/relicmarket/scratch/neon-preload.cjs" pnpm db:migrate
```
The shim (scratch/neon-preload.cjs) swaps pg.Pool for @neondatabase/serverless Pool; app code is unchanged. The repo's migrator is a custom SQL runner (table schema_migrations), not Kysely's Migrator. setup:owner runs the same way with OWNER_EMAIL / OWNER_PASSWORD / OWNER_NAME set.
Applied: 0001_init (44 public tables, 71 categories seeded by db:migrate, 0 demo listings).

## Backups
Neon free = 6-hour point-in-time restore only. Take regular pg_dump files (run from a place that can reach port 5432, or use Neon console/branch snapshots).

## UPDATE Dec 14, 2026 ~1:40 AM ET: PRODUCTION DEPLOYED
- Source: Origin main 14ead77baebbd9f7624301df2b8192871d51dc68 (scheduled-job fix). Changed vs f1daebe: 8 files, no new migrations (db:migrate = "migrations up to date"). Local app/ now equals 14ead77 (fetched through Origin connector).
- Deployed via Vercel createDeployment with inline files (not git-linked): dpl_6tXaDQRTTVxEMGwRuDrryoYWhvgR (READY), then redeployed as dpl_54jYzH25suNjNv9R7e7axeJ96WP6 (READY) after CRON_SECRET rotation. Aliases: https://relicmarket.vercel.app and https://relicmarket-beyond-repair.vercel.app. vercel.json cron = daily 0 6 * * * only.
- CRON_SECRET: the original value was a Vercel "sensitive" var and unreadable, and not in any local file, so it was ROTATED. New value is only in /workspace/streams/relicmarket/cron-secret.txt (mode 600), the Vercel CRON_SECRET var, and the Cloudflare Worker secret.
- Cloudflare Worker: relicmarket-cron (account ea465f93640a38765f6bb73d41775494, subdomain atomicdreamlabs). Cron "* * * * *" (every minute) POSTs https://relicmarket.vercel.app/api/jobs/run with Authorization: Bearer <CRON_SECRET>. Secret is a secret_text binding named CRON_SECRET, not in code. Worker throws (visible as errored invocation) on any non-2xx.
- Env check: DATABASE_URL, DATABASE_URL_UNPOOLED, SESSION_SECRET, CRON_SECRET, BLOB_READ_WRITE_TOKEN all present on production. No Stripe vars and none of LOCAL_PAYMENT_PROVIDER / REAL_MONEY_ENABLED / PAYMENTS_SECURITY_GATE / STRIPE_CONNECT_PLATFORM_APPROVED set.
- Live verification (scratch/verify-live.mjs, Playwright + system Chrome; run twice):
  - GET / = 200 (title RelicMarket); GET /api/health = 200 {"ok":true,"database":"up","payments":"unconfigured","liveCharges":false}
  - 7 category pages /c/<slug> = 200 each; /search = 200
  - Buyer signup via /register UI = PASS (session cookie rm_session set). Test accounts left in prod DB: verify-buyer-*@example.com (2 of them).
  - Owner login at /login then /admin = PASS ("House ledger" visible with owner commission form)
  - Photo upload: POST /api/uploads = 200 {key, contentType image/png}; object exists in Vercel Blob (public URL returned 200 image/png, 70 bytes) = PASS for upload.
  - POST /api/jobs/run: no header 401, wrong secret 401, correct secret 200 {"ok":true,"closed":0,"expiredOrders":0,"payoutsChecked":0}
- DEFECT FOUND (not fixed; repo change needed): uploaded photos are saved to Vercel Blob, but mediaUrl() in src/components/site.tsx points <img> at /api/media/<key>, and that route (src/routes/api/media/$.ts) only reads local disk via readLocalBytes. On Vercel it returns 404 for every Blob image, so listing photos will not display. Fix: make mediaUrl() return the Blob public URL (https://w60sesiqj67wpbct.public.blob.vercel-storage.com/<key>) or have the media route redirect to it (private/ docs need a signed fetch).
- Payments: stay in "unconfigured" / liveCharges false. Not enabled. Stripe Connect test mode, email provider and payout path are still to do.

## Business status checked Dec 14, 2026 ~1:45 AM ET (curl + Stripe live API)
See final report; summary table below.
| Business | URL | HTTP | Can take money now? | Blocker |
|---|---|---|---|---|
| RelicMarket | https://relicmarket.vercel.app | 200 | NO (by design, liveCharges false) | Stripe Connect test-mode work, email provider, payout path, security tests; defect: Blob photos 404 |
| ShipSmoke | https://adl-shipsmoke.vercel.app | 200 | NO | PAY_ENABLED=false in deployed page and PAY_URL there is a TEST payment link; STRIPE_SECRET_KEY missing on Vercel (William). Live link plink_1Uln4BCzHqSTSNMvGEzj8QEK ($4.99, active) is not wired in |
| OneRealPhoto | https://adl-onerealphoto.vercel.app | 200 | YES (unproven): live $7 Payment Link https://buy.stripe.com/fZucN421a5SjeB6aKU8IU01, active=true on live acct; no real purchase has been made | none known; Stripe bank account still unconfirmed |
| EmailPicks | https://adl-emailpicks.vercel.app | 200 | Affiliate only, no checkout | Moosend link live (curl gets 403 from Moosend bot protection, redirect carries partner key); GetResponse pending; Kit declined |
| StackPicks | https://adl-stackpicks.vercel.app | 200 | NO | no approved affiliate program (NordVPN under review; links are plain, untracked) |
| Apify Actor | https://apify.com/atomicdreamlabs/deploy-smoke-test | 200 | NO | public and free; API pricingInfos = none; monetization not set |
Stripe live acct_1UljyyCzHqSTSNMv balance: $0 available, $0 pending (no revenue yet).


Worker evidence (Cloudflare GraphQL workersInvocationsAdaptive, checked 06:46Z = 1:46 AM ET): relicmarket-cron bucket 06:45Z status=success, requests=2, errors=0. Earlier buckets were empty at the time of the check (analytics lag or first fire late); recheck to confirm a steady 1/minute rate.

## UPDATE Dec 14, 2026 ~1:55 AM ET: photo fix deployed
- Source: Origin main 0359e3ae2b012e14a0c38f20ac9dca58ded8881b (vs 14ead77: 9 files, new src/media-url.ts + tests/media-url.test.ts; NO new migrations, db untouched). app/ updated to 0359e3a.
- Env: added BLOB_PUBLIC_BASE_URL (plain, production+preview) = https://w60sesiqj67wpbct.public.blob.vercel-storage.com. VITE_BLOB_PUBLIC_BASE_URL not set: pages render /api/media/<key>, which now 302-redirects to the Blob URL for public/ keys (private/ stays behind auth).
- Deployed inline: dpl_8SqQMa1bp3JUogoJJDUBrYrsavyz (READY), aliases relicmarket.vercel.app + relicmarket-beyond-repair.vercel.app.
- Photo verification (scratch/verify-photos.mjs): test seller signed up, created listing with 1 photo, listing page <img src> and search-card <img src> both = the Blob public URL, GET = 200 image/png (naturalWidth 1, loaded). /api/media/<public key> = 302 to the Blob URL. New uploads now return the full Blob URL as key. Test listing d79a9d0a-... then set to status 'removed' (no longer in search). Test users verify-seller-* and verify-buyer-* remain.
- verify-live.mjs rerun: categories x7 200, search 200, buyer signup PASS, owner /admin PASS, upload 200 + media fetch 200 image/png, health database up liveCharges false, jobs/run 401 without secret / 200 with. (verify-live.mjs media check updated to accept full-URL keys.)
- Cloudflare relicmarket-cron analytics (06:53Z): 06:45-06:50 bucket 5 requests, 06:50-06:55 bucket 3 requests so far (partial bucket), all status=success, 0 errors. No invocations were recorded before ~06:45Z although the Worker was created 06:35Z: the cron appears to have started firing roughly 8-10 minutes after creation.
