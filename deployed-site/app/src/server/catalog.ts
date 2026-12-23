import { jsonb  } from './db/client'
import type {DbOrTrx} from './db/client';
import { id } from './util'

type Child = { name: string; slug: string }
type Group = { name: string; slug: string; children: Child[] }
type Attr = {
  key: string
  label: string
  type: 'text' | 'number' | 'select'
  required?: boolean
  options?: string[]
}

export const CATALOG: Group[] = [
  {
    name: 'Sports memorabilia',
    slug: 'sports-memorabilia',
    children: [
      ['Baseball cards', 'baseball-cards'],
      ['Football cards', 'football-cards'],
      ['Basketball cards', 'basketball-cards'],
      ['Hockey cards', 'hockey-cards'],
      ['Soccer cards', 'soccer-cards'],
      ['Autographs', 'autographs'],
      ['Signed jerseys', 'signed-jerseys'],
      ['Game-used equipment', 'game-used-equipment'],
      ['Vintage sports programs', 'vintage-sports-programs'],
      ['Stadium memorabilia', 'stadium-memorabilia'],
      ['Championship memorabilia', 'championship-memorabilia'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Trading card games',
    slug: 'trading-card-games',
    children: [
      ['Magic: The Gathering', 'magic-the-gathering'],
      ['Pokémon', 'pokemon'],
      ['Yu-Gi-Oh!', 'yu-gi-oh'],
      ['One Piece', 'one-piece'],
      ['Other collectible card games', 'other-collectible-card-games'],
      ['Sealed booster boxes', 'sealed-booster-boxes'],
      ['Graded cards', 'graded-cards'],
      ['Vintage singles', 'vintage-singles'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Toys and childhood collectibles',
    slug: 'toys-and-childhood',
    children: [
      ['Beanie Babies', 'beanie-babies'],
      ['Vintage action figures', 'vintage-action-figures'],
      ['LEGO', 'lego'],
      ['Hot Wheels', 'hot-wheels'],
      ['Matchbox', 'matchbox'],
      ['Vintage dolls', 'vintage-dolls'],
      ['Model cars', 'model-cars'],
      ['Vintage board games', 'vintage-board-games'],
      ['Classic toys', 'classic-toys'],
      ['Original packaging', 'original-packaging'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Vintage and retro',
    slug: 'vintage-and-retro',
    children: [
      ['Vintage electronics', 'vintage-electronics'],
      ['Retro gaming consoles', 'retro-gaming-consoles'],
      ['Video games', 'video-games'],
      ['Vintage computers', 'vintage-computers'],
      ['Vinyl records', 'vinyl-records'],
      ['Vintage advertisements', 'vintage-advertisements'],
      ['Movie memorabilia', 'movie-memorabilia'],
      ['Television memorabilia', 'television-memorabilia'],
      ['Music memorabilia', 'music-memorabilia'],
      ['Vintage clothing', 'vintage-clothing'],
      ['Historical merchandise', 'historical-merchandise'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Automotive and transportation',
    slug: 'automotive-and-transportation',
    children: [
      ['Vintage license plates', 'vintage-license-plates'],
      ['Automotive signs', 'automotive-signs'],
      ['Vintage gas station memorabilia', 'vintage-gas-station'],
      ['Automotive badges', 'automotive-badges'],
      ['Original automotive accessories', 'original-automotive-accessories'],
      ['Transportation collectibles', 'transportation-collectibles'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Antiques and historical items',
    slug: 'antiques-and-historical',
    children: [
      ['Antique furniture', 'antique-furniture'],
      ['Historical documents', 'historical-documents'],
      ['Coins', 'coins'],
      ['Currency', 'currency'],
      ['Stamps', 'stamps'],
      ['Vintage photographs', 'vintage-photographs'],
      ['Military collectibles', 'military-collectibles'],
      ['Advertising signs', 'advertising-signs'],
      ['Historical artifacts', 'historical-artifacts'],
      ['Collectible glassware', 'collectible-glassware'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
  {
    name: 'Other collectibles',
    slug: 'other-collectibles',
    children: [
      ['Comic books', 'comic-books'],
      ['Books', 'books'],
      ['Art', 'art'],
      ['Postcards', 'postcards'],
      ['Coins and medals', 'coins-and-medals'],
      ['Limited editions', 'limited-editions'],
      ['Rare collectibles', 'rare-collectibles'],
      ['Miscellaneous memorabilia', 'miscellaneous-memorabilia'],
    ].map(([name, slug]) => ({ name: name, slug: slug })),
  },
]

const CARD_ATTRS: Attr[] = [
  { key: 'player_character', label: 'Player / character', type: 'text' },
  { key: 'set_name', label: 'Set', type: 'text' },
  { key: 'card_year', label: 'Card year', type: 'number' },
  { key: 'card_number', label: 'Card number', type: 'text' },
  { key: 'manufacturer', label: 'Manufacturer', type: 'text' },
  { key: 'grade', label: 'Grade', type: 'text' },
  { key: 'grading_company', label: 'Grading company', type: 'select', options: ['PSA', 'BGS', 'SGC', 'CGC', 'Ungraded', 'Other'] },
  { key: 'language', label: 'Language', type: 'text' },
  { key: 'edition', label: 'Edition', type: 'text' },
  { key: 'rarity', label: 'Rarity', type: 'text' },
]

const PLATE_ATTRS: Attr[] = [
  { key: 'issuing_jurisdiction', label: 'Issuing jurisdiction', type: 'text', required: true },
  { key: 'plate_year', label: 'Year', type: 'number' },
  { key: 'plate_number', label: 'Plate number', type: 'text', required: true },
  { key: 'material', label: 'Material', type: 'text' },
  { key: 'plate_condition', label: 'Plate condition notes', type: 'text' },
  {
    key: 'original_or_reproduction',
    label: 'Original or reproduction',
    type: 'select',
    required: true,
    options: ['Original', 'Reproduction', 'Unknown'],
  },
]

async function upsertCategory(db: DbOrTrx, name: string, slug: string, parentId: string | null, sort: number): Promise<string> {
  const existing = await db.selectFrom('categories').select('id').where('slug', '=', slug).executeTakeFirst()
  if (existing) return existing.id
  const categoryId = id()
  const now = new Date()
  await db
    .insertInto('categories')
    .values({
      id: categoryId,
      parent_id: parentId,
      name,
      slug,
      description: '',
      sort_order: sort,
      active: true,
      created_at: now,
      updated_at: now,
    })
    .execute()
  return categoryId
}

async function upsertAttrs(db: DbOrTrx, categoryId: string, attrs: Attr[]): Promise<void> {
  let sort = 0
  for (const attr of attrs) {
    const existing = await db
      .selectFrom('category_attributes')
      .select('id')
      .where('category_id', '=', categoryId)
      .where('attr_key', '=', attr.key)
      .executeTakeFirst()
    if (existing) continue
    await db
      .insertInto('category_attributes')
      .values({
        id: id(),
        category_id: categoryId,
        attr_key: attr.key,
        label: attr.label,
        field_type: attr.type,
        required: attr.required ?? false,
        options: jsonb(attr.options ?? []),
        sort_order: sort,
      })
      .execute()
    sort += 1
  }
}

/** Reference catalog. Idempotent. This is not demo listing data. */
export async function seedCatalog(db: DbOrTrx): Promise<void> {
  for (const [index, group] of CATALOG.entries()) {
    const parentId = await upsertCategory(db, group.name, group.slug, null, index)
    if (group.slug === 'trading-card-games') await upsertAttrs(db, parentId, CARD_ATTRS)
    for (const [childIndex, child] of group.children.entries()) {
      const childId = await upsertCategory(db, child.name, child.slug, parentId, childIndex)
      if (child.slug === 'vintage-license-plates') await upsertAttrs(db, childId, PLATE_ATTRS)
    }
  }
}

export type CategoryNode = {
  id: string
  name: string
  slug: string
  children: Array<{ id: string; name: string; slug: string }>
}

export async function categoryTree(db: DbOrTrx): Promise<CategoryNode[]> {
  const rows = await db.selectFrom('categories').selectAll().where('active', '=', true).orderBy('sort_order').execute()
  const parents = rows.filter((row) => row.parent_id == null)
  return parents.map((parent) => ({
    id: parent.id,
    name: parent.name,
    slug: parent.slug,
    children: rows
      .filter((row) => row.parent_id === parent.id)
      .map((row) => ({ id: row.id, name: row.name, slug: row.slug })),
  }))
}

export async function attributesForCategory(db: DbOrTrx, categoryId: string): Promise<
  Array<{ key: string; label: string; type: string; required: boolean; options: string[] }>
> {
  const chain: string[] = []
  let current: string | null = categoryId
  while (current) {
    chain.push(current)
    const row: { parent_id: string | null } | undefined = await db
      .selectFrom('categories')
      .select('parent_id')
      .where('id', '=', current)
      .executeTakeFirst()
    current = row?.parent_id ?? null
  }
  const attrs = await db
    .selectFrom('category_attributes')
    .selectAll()
    .where('category_id', 'in', chain)
    .orderBy('sort_order')
    .execute()
  return attrs.map((attr) => ({
    key: attr.attr_key,
    label: attr.label,
    type: attr.field_type,
    required: attr.required,
    options: Array.isArray(attr.options) ? attr.options.filter((item): item is string => typeof item === 'string') : [],
  }))
}
