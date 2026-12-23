import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import pg from 'pg'

export async function migrate(connectionString = process.env.DATABASE_URL): Promise<string[]> {
  if (!connectionString) throw new Error('DATABASE_URL is not set')
  const pool = new pg.Pool({ connectionString, max: 1 })
  const applied: string[] = []
  try {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`,
    )
    const dir = path.join(process.cwd(), 'migrations')
    const files = (await readdir(dir))
      .filter((name) => name.endsWith('.sql'))
      .sort()
    for (const file of files) {
      const id = file.replace(/\.sql$/, '')
      const existing = await pool.query('SELECT id FROM schema_migrations WHERE id = $1', [id])
      if (existing.rowCount) continue
      const sqlText = await readFile(path.join(dir, file), 'utf8')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(sqlText)
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [id])
        await client.query('COMMIT')
        applied.push(id)
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }
  } finally {
    await pool.end()
  }
  return applied
}
