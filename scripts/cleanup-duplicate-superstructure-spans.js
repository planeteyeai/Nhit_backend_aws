/**
 * Finds duplicate, empty superstructure span rows (e.g. an auto-created "Span 1" next to an
 * existing "SP01") and marks them In-Active (same soft-delete the app uses).
 *
 * Usage (from Backend/Nhit_backend_aws):
 *   node scripts/cleanup-duplicate-superstructure-spans.js            # dry run, nothing changed
 *   node scripts/cleanup-duplicate-superstructure-spans.js --apply    # soft-delete duplicates
 *
 * A row is removed only if ALL are true:
 *   - another Active row in the same inspection has the same span identity (SP01 = Span 1 = Span-1)
 *   - it has a higher superstructure_id than that other row (the newer one is the duplicate)
 *   - it holds no data besides name/status/audit columns
 */
import dotenv from 'dotenv'
import { pool, closePool } from '../src/config/db.js'

dotenv.config()

const APPLY = process.argv.includes('--apply')

const META_COLUMNS = new Set([
  'superstructure_id',
  'bridge_inspection_id',
  'name_of_span',
  'superstructure_name',
  'status',
  'created_by',
  'created_on',
  'updated_by',
  'updated_on',
])

function identityKey(name) {
  const raw = String(name || '').trim()
  if (!raw) return ''
  const m = raw.match(/^(?:span|sp)[\s_\-]*0*(\d+)$/i)
  return m ? `span:${Number(m[1])}` : raw.toLowerCase()
}

function isEmptyValue(v) {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === '' || v.trim() === '0'
  if (typeof v === 'number') return v === 0
  if (v instanceof Date) return false
  return false
}

function hasData(row) {
  return Object.entries(row).some(([k, v]) => !META_COLUMNS.has(k) && !isEmptyValue(v))
}

async function main() {
  const [rows] = await pool.query(
    `SELECT * FROM superstructure
     WHERE (status IS NULL OR status = 'Active')
     ORDER BY bridge_inspection_id ASC, superstructure_id ASC`,
  )

  const byInspection = new Map()
  for (const row of rows) {
    const list = byInspection.get(row.bridge_inspection_id) || []
    list.push(row)
    byInspection.set(row.bridge_inspection_id, list)
  }

  const duplicates = []
  for (const [inspectionId, list] of byInspection) {
    const seen = new Map()
    for (const row of list) {
      const key = identityKey(row.name_of_span || row.superstructure_name)
      if (!key) continue
      if (!seen.has(key)) {
        seen.set(key, row)
        continue
      }
      const keeper = seen.get(key)
      if (!hasData(row)) {
        duplicates.push({
          inspectionId,
          id: row.superstructure_id,
          name: row.name_of_span || row.superstructure_name,
          keepId: keeper.superstructure_id,
          keepName: keeper.name_of_span || keeper.superstructure_name,
        })
      } else {
        console.log(
          `SKIP (has data) inspection ${inspectionId}: id ${row.superstructure_id} "${row.name_of_span}" duplicates id ${keeper.superstructure_id}`,
        )
      }
    }
  }

  if (!duplicates.length) {
    console.log('No duplicate empty superstructure spans found.')
    return
  }

  console.log(`${APPLY ? 'Removing' : 'Would remove'} ${duplicates.length} duplicate row(s):`)
  console.table(duplicates)

  if (!APPLY) {
    console.log('Dry run only. Re-run with --apply to mark these In-Active.')
    return
  }

  const ids = duplicates.map((d) => d.id)
  const [result] = await pool.query(
    `UPDATE superstructure SET status = 'In-Active' WHERE superstructure_id IN (?)`,
    [ids],
  )
  console.log(`Marked ${result.affectedRows} row(s) In-Active.`)
}

main()
  .catch((e) => {
    console.error('Cleanup failed:', e.message)
    process.exitCode = 1
  })
  .finally(() => closePool())
