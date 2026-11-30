import fs from 'fs'
import mysql from 'mysql2/promise'
import dotenv from 'dotenv'

dotenv.config()

const port = Number(process.env.MYSQL_PORT || 3306)
const useSsl = process.env.MYSQL_SSL === '1' || process.env.MYSQL_SSL === 'true'
const rejectUnauthorized = !['0', 'false'].includes(
  String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || '').toLowerCase()
)

const poolConfig = {
  host: process.env.MYSQL_HOST,
  port,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  waitForConnections: true,
  connectionLimit: Math.max(2, Math.min(Number(process.env.MYSQL_POOL_SIZE || 8), 50)),
  // Bounded wait queue: under overload fail fast instead of growing memory without limit.
  queueLimit: Math.max(0, Number(process.env.MYSQL_QUEUE_LIMIT || 500)),
  // Never allow stacked statements ("; DROP ...") even if a query were ever built unsafely.
  multipleStatements: false,
  enableKeepAlive: true,
  // Railway / proxy idle sockets drop; delay before TCP keepalive probes.
  keepAliveInitialDelay: 10_000,
  // Recycle idle connections before the proxy kills them.
  idleTimeout: 60_000,
  maxIdle: 4,
  connectTimeout: 20_000,
}

/** Optional CA bundle (e.g. AWS RDS global-bundle.pem) so certificate verification can stay on. */
function loadCa() {
  const raw = String(process.env.MYSQL_SSL_CA || '').trim()
  if (!raw) return undefined
  if (raw.includes('-----BEGIN CERTIFICATE-----')) return raw.replace(/\\n/g, '\n')
  try {
    return fs.readFileSync(raw, 'utf8')
  } catch (e) {
    console.warn('[db] MYSQL_SSL_CA could not be read:', e.code || 'error')
    return undefined
  }
}

if (useSsl) {
  const ca = loadCa()
  poolConfig.ssl = ca ? { rejectUnauthorized, ca } : { rejectUnauthorized }
}

export const pool = mysql.createPool(poolConfig)

const TRANSIENT = new Set(['ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED'])

function isTransientDbError(err) {
  const code = String(err?.code || err?.errno || '')
  return TRANSIENT.has(code) || /ECONNRESET|connection lost|server closed/i.test(String(err?.message || ''))
}

/** Run a pool query with one reconnect retry on Railway proxy resets. */
export async function queryWithRetry(sql, params = [], { retries = 1 } = {}) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await pool.query(sql, params)
    } catch (err) {
      lastErr = err
      if (attempt >= retries || !isTransientDbError(err)) throw err
      console.warn(`[db] transient ${err.code || err.message} — retry ${attempt + 1}`)
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)))
    }
  }
  throw lastErr
}

export async function pingDatabase() {
  const conn = await pool.getConnection()
  try {
    await conn.ping()
    const [rows] = await conn.query('SELECT DATABASE() AS db, VERSION() AS version')
    return { ok: true, info: rows[0] }
  } finally {
    conn.release()
  }
}

/** Drain the pool on shutdown (SIGTERM). */
export async function closePool() {
  try {
    await pool.end()
  } catch {
    /* already closed */
  }
}
