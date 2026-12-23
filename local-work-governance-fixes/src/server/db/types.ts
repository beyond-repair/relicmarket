import type { ColumnType, Generated } from 'kysely'

export type UserStatus = 'active' | 'suspended' | 'banned'
export type Role = 'buyer' | 'seller' | 'admin' | 'owner'
export type ListingCondition =
  | 'Mint'
  | 'Near Mint'
  | 'Excellent'
  | 'Very Good'
  | 'Good'
  | 'Fair'
  | 'Poor'
  | 'For Parts / Restoration'
export type Authenticity = 'seller_described' | 'third_party_authenticated' | 'platform_verified'
export type ListingStatus = 'draft' | 'active' | 'paused' | 'ended' | 'sold' | 'removed' | 'pending_review'
export type ListingType = 'fixed' | 'auction'
export type AuctionStatus = 'scheduled' | 'live' | 'ended' | 'settled' | 'canceled' | 'reserve_not_met'
export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'expired' | 'countered'
export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'fulfilling'
  | 'shipped'
  | 'delivered'
  | 'canceled'
  | 'refunded'
  | 'disputed'
export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'refunded' | 'partially_refunded' | 'disputed'
export type PayoutStatus = 'held' | 'eligible' | 'requested' | 'processing' | 'paid' | 'failed' | 'reversed' | 'canceled'
export type ShipmentStatus = 'pending' | 'shipped' | 'delivered' | 'canceled'

type Json = ColumnType<unknown, unknown, unknown>

export interface Database {
  users: {
    id: string
    email: string
    password_hash: string
    display_name: string
    status: UserStatus
    created_at: Date
    updated_at: Date
  }
  user_roles: {
    user_id: string
    role: Role
    granted_by: string | null
    created_at: Date
  }
  sessions: {
    id: string
    user_id: string
    token_hash: string
    expires_at: Date
    user_agent: string | null
    ip: string | null
    created_at: Date
  }
  user_profiles: {
    user_id: string
    bio: string
    location: string
    avatar_key: string | null
    created_at: Date
    updated_at: Date
  }
  seller_profiles: {
    user_id: string
    shop_name: string
    shop_slug: string
    description: string
    verified_badge: boolean
    is_featured: boolean
    vacation_mode: boolean
    ships_from: string
    stripe_account_id: string | null
    stripe_charges_enabled: boolean
    stripe_payouts_enabled: boolean
    stripe_details_submitted: Generated<boolean>
    created_at: Date
    updated_at: Date
  }
  buyer_profiles: {
    user_id: string
    created_at: Date
  }
  categories: {
    id: string
    parent_id: string | null
    name: string
    slug: string
    description: string
    sort_order: number
    active: boolean
    created_at: Date
    updated_at: Date
  }
  category_attributes: {
    id: string
    category_id: string
    attr_key: string
    label: string
    field_type: 'text' | 'number' | 'select'
    required: boolean
    options: Json
    sort_order: number
  }
  addresses: {
    id: string
    user_id: string
    label: string
    line1: string
    line2: string
    city: string
    region: string
    postal_code: string
    country: string
    is_default: boolean
    created_at: Date
  }
  listings: {
    id: string
    seller_id: string
    category_id: string
    title: string
    description: string
    brand: string
    condition: ListingCondition
    production_year: number | null
    era: string
    authenticity_status: Authenticity
    authenticity_notes: string
    grading_company: string
    grade: string
    certification_number: string
    quantity: number
    asking_price_cents: number | null
    min_offer_cents: number | null
    listing_type: ListingType
    status: ListingStatus
    location_text: string
    shipping_domestic_cents: number
    shipping_international_cents: number | null
    handling_days: number
    local_pickup: boolean
    seller_notes: string
    attributes: Json
    is_demo: boolean
    view_count: number
    favorite_count: number
    published_at: Date | null
    removed_reason: string | null
    created_at: Date
    updated_at: Date
    search_vector: Generated<string>
  }
  listing_images: {
    id: string
    listing_id: string
    storage_key: string
    alt_text: string
    sort_order: number
    content_type: string
    byte_size: number
    created_at: Date
  }
  listing_videos: {
    id: string
    listing_id: string
    storage_key: string
    content_type: string
    byte_size: number
    created_at: Date
  }
  listing_documents: {
    id: string
    listing_id: string
    storage_key: string
    filename: string
    content_type: string
    byte_size: number
    uploaded_by: string
    created_at: Date
  }
  staged_uploads: {
    storage_key: string
    user_id: string
    kind: 'image' | 'video' | 'document'
    content_type: string
    byte_size: number
    filename: string
    created_at: Date
  }
  inventory: {
    listing_id: string
    quantity_on_hand: number
    quantity_reserved: number
  }
  auctions: {
    id: string
    listing_id: string
    seller_id: string
    start_price_cents: number
    reserve_cents: number | null
    min_increment_cents: number
    starts_at: Date
    ends_at: Date
    extension_count: number
    status: AuctionStatus
    current_price_cents: number
    leader_id: string | null
    winning_bid_id: string | null
    bid_count: number
    order_id: string | null
    created_at: Date
    updated_at: Date
  }
  auction_bids: {
    id: string
    auction_id: string
    bidder_id: string
    max_cents: number
    public_amount_cents: number
    created_at: Date
  }
  offers: {
    id: string
    listing_id: string
    buyer_id: string
    seller_id: string
    amount_cents: number
    message: string
    status: OfferStatus
    counter_amount_cents: number | null
    created_at: Date
    responded_at: Date | null
    expires_at: Date | null
  }
  carts: {
    id: string
    user_id: string
    updated_at: Date
  }
  cart_items: {
    cart_id: string
    listing_id: string
    quantity: number
  }
  orders: {
    id: string
    buyer_id: string
    seller_id: string
    status: OrderStatus
    currency: string
    subtotal_cents: number
    shipping_cents: number
    buyer_fee_cents: number
    total_cents: number
    commission_cents: number
    seller_fee_cents: number
    processor_fee_cents: number | null
    seller_net_cents: number
    platform_revenue_cents: number
    fee_snapshot: Json
    address_id: string | null
    shipping_address: Json | null
    source: 'cart' | 'offer' | 'auction'
    offer_id: string | null
    auction_id: string | null
    idempotency_key: string | null
    fraud_hold: boolean
    reserve_expires_at: Date | null
    created_at: Date
    updated_at: Date
    paid_at: Date | null
    canceled_at: Date | null
    stripe_checkout_session_id: string | null
  }
  order_items: {
    id: string
    order_id: string
    listing_id: string
    title_snapshot: string
    quantity: number
    unit_price_cents: number
  }
  payments: {
    id: string
    order_id: string
    provider: string
    provider_ref: string | null
    amount_cents: number
    status: PaymentStatus
    idempotency_key: string
    created_at: Date
    confirmed_at: Date | null
    provider_payment_intent_id: string | null
    provider_charge_id: string | null
    destination_account_id: string | null
    destination_transfer_id: string | null
  }
  commissions: {
    id: string
    order_id: string
    rate_bps: number
    amount_cents: number
    settings_snapshot: Json
    created_at: Date
  }
  payouts: {
    id: string
    seller_id: string
    order_id: string
    amount_cents: number
    status: PayoutStatus
    hold_reason: string
    available_at: Date | null
    requested_at: Date | null
    paid_at: Date | null
    provider_transfer_id: string | null
    settlement_method: 'destination_charge' | 'separate_transfer' | null
    destination_account_id: string | null
    failure_reason: string | null
    created_at: Date
    updated_at: Date
  }
  shipments: {
    id: string
    order_id: string
    carrier: string
    tracking_number: string
    status: ShipmentStatus
    shipped_at: Date | null
    delivered_at: Date | null
    created_at: Date
  }
  reviews: {
    id: string
    order_id: string
    reviewer_id: string
    reviewee_id: string
    direction: 'buyer_on_seller' | 'seller_on_buyer'
    rating: number
    body: string
    created_at: Date
  }
  message_threads: {
    id: string
    listing_id: string | null
    buyer_id: string
    seller_id: string
    order_id: string | null
    created_at: Date
    updated_at: Date
  }
  messages: {
    id: string
    thread_id: string
    sender_id: string
    body: string
    created_at: Date
  }
  notifications: {
    id: string
    user_id: string
    type: string
    title: string
    body: string
    href: string
    read_at: Date | null
    created_at: Date
  }
  email_outbox: {
    id: string
    user_id: string | null
    to_email: string
    subject: string
    body: string
    provider: string
    status: 'queued' | 'sent' | 'skipped'
    created_at: Date
  }
  favorites: {
    user_id: string
    listing_id: string
    created_at: Date
  }
  followed_sellers: {
    user_id: string
    seller_id: string
    created_at: Date
  }
  collections: {
    id: string
    user_id: string
    name: string
    is_public: boolean
    created_at: Date
  }
  collection_items: {
    id: string
    collection_id: string
    name: string
    photo_key: string | null
    purchase_price_cents: number | null
    estimated_value_cents: number | null
    estimate_source: 'user_entered'
    acquired_on: Date | null
    condition: string
    notes: string
    is_public: boolean
    created_at: Date
  }
  disputes: {
    id: string
    order_id: string
    opened_by: string
    reason: string
    details: string
    status: 'open' | 'resolved' | 'closed'
    resolution: string | null
    resolved_by: string | null
    created_at: Date
    resolved_at: Date | null
  }
  refunds: {
    id: string
    order_id: string
    payment_id: string
    amount_cents: number
    status: 'pending' | 'succeeded' | 'failed'
    reason: string
    authorized_by: string
    provider_refund_id: string | null
    created_at: Date
  }
  reports: {
    id: string
    reporter_id: string
    target_type: 'listing' | 'seller' | 'message'
    target_id: string
    reason: 'counterfeit' | 'stolen' | 'prohibited' | 'fraud' | 'other'
    details: string
    status: 'open' | 'reviewing' | 'dismissed' | 'actioned'
    created_at: Date
    resolved_at: Date | null
    resolved_by: string | null
  }
  promotions: {
    id: string
    listing_id: string | null
    placement: 'featured' | 'rare_finds' | 'homepage_banner' | 'ending_soon_boost'
    title: string
    body: string
    href: string
    starts_at: Date
    ends_at: Date
    active: boolean
    created_by: string
    created_at: Date
  }
  admin_audit_logs: {
    id: string
    actor_id: string
    action: string
    entity_type: string
    entity_id: string
    metadata: Json
    created_at: Date
  }
  marketplace_settings: {
    id: number
    commission_bps: number
    buyer_fee_bps: number
    buyer_fee_fixed_cents: number
    seller_fee_bps: number
    seller_fee_fixed_cents: number
    min_payout_cents: number
    payout_hold_hours: number
    processor_fee_paid_by: 'seller' | 'platform'
    auction_extension_window_seconds: number
    auction_extension_seconds: number
    auction_max_extensions: number
    default_min_increment_cents: number
    rare_find_min_cents: number
    currency: string
    site_name: string
    policies: Json
    updated_at: Date
    updated_by: string | null
  }
  webhook_events: {
    id: string
    provider: string
    event_id: string
    event_type: string
    payload: Json
    status: 'processed' | 'ignored' | 'rejected'
    created_at: Date
  }
  rate_limits: {
    bucket: string
    window_start: Date
    count: number
  }
}
