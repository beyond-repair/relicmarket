export const DEFAULT_POLICIES = {
  counterfeit:
    'Counterfeit, forged, and knowingly misrepresented items are prohibited. A seller description is not authentication. Third-party grades and certifications must identify the company and certificate number. RelicMarket does not automatically declare an item authentic.',
  stolen:
    'Stolen property is prohibited. RelicMarket may remove a listing and hold related payouts when a report or legal request indicates an item is stolen.',
  fraud:
    'Shill bidding, fake offers, undisclosed reproductions sold as originals, and payment fraud are prohibited. Auction winners are chosen only by the server.',
  prohibited:
    'Weapons that cannot legally ship, items that violate sanctions, human remains, and listings that exist only to launder payment are prohibited. Reproductions must be labeled as reproductions.',
} as const

export type PolicyKey = keyof typeof DEFAULT_POLICIES
