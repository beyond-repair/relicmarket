import { seedCatalog } from '../src/server/catalog'
import { closeDb, getDb } from '../src/server/db/client'
import { migrate } from '../src/server/db/migrate'
import { ensureDefaultSettings } from '../src/server/settings'

const applied = await migrate()
await seedCatalog(getDb())
await ensureDefaultSettings(getDb())
await closeDb()
console.log(applied.length ? `applied ${applied.join(', ')}` : 'migrations up to date')
console.log('catalog ready')
