import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { bcryptRounds, passwordMinLength } from './security/config.js'

/** bcrypt only uses the first 72 bytes — longer input would be silently truncated. */
const MAX_PASSWORD_BYTES = 72

/** Small built-in deny-list of very common passwords (case-insensitive). */
const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password12', 'password123', 'password@123', 'passw0rd', 'p@ssw0rd', 'p@ssword123',
  '1234567890', '12345678910', '0123456789', 'qwerty123', 'qwertyuiop', 'qwerty@123', 'iloveyou123',
  'admin12345', 'admin@1234', 'admin@123', 'administrator', 'welcome123', 'welcome@123', 'letmein123',
  'changeme123', 'abcd@1234', 'abc@12345', 'india@123', 'india12345', 'nhit@1234', 'nhit@12345', 'bms@12345',
  'superadmin', 'superadmin1', 'superadmin123', 'test@12345', 'test123456', '11111111111', 'aaaaaaaaaa',
])

export function md5Hex(str) {
  return crypto.createHash('md5').update(String(str), 'utf8').digest('hex')
}

/**
 * Policy for NEW passwords (existing passwords keep working).
 * Length ≥ PASSWORD_MIN_LENGTH (default 10), ≤ 72 bytes, at least one letter and one digit,
 * not a common password, not the username, not one repeated character.
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function assertPasswordPolicy(plain, { username } = {}) {
  const p = String(plain ?? '')
  const min = passwordMinLength()
  if (!p.trim()) return { ok: false, message: 'Password is required' }
  if (p !== p.trim()) return { ok: false, message: 'Password must not start or end with spaces' }
  if (p.length < min) {
    return { ok: false, message: `Password must be at least ${min} characters` }
  }
  if (Buffer.byteLength(p, 'utf8') > MAX_PASSWORD_BYTES) {
    return { ok: false, message: `Password must be at most ${MAX_PASSWORD_BYTES} bytes` }
  }
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) {
    return { ok: false, message: 'Password must contain at least one letter and one number' }
  }
  if (/^(.)\1+$/.test(p) || COMMON_PASSWORDS.has(p.toLowerCase())) {
    return { ok: false, message: 'Password is too common — choose a less predictable password' }
  }
  const u = String(username || '').trim().toLowerCase()
  if (u && p.toLowerCase().includes(u) && u.length >= 3) {
    return { ok: false, message: 'Password must not contain the username' }
  }
  return { ok: true }
}

function isBcryptHash(stored) {
  const s = String(stored || '')
  return s.startsWith('$2a$') || s.startsWith('$2b$') || s.startsWith('$2y$')
}

function bcryptCost(stored) {
  const m = /^\$2[aby]\$(\d{2})\$/.exec(String(stored || ''))
  return m ? Number(m[1]) : 0
}

/** Hash a new password with bcrypt (cost BCRYPT_ROUNDS, default 12). */
export async function hashPassword(plain) {
  return bcrypt.hash(String(plain), bcryptRounds())
}

/** Pre-computed hash used to spend the same bcrypt time when a username does not exist. */
let dummyHashPromise = null
function dummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(16).toString('hex'), bcryptRounds())
  }
  return dummyHashPromise
}

/** Equalise timing for unknown users (blunts username enumeration by response time). */
export async function burnPasswordCheck(plain) {
  try {
    await bcrypt.compare(String(plain || ''), await dummyHash())
  } catch {
    /* ignore */
  }
  return false
}

/**
 * Verify password. Supports bcrypt (current) and legacy unsalted MD5 hex (upgraded on login).
 * Plaintext stored passwords are rejected.
 */
export async function verifyPassword(stored, plain) {
  if (!stored || !plain) return false
  const s = String(stored).trim()
  // Legacy behaviour: login has always trimmed the submitted password.
  const p = String(plain).trim()
  if (isBcryptHash(s)) {
    try {
      return await bcrypt.compare(p, s)
    } catch {
      return false
    }
  }
  if (/^[a-f0-9]{32}$/i.test(s)) {
    const a = Buffer.from(s.toLowerCase(), 'utf8')
    const b = Buffer.from(md5Hex(p), 'utf8')
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }
  return false
}

/** Upgrade legacy MD5 hashes and low-cost bcrypt hashes after a successful login. */
export async function needsPasswordUpgrade(stored) {
  const s = String(stored || '').trim()
  if (!s) return false
  if (isBcryptHash(s)) return bcryptCost(s) < bcryptRounds()
  return /^[a-f0-9]{32}$/i.test(s)
}

/** Warm the dummy hash at startup so the first unknown-user login is not faster. */
export function warmPasswordHashing() {
  dummyHash().catch(() => {})
}
