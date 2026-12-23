import { sql } from 'kysely'
import type { Actor } from './auth'
import { assertSeller, assertStaff } from './auth'
import { attributesForCategory } from './catalog'
import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import type { Authenticity, ListingCondition, ListingType } from './db/types'
import { AppError } from './errors'
import { audit } from './audit'
import { closeDueAuctions, createAuction, settleListingAuctionIfDue } from './auctions'
import { presentPublicMedia } from './storage'
import { ilikePattern, id } from './util'

const REVIEW_TERMS = [/stolen/i, /\bcounterfeit\b/i]

export type ListingInput = {
  title: string
  description: string
  categoryId: string
  brand?: string
  condition: ListingCondition
  productionYear?: number | null
  era?: string
  authenticityStatus: 'seller_described' | 'third_party_authenticated'
  authenticityNotes?: string
  gradingCompany?: string
  grade?: string
  certificationNumber?: string
  quantity: number
  askingPriceCents?: number | null
  minOfferCents?: number | null
  listingType: ListingType
  locationText?: string
  shippingDomesticCents?: number
  shippingInternationalCents?: number | null
  handlingDays?: number
  localPickup?: boolean
  sellerNotes?: string
  attributes?: Record<string, string>
  imageKeys?: string[]
  videoKey?: string | null
  documentKey?: string | null
  publish?: boolean
  isDemo?: boolean
  auction?: {
    startPriceCents: number
    reserveCents?: number | null
    minIncrementCents?: number | null
    durationSeconds: number
  }
}

function needsReview(input: ListingInput): boolean {
  const text = `${input.title}\n${input.description}\n${input.authenticityNotes ?? ''}`
  return REVIEW_TERMS.some((pattern) => pattern.test(text))
}

async function ownedUploads(db: DbOrTrx, actorId: string, keys: string[], kind: 'image' | 'video' | 'document') {
  if (keys.length === 0) return []
  const rows = await db
    .selectFrom('staged_uploads')
    .selectAll()
    .where('user_id', '=', actorId)
    .where('kind', '=', kind)
    .where('storage_key', 'in', keys)
    .execute()
  if (rows.length !== keys.length) throw new AppError('invalid_upload', 'One of the files is missing or belongs to another account.', 403)
  return rows
}

export async function createListing(db: DbOrTrx, actor: Actor, input: ListingInput): Promise<{ id: string; status: string }> {
  assertSeller(actor)
  const category = await db.selectFrom('categories').selectAll().where('id', '=', input.categoryId).where('active', '=', true).executeTakeFirst()
  if (!category || category.parent_id == null) throw new AppError('invalid_category', 'Choose a subcategory.')
  if (input.listingType === 'auction' && input.quantity !== 1) {
    throw new AppError('auction_quantity', 'Auctions must be for a single item.')
  }
  if (input.listingType === 'fixed' && (input.askingPriceCents == null || input.askingPriceCents < 0)) {
    throw new AppError('invalid_price', 'Fixed-price listings need an asking price.')
  }
  if (input.authenticityStatus === 'third_party_authenticated' && !input.certificationNumber?.trim()) {
    throw new AppError('cert_required', 'Third-party authentication requires a certification number.')
  }
  if (input.minOfferCents != null && input.askingPriceCents != null && input.minOfferCents > input.askingPriceCents) {
    throw new AppError('invalid_offer', 'The minimum offer cannot exceed the asking price.')
  }
  const defs = await attributesForCategory(db, category.id)
  const attributes: Record<string, string> = {}
  for (const def of defs) {
    const value = input.attributes?.[def.key]?.trim() ?? ''
    if (def.required && input.publish && !value) throw new AppError('attribute_required', `${def.label} is required.`)
    if (value) attributes[def.key] = value
  }
  const images = await ownedUploads(db, actor.id, input.imageKeys ?? [], 'image')
  if (input.publish && images.length === 0) throw new AppError('photo_required', 'Add at least one photo before publishing.')
  const videos = input.videoKey ? await ownedUploads(db, actor.id, [input.videoKey], 'video') : []
  const docs = input.documentKey ? await ownedUploads(db, actor.id, [input.documentKey], 'document') : []
  const review = needsReview(input)
  const status = input.publish ? (review ? 'pending_review' : 'active') : 'draft'
  const now = new Date()
  const listingId = id()
  await db
    .insertInto('listings')
    .values({
      id: listingId,
      seller_id: actor.id,
      category_id: category.id,
      title: input.title.trim(),
      description: input.description.trim(),
      brand: input.brand?.trim() ?? '',
      condition: input.condition,
      production_year: input.productionYear ?? null,
      era: input.era?.trim() ?? '',
      authenticity_status: input.authenticityStatus,
      authenticity_notes: input.authenticityNotes?.trim() ?? '',
      grading_company: input.gradingCompany?.trim() ?? '',
      grade: input.grade?.trim() ?? '',
      certification_number: input.certificationNumber?.trim() ?? '',
      quantity: input.quantity,
      asking_price_cents: input.askingPriceCents ?? null,
      min_offer_cents: input.minOfferCents ?? null,
      listing_type: input.listingType,
      status,
      location_text: input.locationText?.trim() ?? '',
      shipping_domestic_cents: input.shippingDomesticCents ?? 0,
      shipping_international_cents: input.shippingInternationalCents ?? null,
      handling_days: input.handlingDays ?? 3,
      local_pickup: input.localPickup ?? false,
      seller_notes: input.sellerNotes?.trim() ?? '',
      attributes: jsonb(attributes),
      is_demo: input.isDemo ?? false,
      view_count: 0,
      favorite_count: 0,
      published_at: status === 'active' ? now : null,
      removed_reason: null,
      created_at: now,
      updated_at: now,
    })
    .execute()
  await db
    .insertInto('inventory')
    .values({ listing_id: listingId, quantity_on_hand: input.quantity, quantity_reserved: 0 })
    .execute()
  for (const [index, image] of images.entries()) {
    await db
      .insertInto('listing_images')
      .values({
        id: id(),
        listing_id: listingId,
        storage_key: image.storage_key,
        alt_text: input.title.trim(),
        sort_order: index,
        content_type: image.content_type,
        byte_size: image.byte_size,
        created_at: now,
      })
      .execute()
  }
  if (videos.length > 0) {
    const video = videos[0]
    await db
      .insertInto('listing_videos')
      .values({
        id: id(),
        listing_id: listingId,
        storage_key: video.storage_key,
        content_type: video.content_type,
        byte_size: video.byte_size,
        created_at: now,
      })
      .execute()
  }
  if (docs.length > 0) {
    const doc = docs[0]
    await db
      .insertInto('listing_documents')
      .values({
        id: id(),
        listing_id: listingId,
        storage_key: doc.storage_key,
        filename: doc.filename,
        content_type: doc.content_type,
        byte_size: doc.byte_size,
        uploaded_by: actor.id,
        created_at: now,
      })
      .execute()
  }
  if (input.listingType === 'auction') {
    if (!input.auction) throw new AppError('auction_required', 'Auction settings are required.')
    await createAuction(db, actor, { listingId, ...input.auction })
  }
  return { id: listingId, status }
}

export async function setListingStatus(
  db: DbOrTrx,
  actor: Actor,
  listingId: string,
  status: 'active' | 'paused' | 'draft',
): Promise<void> {
  assertSeller(actor)
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', listingId).executeTakeFirst()
  if (!listing || listing.seller_id !== actor.id) throw new AppError('not_found', 'Listing not found.', 404)
  if (listing.status === 'removed') throw new AppError('forbidden', 'Removed listings stay down.', 403)
  await db
    .updateTable('listings')
    .set({
      status,
      updated_at: new Date(),
      published_at: status === 'active' ? (listing.published_at ?? new Date()) : listing.published_at,
    })
    .where('id', '=', listingId)
    .execute()
}

export async function relist(db: DbOrTrx, actor: Actor, listingId: string): Promise<{ id: string }> {
  assertSeller(actor)
  const listing = await db.selectFrom('listings').selectAll().where('id', '=', listingId).executeTakeFirst()
  if (!listing || listing.seller_id !== actor.id) throw new AppError('not_found', 'Listing not found.', 404)
  const images = await db.selectFrom('listing_images').selectAll().where('listing_id', '=', listingId).execute()
  const now = new Date()
  const nextId = id()
  const attributes = listing.attributes && typeof listing.attributes === 'object' ? listing.attributes : {}
  await db
    .insertInto('listings')
    .values({
      id: nextId,
      seller_id: actor.id,
      category_id: listing.category_id,
      title: listing.title,
      description: listing.description,
      brand: listing.brand,
      condition: listing.condition,
      production_year: listing.production_year,
      era: listing.era,
      authenticity_status: listing.authenticity_status === 'platform_verified' ? 'seller_described' : listing.authenticity_status,
      authenticity_notes: listing.authenticity_notes,
      grading_company: listing.grading_company,
      grade: listing.grade,
      certification_number: listing.certification_number,
      quantity: Math.max(listing.quantity, 1),
      asking_price_cents: listing.asking_price_cents,
      min_offer_cents: listing.min_offer_cents,
      listing_type: 'fixed',
      status: 'draft',
      location_text: listing.location_text,
      shipping_domestic_cents: listing.shipping_domestic_cents,
      shipping_international_cents: listing.shipping_international_cents,
      handling_days: listing.handling_days,
      local_pickup: listing.local_pickup,
      seller_notes: listing.seller_notes,
      attributes: jsonb(attributes),
      is_demo: listing.is_demo,
      view_count: 0,
      favorite_count: 0,
      published_at: null,
      removed_reason: null,
      created_at: now,
      updated_at: now,
    })
    .execute()
  await db.insertInto('inventory').values({ listing_id: nextId, quantity_on_hand: Math.max(listing.quantity, 1), quantity_reserved: 0 }).execute()
  for (const image of images) {
    await db
      .insertInto('listing_images')
      .values({
        id: id(),
        listing_id: nextId,
        storage_key: image.storage_key,
        alt_text: image.alt_text,
        sort_order: image.sort_order,
        content_type: image.content_type,
        byte_size: image.byte_size,
        created_at: now,
      })
      .execute()
  }
  return { id: nextId }
}

export async function adminRemoveListing(db: DbOrTrx, actor: Actor, listingId: string, reason: string): Promise<void> {
  assertStaff(actor)
  await db
    .updateTable('listings')
    .set({ status: 'removed', removed_reason: reason, updated_at: new Date() })
    .where('id', '=', listingId)
    .execute()
  await audit(db, actor.id, 'listing.remove', 'listing', listingId, { reason })
}

export async function adminVerifyAuthenticity(db: DbOrTrx, actor: Actor, listingId: string): Promise<void> {
  assertStaff(actor)
  await db
    .updateTable('listings')
    .set({ authenticity_status: 'platform_verified', updated_at: new Date() })
    .where('id', '=', listingId)
    .execute()
  await audit(db, actor.id, 'listing.verify_authenticity', 'listing', listingId, {})
}

export async function recordView(db: DbOrTrx, listingId: string, viewerId: string | null): Promise<void> {
  const listing = await db.selectFrom('listings').select(['seller_id']).where('id', '=', listingId).executeTakeFirst()
  if (!listing || listing.seller_id === viewerId) return
  await db
    .updateTable('listings')
    .set({ view_count: sql`view_count + 1` })
    .where('id', '=', listingId)
    .execute()
}

export type SearchFilters = {
  q?: string
  categorySlug?: string
  condition?: string
  minCents?: number
  maxCents?: number
  year?: number
  brand?: string
  gradingCompany?: string
  grade?: string
  location?: string
  listingType?: 'fixed' | 'auction'
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'popular' | 'ending_soon' | 'recently_sold'
  attributes?: Record<string, string>
  limit?: number
  offset?: number
}

export async function searchListings(db: DbOrTrx, filters: SearchFilters) {
  await closeDueAuctions(db)
  if (filters.sort === 'recently_sold') return recentlySold(db, filters)
  const limit = Math.min(filters.limit ?? 24, 60)
  const offset = filters.offset ?? 0
  let query = db
    .selectFrom('listings')
    .innerJoin('seller_profiles', 'seller_profiles.user_id', 'listings.seller_id')
    .select([
      'listings.id',
      'listings.title',
      'listings.brand',
      'listings.condition',
      'listings.asking_price_cents',
      'listings.listing_type',
      'listings.location_text',
      'listings.published_at',
      'listings.favorite_count',
      'listings.is_demo',
      'listings.authenticity_status',
      'seller_profiles.shop_name',
      'seller_profiles.shop_slug',
      'seller_profiles.verified_badge',
    ])
    .where('listings.status', '=', 'active')
  if (filters.q?.trim()) {
    const q = filters.q.trim()
    query = query.where((eb) =>
      eb.or([
        sql<boolean>`listings.search_vector @@ plainto_tsquery('english', ${q})`,
        eb('listings.title', 'ilike', ilikePattern(q)),
        eb('listings.brand', 'ilike', ilikePattern(q)),
        eb('listings.certification_number', '=', q),
      ]),
    )
  }
  if (filters.categorySlug) {
    const category = await db.selectFrom('categories').selectAll().where('slug', '=', filters.categorySlug).executeTakeFirst()
    if (category) {
      const children = await db.selectFrom('categories').select('id').where('parent_id', '=', category.id).execute()
      const ids = [category.id, ...children.map((row) => row.id)]
      query = query.where('listings.category_id', 'in', ids)
    }
  }
  if (filters.condition) query = query.where('listings.condition', '=', filters.condition as ListingCondition)
  if (filters.minCents != null) query = query.where('listings.asking_price_cents', '>=', filters.minCents)
  if (filters.maxCents != null) query = query.where('listings.asking_price_cents', '<=', filters.maxCents)
  if (filters.year != null) query = query.where('listings.production_year', '=', filters.year)
  if (filters.brand) query = query.where('listings.brand', 'ilike', ilikePattern(filters.brand))
  if (filters.gradingCompany) query = query.where('listings.grading_company', '=', filters.gradingCompany)
  if (filters.grade) query = query.where('listings.grade', '=', filters.grade)
  if (filters.location) query = query.where('listings.location_text', 'ilike', ilikePattern(filters.location))
  if (filters.listingType) query = query.where('listings.listing_type', '=', filters.listingType)
  for (const [key, value] of Object.entries(filters.attributes ?? {})) {
    if (!/^[a-z0-9_]+$/.test(key) || !value) continue
    query = query.where(sql<boolean>`listings.attributes ->> ${key} = ${value}`)
  }
  if (filters.sort === 'price_asc') query = query.orderBy('listings.asking_price_cents', 'asc')
  else if (filters.sort === 'price_desc') query = query.orderBy('listings.asking_price_cents', 'desc')
  else if (filters.sort === 'popular') query = query.orderBy('listings.favorite_count', 'desc').orderBy('listings.view_count', 'desc')
  else if (filters.sort === 'ending_soon') {
    query = query
      .innerJoin('auctions', 'auctions.listing_id', 'listings.id')
      .where('auctions.status', '=', 'live')
      .orderBy('auctions.ends_at', 'asc')
  } else query = query.orderBy('listings.published_at', 'desc')
  const rows = await query.limit(limit).offset(offset).execute()
  return attachCovers(db, rows)
}

async function recentlySold(db: DbOrTrx, filters: SearchFilters) {
  const rows = await db
    .selectFrom('order_items')
    .innerJoin('orders', 'orders.id', 'order_items.order_id')
    .innerJoin('listings', 'listings.id', 'order_items.listing_id')
    .innerJoin('seller_profiles', 'seller_profiles.user_id', 'listings.seller_id')
    .select([
      'listings.id',
      'listings.title',
      'listings.brand',
      'listings.condition',
      'listings.asking_price_cents',
      'listings.listing_type',
      'listings.location_text',
      'listings.published_at',
      'listings.favorite_count',
      'listings.is_demo',
      'listings.authenticity_status',
      'seller_profiles.shop_name',
      'seller_profiles.shop_slug',
      'seller_profiles.verified_badge',
    ])
    .where('orders.paid_at', 'is not', null)
    .where('orders.status', 'not in', ['canceled', 'refunded'])
    .orderBy('orders.paid_at', 'desc')
    .limit(Math.min(filters.limit ?? 24, 60))
    .execute()
  return attachCovers(db, rows)
}

async function attachCovers<T extends { id: string }>(db: DbOrTrx, rows: T[]) {
  if (rows.length === 0) return []
  const images = await db
    .selectFrom('listing_images')
    .select(['listing_id', 'storage_key', 'sort_order'])
    .where('listing_id', 'in', rows.map((row) => row.id))
    .orderBy('sort_order')
    .execute()
  return rows.map((row) => ({
    ...row,
    coverKey: presentPublicMedia(images.find((image) => image.listing_id === row.id)?.storage_key ?? null),
  }))
}

export async function getPublicListing(db: DbOrTrx, listingId: string, now = new Date()) {
  const listing = await db
    .selectFrom('listings')
    .innerJoin('seller_profiles', 'seller_profiles.user_id', 'listings.seller_id')
    .innerJoin('categories', 'categories.id', 'listings.category_id')
    .selectAll('listings')
    .select([
      'seller_profiles.shop_name',
      'seller_profiles.shop_slug',
      'seller_profiles.verified_badge',
      'seller_profiles.description as shop_description',
      'categories.name as category_name',
      'categories.slug as category_slug',
    ])
    .where('listings.id', '=', listingId)
    .executeTakeFirst()
  if (!listing || listing.status === 'removed') return null
  await settleListingAuctionIfDue(db, listingId, now)
  const images = (await db.selectFrom('listing_images').selectAll().where('listing_id', '=', listingId).orderBy('sort_order').execute()).map((image) => ({
    ...image,
    storage_key: presentPublicMedia(image.storage_key) ?? image.storage_key,
  }))
  const auction = await db.selectFrom('auctions').selectAll().where('listing_id', '=', listingId).executeTakeFirst()
  const listingAfter = auction && listing.status === 'active' && auction.status !== 'live' && auction.status !== 'scheduled'
    ? { ...listing, status: 'ended' as const }
    : listing
  const rating = await db
    .selectFrom('reviews')
    .select((eb) => eb.fn.avg<number>('rating').as('avg'))
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('reviewee_id', '=', listing.seller_id)
    .where('direction', '=', 'buyer_on_seller')
    .executeTakeFirst()
  return {
    listing: listingAfter,
    images,
    auction: auction
      ? {
          id: auction.id,
          status: auction.status,
          startPriceCents: auction.start_price_cents,
          currentPriceCents: auction.current_price_cents,
          minIncrementCents: auction.min_increment_cents,
          reserveMet: auction.reserve_cents == null || auction.current_price_cents >= auction.reserve_cents,
          hasReserve: auction.reserve_cents != null,
          endsAt: auction.ends_at,
          bidCount: auction.bid_count,
          leaderId: auction.leader_id,
        }
      : null,
    sellerRating: { average: rating?.avg == null ? null : Number(rating.avg), count: Number(rating?.count ?? 0) },
  }
}

export async function bidsForAuction(db: DbOrTrx, auctionId: string, viewerId: string | null) {
  const rows = await db
    .selectFrom('auction_bids')
    .innerJoin('users', 'users.id', 'auction_bids.bidder_id')
    .select([
      'auction_bids.id',
      'auction_bids.bidder_id',
      'auction_bids.max_cents',
      'auction_bids.public_amount_cents',
      'auction_bids.created_at',
      'users.display_name',
    ])
    .where('auction_id', '=', auctionId)
    .orderBy('auction_bids.created_at', 'desc')
    .execute()
  return rows.map((row) => ({
    id: row.id,
    bidderId: row.bidder_id,
    displayName: row.display_name,
    publicAmountCents: row.public_amount_cents,
    createdAt: row.created_at,
    maxCents: viewerId && viewerId === row.bidder_id ? row.max_cents : null,
  }))
}

export async function stageUploadRecord(
  db: DbOrTrx,
  input: { userId: string; key: string; kind: 'image' | 'video' | 'document'; contentType: string; byteSize: number; filename: string },
): Promise<void> {
  await db
    .insertInto('staged_uploads')
    .values({
      storage_key: input.key,
      user_id: input.userId,
      kind: input.kind,
      content_type: input.contentType,
      byte_size: input.byteSize,
      filename: input.filename,
      created_at: new Date(),
    })
    .execute()
}

export function assertCanPublishAuthenticity(status: Authenticity, actorIsStaff: boolean): void {
  if (status === 'platform_verified' && !actorIsStaff) {
    throw new AppError('forbidden', 'Sellers cannot mark an item platform-verified.', 403)
  }
}
