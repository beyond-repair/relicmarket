import { register  } from '../src/server/auth'
import type {Actor} from '../src/server/auth';
import type { Db } from '../src/server/db/client'
import { stageUploadRecord } from '../src/server/listings'
import { id } from '../src/server/util'

let seq = 0

export async function makeUser(db: Db, accountType: 'buyer' | 'seller', shopName?: string): Promise<Actor> {
  seq += 1
  const { actor } = await register(db, {
    email: `${accountType}${seq}-${id().slice(0, 6)}@example.com`,
    password: 'correct-horse-battery',
    displayName: `${accountType} ${seq}`,
    accountType,
    shopName: accountType === 'seller' ? (shopName ?? `Shop ${seq}`) : undefined,
  })
  return actor
}

export async function stageImage(db: Db, userId: string): Promise<string> {
  const key = `public/staging/${userId}/${id()}.png`
  await stageUploadRecord(db, {
    userId,
    key,
    kind: 'image',
    contentType: 'image/png',
    byteSize: 68,
    filename: 'photo.png',
  })
  return key
}

export async function categoryId(db: Db, slug: string): Promise<string> {
  const row = await db.selectFrom('categories').select('id').where('slug', '=', slug).executeTakeFirstOrThrow()
  return row.id
}
