import type { DbOrTrx } from './db/client'
import { searchListings } from './listings'
import { getSettings } from './settings'

export async function homeRails(db: DbOrTrx) {
  const settings = await getSettings(db)
  const [recent, popular, ending, sold, featuredSellers, banners, featuredListings, rare] = await Promise.all([
    searchListings(db, { sort: 'newest', limit: 8 }),
    searchListings(db, { sort: 'popular', limit: 8 }),
    searchListings(db, { sort: 'ending_soon', limit: 8 }),
    searchListings(db, { sort: 'recently_sold', limit: 8 }),
    db.selectFrom('seller_profiles').select(['shop_name', 'shop_slug', 'description', 'verified_badge']).where('is_featured', '=', true).limit(6).execute(),
    db.selectFrom('promotions').selectAll().where('placement', '=', 'homepage_banner').where('active', '=', true).where('ends_at', '>', new Date()).execute(),
    db
      .selectFrom('promotions')
      .innerJoin('listings', 'listings.id', 'promotions.listing_id')
      .select(['listings.id', 'listings.title', 'promotions.title as promo_title'])
      .where('promotions.placement', '=', 'featured')
      .where('promotions.active', '=', true)
      .where('listings.status', '=', 'active')
      .limit(8)
      .execute(),
    db
      .selectFrom('listings')
      .select(['id', 'title', 'asking_price_cents', 'is_demo'])
      .where('status', '=', 'active')
      .where('quantity', '=', 1)
      .where('asking_price_cents', '>=', settings.rareFindMinCents)
      .orderBy('asking_price_cents', 'desc')
      .limit(8)
      .execute(),
  ])
  return {
    siteName: settings.siteName,
    recent,
    popular,
    ending,
    sold,
    featuredSellers,
    banners,
    featuredListings,
    scarce: rare,
    scarceNote: 'Single-quantity listings above the scarce-listing threshold. This is not an authenticity or appraisal claim.',
  }
}
