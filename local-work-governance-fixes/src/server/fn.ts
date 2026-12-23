import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { AppError, isAppError } from './errors'
import { dollarsToCents } from './pricing'

const SESSION = 'rm_session'

function fail(error: unknown) {
  if (isAppError(error)) return { ok: false as const, error: error.message, code: error.code }
  if (error instanceof z.ZodError) {
    return { ok: false as const, error: error.issues[0]?.message ?? 'Check the form.', code: 'invalid_input' }
  }
  console.error(error)
  return { ok: false as const, error: 'Something went wrong.', code: 'internal' }
}

async function actorFromCookie() {
  const { getCookie } = await import('@tanstack/react-start/server')
  const { userFromSessionToken } = await import('./auth')
  const { getDb } = await import('./db/client')
  return userFromSessionToken(getDb(), getCookie(SESSION))
}

function writeSession(token: string) {
  return import('@tanstack/react-start/server').then(({ setCookie }) => {
    setCookie(SESSION, token, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24 * 30,
    })
  })
}

const registerSchema = z.object({
  email: z.email(),
  password: z.string().min(10).max(200),
  displayName: z.string().trim().min(2).max(80),
  accountType: z.enum(['buyer', 'seller']),
  shopName: z.string().trim().max(80).optional(),
})

export const getMe = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const actor = await actorFromCookie()
    return actor
  } catch (error) {
    console.error(error)
    return null
  }
})

export const getMarketStatus = createServerFn({ method: 'GET' }).handler(async () => {
  const { currentMarketStatus } = await import('./market-status')
  return currentMarketStatus()
})

export const registerAccount = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      // Governance decision: no new public accounts while payments are unavailable.
      const { currentMarketStatus } = await import('./market-status')
      const { publicRegistrationOpen } = await import('../market-status')
      if (!publicRegistrationOpen(currentMarketStatus())) {
        throw new AppError(
          'registration_closed',
          'New accounts are not open yet. Buying and selling are not open on RelicMarket, so sign-ups are closed for now.',
          403,
        )
      }
      const parsed = registerSchema.parse(data)
      const { register } = await import('./auth')
      const { getDb } = await import('./db/client')
      const { getRequestIP } = await import('@tanstack/react-start/server')
      const result = await register(getDb(), {
        email: parsed.email,
        password: parsed.password,
        displayName: parsed.displayName,
        accountType: parsed.accountType,
        shopName: parsed.shopName,
        ip: getRequestIP(),
      })
      await writeSession(result.token)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const loginAccount = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ email: z.email(), password: z.string().min(1).max(200) }).parse(data)
      const { login } = await import('./auth')
      const { getDb } = await import('./db/client')
      const { getRequestIP } = await import('@tanstack/react-start/server')
      const result = await login(getDb(), { email: parsed.email, password: parsed.password, ip: getRequestIP() })
      await writeSession(result.token)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const logoutAccount = createServerFn({ method: 'POST' }).handler(async () => {
  const { getCookie, deleteCookie } = await import('@tanstack/react-start/server')
  const { logout } = await import('./auth')
  const { getDb } = await import('./db/client')
  await logout(getDb(), getCookie(SESSION))
  deleteCookie(SESSION, { path: '/' })
  return { ok: true as const }
})

export const getHome = createServerFn({ method: 'GET' }).handler(async () => {
  const { getDb } = await import('./db/client')
  const { homeRails } = await import('./home')
  const { categoryTree } = await import('./catalog')
  const db = getDb()
  const [rails, categories] = await Promise.all([homeRails(db), categoryTree(db)])
  return JSON.parse(JSON.stringify({ rails, categories }))
})

export const searchPage = createServerFn({ method: 'GET' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const parsed = z
      .object({
        q: z.string().optional(),
        category: z.string().optional(),
        condition: z.string().optional(),
        min: z.string().optional(),
        max: z.string().optional(),
        type: z.string().optional(),
        sort: z.string().optional(),
        year: z.string().optional(),
        brand: z.string().optional(),
        location: z.string().optional(),
        grading: z.string().optional(),
        grade: z.string().optional(),
        attr: z.string().optional(),
      })
      .parse(data ?? {})
    const { getDb } = await import('./db/client')
    const { searchListings } = await import('./listings')
    const { categoryTree, attributesForCategory } = await import('./catalog')
    const db = getDb()
    const attributes = parsed.attr ? (JSON.parse(parsed.attr) as Record<string, string>) : {}
    const rows = await searchListings(db, {
      q: parsed.q,
      categorySlug: parsed.category || undefined,
      condition: parsed.condition || undefined,
      minCents: parsed.min ? dollarsToCents(parsed.min) : undefined,
      maxCents: parsed.max ? dollarsToCents(parsed.max) : undefined,
      listingType: parsed.type === 'auction' || parsed.type === 'fixed' ? parsed.type : undefined,
      sort:
        parsed.sort === 'price_asc' ||
        parsed.sort === 'price_desc' ||
        parsed.sort === 'popular' ||
        parsed.sort === 'ending_soon' ||
        parsed.sort === 'recently_sold'
          ? parsed.sort
          : 'newest',
      year: parsed.year ? Number(parsed.year) : undefined,
      brand: parsed.brand,
      location: parsed.location,
      gradingCompany: parsed.grading,
      grade: parsed.grade,
      attributes,
    })
    const categories = await categoryTree(db)
    let filters: Array<{ key: string; label: string; type: string; options: string[] }> = []
    if (parsed.category) {
      const category = await db.selectFrom('categories').select('id').where('slug', '=', parsed.category).executeTakeFirst()
      if (category) filters = await attributesForCategory(db, category.id)
    }
    return JSON.parse(JSON.stringify({ rows, categories, filters }))
  })

export const getListingPage = createServerFn({ method: 'GET' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(data)
    const { getDb } = await import('./db/client')
    const { bidsForAuction, getPublicListing, recordView } = await import('./listings')
    const db = getDb()
    const actor = await actorFromCookie()
    await recordView(db, id, actor?.id ?? null)
    const page = await getPublicListing(db, id)
    if (!page || (page.listing.status !== 'active' && page.listing.status !== 'ended' && page.listing.status !== 'sold' && actor?.id !== page.listing.seller_id)) {
      return null
    }
    const bids = page.auction ? await bidsForAuction(db, page.auction.id, actor?.id ?? null) : []
    return JSON.parse(JSON.stringify({ ...page, bids, viewerId: actor?.id ?? null }))
  })

const listingSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(8000),
  categoryId: z.string().uuid(),
  brand: z.string().max(120).optional(),
  condition: z.enum(['Mint', 'Near Mint', 'Excellent', 'Very Good', 'Good', 'Fair', 'Poor', 'For Parts / Restoration']),
  productionYear: z.string().optional(),
  era: z.string().max(80).optional(),
  authenticityStatus: z.enum(['seller_described', 'third_party_authenticated']),
  authenticityNotes: z.string().max(2000).optional(),
  gradingCompany: z.string().max(80).optional(),
  grade: z.string().max(40).optional(),
  certificationNumber: z.string().max(80).optional(),
  quantity: z.coerce.number().int().min(1).max(999),
  askingPrice: z.string().optional(),
  minOffer: z.string().optional(),
  listingType: z.enum(['fixed', 'auction']),
  locationText: z.string().max(120).optional(),
  shipping: z.string().optional(),
  handlingDays: z.coerce.number().int().min(0).max(60).optional(),
  localPickup: z.boolean().optional(),
  sellerNotes: z.string().max(2000).optional(),
  attributes: z.record(z.string(), z.string()).optional(),
  imageKeys: z.array(z.string()).max(8),
  durationDays: z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(7), z.literal(10)]).optional(),
  startPrice: z.string().optional(),
  reserve: z.string().optional(),
  minIncrement: z.string().optional(),
  publish: z.boolean(),
})

export const createListingAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = listingSchema.parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in first.', code: 'auth' }
      const { createListing } = await import('./listings')
      const { getDb } = await import('./db/client')
      const created = await createListing(getDb(), actor, {
        title: parsed.title,
        description: parsed.description,
        categoryId: parsed.categoryId,
        brand: parsed.brand,
        condition: parsed.condition,
        productionYear: parsed.productionYear ? Number(parsed.productionYear) : null,
        era: parsed.era,
        authenticityStatus: parsed.authenticityStatus,
        authenticityNotes: parsed.authenticityNotes,
        gradingCompany: parsed.gradingCompany,
        grade: parsed.grade,
        certificationNumber: parsed.certificationNumber,
        quantity: parsed.listingType === 'auction' ? 1 : parsed.quantity,
        askingPriceCents: parsed.askingPrice ? dollarsToCents(parsed.askingPrice) : null,
        minOfferCents: parsed.minOffer ? dollarsToCents(parsed.minOffer) : null,
        listingType: parsed.listingType,
        locationText: parsed.locationText,
        shippingDomesticCents: parsed.shipping ? dollarsToCents(parsed.shipping) : 0,
        handlingDays: parsed.handlingDays,
        localPickup: parsed.localPickup,
        sellerNotes: parsed.sellerNotes,
        attributes: parsed.attributes,
        imageKeys: parsed.imageKeys,
        publish: parsed.publish,
        auction:
          parsed.listingType === 'auction'
            ? {
                startPriceCents: dollarsToCents(parsed.startPrice || '0'),
                reserveCents: parsed.reserve ? dollarsToCents(parsed.reserve) : null,
                minIncrementCents: parsed.minIncrement ? dollarsToCents(parsed.minIncrement) : null,
                durationSeconds: (parsed.durationDays ?? 7) * 86400,
              }
            : undefined,
      })
      return { ok: true as const, id: created.id, status: created.status }
    } catch (error) {
      return fail(error)
    }
  })

export const getSellForm = createServerFn({ method: 'GET' }).handler(async () => {
  const { getDb } = await import('./db/client')
  const { categoryTree } = await import('./catalog')
  const db = getDb()
  const categories = await categoryTree(db)
  const attrs = await db.selectFrom('category_attributes').selectAll().execute()
  return JSON.parse(
    JSON.stringify({
      categories,
      attributes: attrs.map((attr) => ({
        ...attr,
        options: Array.isArray(attr.options) ? attr.options.filter((option) => typeof option === 'string') : [],
      })),
    }),
  )
})

export const bidAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ auctionId: z.string().uuid(), max: z.string() }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to bid.', code: 'auth' }
      const { placeBid } = await import('./auctions')
      const { getDb } = await import('./db/client')
      const result = await placeBid(getDb(), actor, parsed.auctionId, dollarsToCents(parsed.max))
      return { ok: true as const, priceCents: result.priceCents, youAreLeading: result.youAreLeading, endsAt: result.endsAt.toISOString() }
    } catch (error) {
      return fail(error)
    }
  })

export const offerAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ listingId: z.string().uuid(), amount: z.string(), message: z.string().max(1000).optional() }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to make an offer.', code: 'auth' }
      const { makeOffer } = await import('./market')
      const { getDb } = await import('./db/client')
      const offerId = await makeOffer(getDb(), actor, {
        listingId: parsed.listingId,
        amountCents: dollarsToCents(parsed.amount),
        message: parsed.message,
      })
      return { ok: true as const, offerId }
    } catch (error) {
      return fail(error)
    }
  })

export const cartAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ listingId: z.string().uuid(), quantity: z.coerce.number().int().min(1).max(20) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to add to your cart.', code: 'auth' }
      const { addToCart } = await import('./market')
      const { getDb } = await import('./db/client')
      await addToCart(getDb(), actor, parsed.listingId, parsed.quantity)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const checkoutAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ idempotencyKey: z.string().min(8).max(80) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to check out.', code: 'auth' }
      const { checkoutCart } = await import('./market')
      const { getDb } = await import('./db/client')
      const orderIds = await checkoutCart(getDb(), actor, parsed.idempotencyKey)
      return { ok: true as const, orderIds }
    } catch (error) {
      return fail(error)
    }
  })

export const messageAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ listingId: z.string().uuid().optional(), threadId: z.string().uuid().optional(), body: z.string().min(1).max(4000) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to message.', code: 'auth' }
      const market = await import('./market')
      const { getDb } = await import('./db/client')
      const db = getDb()
      if (parsed.threadId) {
        await market.replyMessage(db, actor, parsed.threadId, parsed.body)
        return { ok: true as const, threadId: parsed.threadId }
      }
      if (!parsed.listingId) return { ok: false as const, error: 'Missing listing.', code: 'invalid_input' }
      const threadId = await market.sendMessage(db, actor, { listingId: parsed.listingId, body: parsed.body })
      return { ok: true as const, threadId }
    } catch (error) {
      return fail(error)
    }
  })

export const payOrderAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ orderId: z.string().uuid(), addressId: z.string().uuid() }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to pay.', code: 'auth' }
      const { attachAddress } = await import('./orders')
      const { settleLocalPayment, paymentsMode } = await import('./payments')
      const { getDb } = await import('./db/client')
      const db = getDb()
      await attachAddress(db, actor, parsed.orderId, parsed.addressId)
      const mode = paymentsMode()
      if (mode === 'stripe_test') {
        const { createStripeCheckout } = await import('./stripe-commerce')
        const { appOrigin } = await import('./stripe-gateway')
        const { getRequestUrl } = await import('@tanstack/react-start/server')
        let requestUrl: string | null = null
        try {
          requestUrl = String(getRequestUrl())
        } catch {
          requestUrl = null
        }
        const checkout = await createStripeCheckout(db, actor, parsed.orderId, appOrigin(requestUrl))
        return { ok: true as const, status: 'checkout_redirect', mode, redirectUrl: checkout.url }
      }
      if (mode !== 'local') {
        return {
          ok: false as const,
          error: 'Card checkout needs Stripe test keys. Local settlement is disabled, and live charges are refused.',
          code: 'payments_unconfigured',
        }
      }
      const result = await settleLocalPayment(db, actor, parsed.orderId)
      return { ok: true as const, status: result.status, mode }
    } catch (error) {
      return fail(error)
    }
  })

export const shipAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ orderId: z.string().uuid(), carrier: z.string().min(2).max(40), trackingNumber: z.string().min(4).max(80) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { markShipped } = await import('./orders')
      const { getDb } = await import('./db/client')
      await markShipped(getDb(), actor, parsed.orderId, parsed)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const addressAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        line1: z.string().min(3).max(120),
        line2: z.string().max(120).optional(),
        city: z.string().min(2).max(80),
        region: z.string().min(2).max(80),
        postalCode: z.string().min(3).max(20),
        country: z.string().min(2).max(2),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { addAddress } = await import('./orders')
      const { getDb } = await import('./db/client')
      const addressId = await addAddress(getDb(), actor, parsed)
      return { ok: true as const, addressId }
    } catch (error) {
      return fail(error)
    }
  })

export const offerResponseAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        offerId: z.string().uuid(),
        decision: z.enum(['accept', 'decline', 'counter']),
        counter: z.string().optional(),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { respondOffer } = await import('./market')
      const { getDb } = await import('./db/client')
      const result = await respondOffer(getDb(), actor, {
        offerId: parsed.offerId,
        decision: parsed.decision,
        counterAmountCents: parsed.counter ? dollarsToCents(parsed.counter) : undefined,
      })
      return { ok: true as const, orderId: result.orderId ?? null }
    } catch (error) {
      return fail(error)
    }
  })

export const favoriteAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ listingId: z.string().uuid() }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to save favorites.', code: 'auth' }
      const { toggleFavorite } = await import('./market')
      const { getDb } = await import('./db/client')
      const result = await toggleFavorite(getDb(), actor, parsed.listingId)
      return { ok: true as const, favorited: result.favorited }
    } catch (error) {
      return fail(error)
    }
  })

export const collectionAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        name: z.string().min(2).max(140),
        purchasePrice: z.string().optional(),
        estimatedValue: z.string().optional(),
        acquiredOn: z.string().optional(),
        condition: z.string().max(80).optional(),
        notes: z.string().max(2000).optional(),
        isPublic: z.boolean().optional(),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { saveCollectionItem } = await import('./market')
      const { getDb } = await import('./db/client')
      await saveCollectionItem(getDb(), actor, {
        name: parsed.name,
        purchasePriceCents: parsed.purchasePrice ? dollarsToCents(parsed.purchasePrice) : null,
        estimatedValueCents: parsed.estimatedValue ? dollarsToCents(parsed.estimatedValue) : null,
        acquiredOn: parsed.acquiredOn,
        condition: parsed.condition,
        notes: parsed.notes,
        isPublic: parsed.isPublic,
      })
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const reportAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        targetType: z.enum(['listing', 'seller', 'message']),
        targetId: z.string().uuid(),
        reason: z.enum(['counterfeit', 'stolen', 'prohibited', 'fraud', 'other']),
        details: z.string().max(2000).optional(),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to report.', code: 'auth' }
      const { reportTarget } = await import('./market')
      const { getDb } = await import('./db/client')
      await reportTarget(getDb(), actor, parsed)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const disputeAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ orderId: z.string().uuid(), reason: z.string().min(3).max(200), details: z.string().max(4000) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { openDispute } = await import('./market')
      const { getDb } = await import('./db/client')
      await openDispute(getDb(), actor, parsed.orderId, parsed.reason, parsed.details)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const getDashboard = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await actorFromCookie()
  if (!actor) return null
  const { getDb } = await import('./db/client')
  const db = getDb()
  const cartRow = await db.selectFrom('carts').select('id').where('user_id', '=', actor.id).executeTakeFirst()
  const [listings, offers, orders, payouts, notifications, addresses, favorites, threads, collection, cartItems] = await Promise.all([
    db.selectFrom('listings').select(['id', 'title', 'status', 'asking_price_cents', 'listing_type', 'is_demo']).where('seller_id', '=', actor.id).orderBy('created_at', 'desc').limit(50).execute(),
    db.selectFrom('offers').selectAll().where('seller_id', '=', actor.id).orderBy('created_at', 'desc').limit(30).execute(),
    db.selectFrom('orders').select(['id', 'status', 'total_cents', 'subtotal_cents', 'commission_cents', 'seller_net_cents', 'buyer_id', 'seller_id', 'created_at']).where((eb) => eb.or([eb('buyer_id', '=', actor.id), eb('seller_id', '=', actor.id)])).orderBy('created_at', 'desc').limit(40).execute(),
    db.selectFrom('payouts').selectAll().where('seller_id', '=', actor.id).orderBy('created_at', 'desc').limit(30).execute(),
    db.selectFrom('notifications').selectAll().where('user_id', '=', actor.id).orderBy('created_at', 'desc').limit(30).execute(),
    db.selectFrom('addresses').selectAll().where('user_id', '=', actor.id).execute(),
    db.selectFrom('favorites').innerJoin('listings', 'listings.id', 'favorites.listing_id').select(['listings.id', 'listings.title', 'listings.asking_price_cents']).where('favorites.user_id', '=', actor.id).execute(),
    db.selectFrom('message_threads').selectAll().where((eb) => eb.or([eb('buyer_id', '=', actor.id), eb('seller_id', '=', actor.id)])).orderBy('updated_at', 'desc').limit(30).execute(),
    db.selectFrom('collections').innerJoin('collection_items', 'collection_items.collection_id', 'collections.id').selectAll('collection_items').where('collections.user_id', '=', actor.id).execute(),
    cartRow
      ? db.selectFrom('cart_items').innerJoin('listings', 'listings.id', 'cart_items.listing_id').select(['listings.id', 'listings.title', 'listings.asking_price_cents', 'cart_items.quantity']).where('cart_id', '=', cartRow.id).execute()
      : Promise.resolve([]),
  ])
  let connect: unknown = null
  if (actor.roles.includes('seller')) {
    const { getConnectStatus } = await import('./stripe-commerce')
    const { paymentsMode } = await import('./payments')
    connect = { ...(await getConnectStatus(db, actor.id)), paymentsMode: paymentsMode() }
  }
  return JSON.parse(JSON.stringify({ actor, listings, offers, orders, payouts, notifications, addresses, favorites, threads, collection, cartItems, connect }))
})

async function requestOrigin(): Promise<string> {
  const { appOrigin } = await import('./stripe-gateway')
  try {
    const { getRequestUrl } = await import('@tanstack/react-start/server')
    return appOrigin(String(getRequestUrl()))
  } catch {
    return appOrigin(null)
  }
}

export const connectOnboardingAction = createServerFn({ method: 'POST' }).handler(async () => {
  try {
    const actor = await actorFromCookie()
    if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
    const { startConnectOnboarding } = await import('./stripe-commerce')
    const { getDb } = await import('./db/client')
    const result = await startConnectOnboarding(getDb(), actor, await requestOrigin())
    return { ok: true as const, url: result.url }
  } catch (error) {
    return fail(error)
  }
})

export const connectRefreshAction = createServerFn({ method: 'POST' }).handler(async () => {
  try {
    const actor = await actorFromCookie()
    if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
    const { refreshConnectStatus } = await import('./stripe-commerce')
    const { getDb } = await import('./db/client')
    const status = await refreshConnectStatus(getDb(), actor)
    return { ok: true as const, ...status }
  } catch (error) {
    return fail(error)
  }
})

export const refundOrderAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ orderId: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { getDb } = await import('./db/client')
      const db = getDb()
      const payment = await db
        .selectFrom('payments')
        .select('provider')
        .where('order_id', '=', parsed.orderId)
        .where('status', 'in', ['succeeded', 'disputed'])
        .executeTakeFirst()
      if (payment?.provider === 'stripe') {
        const { refundStripeOrder } = await import('./stripe-commerce')
        const result = await refundStripeOrder(db, actor, parsed.orderId, parsed.reason)
        return { ok: true as const, status: result.status }
      }
      const { refundOrder } = await import('./payments')
      await refundOrder(db, actor, parsed.orderId, parsed.reason)
      return { ok: true as const, status: 'refunded' }
    } catch (error) {
      return fail(error)
    }
  })

export const getOrderPage = createServerFn({ method: 'GET' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(data)
    const actor = await actorFromCookie()
    if (!actor) return null
    const { getDb } = await import('./db/client')
    const db = getDb()
    const order = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst()
    if (!order) return null
    const staff = actor.roles.includes('admin') || actor.roles.includes('owner')
    if (order.buyer_id !== actor.id && order.seller_id !== actor.id && !staff) return null
    const items = await db.selectFrom('order_items').selectAll().where('order_id', '=', id).execute()
    const shipment = await db.selectFrom('shipments').selectAll().where('order_id', '=', id).executeTakeFirst()
    const addresses = await db.selectFrom('addresses').selectAll().where('user_id', '=', actor.id).execute()
    const { paymentsMode } = await import('./payments')
    let checkoutReturn: string | null = null
    try {
      const { getRequestUrl } = await import('@tanstack/react-start/server')
      checkoutReturn = new URL(String(getRequestUrl())).searchParams.get('checkout')
    } catch {
      checkoutReturn = null
    }
    return JSON.parse(JSON.stringify({
      order,
      items,
      shipment,
      addresses,
      viewerId: actor.id,
      viewerStaff: staff,
      paymentsMode: paymentsMode(),
      checkoutReturn,
    }))
  })

export const getThread = createServerFn({ method: 'GET' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(data)
    const actor = await actorFromCookie()
    if (!actor) return null
    const { getDb } = await import('./db/client')
    const db = getDb()
    const thread = await db.selectFrom('message_threads').selectAll().where('id', '=', id).executeTakeFirst()
    if (!thread || (thread.buyer_id !== actor.id && thread.seller_id !== actor.id)) return null
    const messages = await db.selectFrom('messages').selectAll().where('thread_id', '=', id).orderBy('created_at', 'asc').execute()
    return JSON.parse(JSON.stringify({ thread, messages, viewerId: actor.id }))
  })

export const getAdminPage = createServerFn({ method: 'GET' }).handler(async () => {
  const actor = await actorFromCookie()
  if (!actor || (!actor.roles.includes('admin') && !actor.roles.includes('owner'))) return { forbidden: true as const }
  const { analytics } = await import('./admin')
  const { getSettings } = await import('./settings')
  const { getDb } = await import('./db/client')
  const { paymentsMode } = await import('./payments')
  const db = getDb()
  const [numbers, settings, reports, disputes, users, audit] = await Promise.all([
    analytics(db, actor),
    getSettings(db),
    db.selectFrom('reports').selectAll().orderBy('created_at', 'desc').limit(20).execute(),
    db.selectFrom('disputes').selectAll().orderBy('created_at', 'desc').limit(20).execute(),
    db.selectFrom('users').select(['id', 'email', 'display_name', 'status', 'created_at']).orderBy('created_at', 'desc').limit(40).execute(),
    db.selectFrom('admin_audit_logs').selectAll().orderBy('created_at', 'desc').limit(30).execute(),
  ])
  return JSON.parse(JSON.stringify({ forbidden: false, actor, numbers, settings, reports, disputes, users, audit, payments: paymentsMode() }))
})

export const feeAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        commissionBps: z.coerce.number().int().min(0).max(5000),
        buyerFeeBps: z.coerce.number().int().min(0).max(5000),
        buyerFeeFixedCents: z.coerce.number().int().min(0),
        sellerFeeBps: z.coerce.number().int().min(0).max(5000),
        sellerFeeFixedCents: z.coerce.number().int().min(0),
        minPayoutCents: z.coerce.number().int().min(0),
        payoutHoldHours: z.coerce.number().int().min(0).max(24 * 30),
        processorFeePaidBy: z.enum(['seller', 'platform']),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { updateFeeSettings } = await import('./admin')
      const { getDb } = await import('./db/client')
      await updateFeeSettings(getDb(), actor, parsed)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const moderateAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({
        kind: z.enum(['remove_listing', 'suspend', 'ban', 'restore', 'dismiss_report', 'action_report', 'release_dispute']),
        id: z.string().min(8),
        reason: z.string().max(500).optional(),
      }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { getDb } = await import('./db/client')
      const db = getDb()
      if (parsed.kind === 'remove_listing') {
        const { adminRemoveListing } = await import('./listings')
        await adminRemoveListing(db, actor, parsed.id, parsed.reason || 'Removed by staff')
      } else if (parsed.kind === 'suspend' || parsed.kind === 'ban' || parsed.kind === 'restore') {
        const { setUserStatus } = await import('./auth')
        const status = parsed.kind === 'restore' ? 'active' : parsed.kind === 'ban' ? 'banned' : 'suspended'
        await setUserStatus(db, actor, parsed.id, status)
      } else if (parsed.kind === 'dismiss_report' || parsed.kind === 'action_report') {
        const { resolveReport } = await import('./market')
        await resolveReport(db, actor, parsed.id, parsed.kind === 'dismiss_report' ? 'dismissed' : 'actioned')
      } else {
        const { resolveDispute } = await import('./market')
        await resolveDispute(db, actor, parsed.id, 'release_seller')
      }
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const payoutAction = createServerFn({ method: 'POST' }).handler(async () => {
  try {
    const actor = await actorFromCookie()
    if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
    const { requestPayouts } = await import('./orders')
    const { getDb } = await import('./db/client')
    const result = await requestPayouts(getDb(), actor)
    return { ok: true as const, ...result }
  } catch (error) {
    return fail(error)
  }
})

export const getPolicies = createServerFn({ method: 'GET' }).handler(async () => {
  const { getSettings } = await import('./settings')
  const { getDb } = await import('./db/client')
  const settings = await getSettings(getDb())
  return settings.policies
})

export const followAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ sellerId: z.string().uuid() }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in to follow a seller.', code: 'auth' }
      const { followSeller } = await import('./market')
      const { getDb } = await import('./db/client')
      await followSeller(getDb(), actor, parsed.sellerId)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })

export const pauseAction = createServerFn({ method: 'POST' })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    try {
      const parsed = z.object({ listingId: z.string().uuid(), status: z.enum(['active', 'paused']) }).parse(data)
      const actor = await actorFromCookie()
      if (!actor) return { ok: false as const, error: 'Sign in.', code: 'auth' }
      const { setListingStatus } = await import('./listings')
      const { getDb } = await import('./db/client')
      await setListingStatus(getDb(), actor, parsed.listingId, parsed.status)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  })
