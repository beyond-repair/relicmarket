# RelicMarket

Private product repository for the RelicMarket department of Atomic Dream Labs.

## What it is
A marketplace for memorabilia, collectibles, antiques and vintage goods. Sellers list pieces; buyers search, message, offer, bid and pay; the platform records a commission the owner can change. Stack: React 19, TypeScript, TanStack Start, PostgreSQL.

- Live site: https://relicmarket.vercel.app
- Model: platform commission on sales. Live payments are not configured.

## Status (Dec 23, 2026, 12:05 AM ET, from the status board)
- Site and database work. 0 active listings, 0 orders, live payments unconfigured.
- Stripe test-mode payments and payouts are built locally on branch payments-test-mode (in local-work-history.bundle). 49 tests pass with Stripe mocked; no real test-mode run yet; nothing deployed.
- Fixes for the review are being prepared locally.
- Blocked on a Stripe test-mode key for an end-to-end test, a Scrutinizer pass, and William's approval for keys, database migration and deploy.
- Verified revenue: $0.

## Known review result (Scrutinizer)
- Dec 23, 12:05 AM ET: live site FAIL. Buying not open while the home page invites bids; open sign-up; no privacy policy, terms or contact; no network footer, robots.txt or sitemap.

## Where the source lives
| Folder | Local source | Contents |
|---|---|---|
| deployed-site/ | /workspace/streams/relicmarket | Copy of the deployed app (Origin main 14ead77) and DEPLOY_NOTES.md |
| local-work-governance-fixes/ | /workspace/relic-pay/app (local git repository), branch governance-fixes plus its uncommitted changes | Latest local working tree, including the Stripe test-mode payments and the governance-review fixes |
| local-work-history.bundle | /workspace/relic-pay/app git history | Git bundle of all local branches (master, payments-test-mode, governance-fixes plus a snapshot commit of the uncommitted fixes). Restore with: git clone local-work-history.bundle relicmarket-work |

Left out on purpose: .env.production.local (database connection strings), cron-secret.txt, owner-login.txt, node_modules, build output (.output), scratch scripts, and the local Postgres folder.

## Rules
- Private repository. Keep it private: it holds product files and internal notes.
- Contact email for everything: atomic.dream.labs@gmail.com.
- Nothing goes live or is sent until Scrutinizer passes it. Reviews: beyond-repair/adl-operations, governance/REVIEWS.md.
- Verified revenue across all products: $0.

## Operating state checked Dec 23, 2026, about 2:03 AM ET (read-only)
- This repository is public on GitHub. The line under the title saying "Private product repository" and the rule "Private repository. Keep it private" are out of date.
- Live site https://relicmarket.vercel.app returns HTTP 200. The governance fixes passed at 12:30 AM ET and the live recheck passed at 1:12 AM ET, so the 12:05 AM ET live FAIL listed above is out of date.
- The live home page says "Buying and selling are not open yet. Checkout is not switched on". /privacy, /terms, /policies, /robots.txt and /sitemap.xml return 200. /api/health returns ok, database up, payments "unconfigured", liveCharges false.
- How it makes money: a platform commission on sales between sellers and buyers. It cannot earn today: there are no listings and payments are off.
