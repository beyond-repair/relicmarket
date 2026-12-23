-- Stripe test-mode payments and payouts. Append-only; 0001_init is unchanged.
-- Connect onboarding detail flag. stripe_account_id / charges / payouts enabled already exist.
ALTER TABLE seller_profiles ADD COLUMN IF NOT EXISTS stripe_details_submitted boolean NOT NULL DEFAULT false;

-- The open Stripe Checkout Session for an unpaid order, reused when the buyer retries.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_checkout_session_id text;

-- Provider references for a captured payment. provider_ref keeps the confirming event id.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_payment_intent_id text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_charge_id text;
-- Destination charges move the seller share to the connected account at charge time.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS destination_account_id text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS destination_transfer_id text;

-- 'destination_charge': seller share already sits in the seller's connected account (paid at charge time).
-- 'separate_transfer': platform holds the funds and transfers after the hold period.
-- NULL: legacy rows and local settlement.
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS settlement_method text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS destination_account_id text;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS failure_reason text;
ALTER TABLE payouts DROP CONSTRAINT IF EXISTS payouts_settlement_method_check;
ALTER TABLE payouts ADD CONSTRAINT payouts_settlement_method_check
  CHECK (settlement_method IS NULL OR settlement_method IN ('destination_charge', 'separate_transfer'));
