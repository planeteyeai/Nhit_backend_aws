/**
 * Server-side sessions + rotating refresh tokens (single active session per user).
 *
 * Storage re-uses the existing `users.session_id` VARCHAR(64) and `users.session_expires_at`
 * columns, so no schema migration is required.
 *
 *   v2 record (62 chars): v2.<family:16 hex>.<startedAt:8 base36>.<currentHash:16 hex>.<previousHash:16 hex>
 *   legacy record       : 48 hex chars (sessions created before this release; still honoured until
 *                         they expire, then upgraded on the next refresh).
 *
 * Refresh token (HttpOnly cookie only, never returned in JSON): <uid>.<family>.<secret:43 base64url>
 * Only a truncated SHA-256 of the secret is stored. The access-token JWT carries `sid = family`.
 *
 * Rotation: every refresh issues a new secret; the previous hash is kept for a short grace window
 * (parallel tabs). Presenting an older secret outside that window = refresh-token reuse → the whole
 * session family is revoked.
 */
import crypto from 'crypto'
import { pool } from '../config/db.js'
import { refreshReuseGraceMs, sessionAbsoluteMs, sessionIdleMs } from './security/config.js'

let columnsReady = false
const ZERO_HASH = '0000000000000000'
const FAMILY_RE = /^[a-f0-9]{16}$/
const LEGACY_RE = /^[a-f0-9]{48}$/

export async function ensureUserSessionColumns(db = pool) {
  if (columnsReady) return
  const [cols] = await db.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`
  )
  const colSet = new Set((cols || []).map((r) => String(r.COLUMN_NAME || '').toLowerCase()))
  const addIfMissing = async (name, ddl) => {
    if (colSet.has(name.toLowerCase())) return
    await db.query(`ALTER TABLE users ADD COLUMN ${ddl}`)
    colSet.add(name.toLowerCase())
  }
  await addIfMissing('session_id', 'session_id VARCHAR(64) NULL')
  await addIfMissing('session_expires_at', 'session_expires_at DATETIME NULL')
  columnsReady = true
}

export function hashSecret(secret) {
  return crypto.createHash('sha256').update(String(secret), 'utf8').digest('hex').slice(0, 16)
}

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8')
  const y = Buffer.from(String(b || ''), 'utf8')
  if (x.length !== y.length || x.length === 0) return false
  return crypto.timingSafeEqual(x, y)
}

export function newSessionId() {
  return crypto.randomBytes(8).toString('hex')
}

function newSecret() {
  return crypto.randomBytes(32).toString('base64url')
}

function encodeStart(ms) {
  return Math.floor(ms / 1000).toString(36).padStart(8, '0').slice(-8)
}

function buildRecord(family, startedAtMs, currentHash, previousHash = ZERO_HASH) {
  return `v2.${family}.${encodeStart(startedAtMs)}.${currentHash}.${previousHash}`
}

/** @returns {{ v2: true, family: string, startedAtMs: number, current: string, previous: string } | { legacy: true, sid: string } | null} */
export function parseSessionRecord(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  if (s.startsWith('v2.')) {
    const parts = s.split('.')
    if (parts.length !== 5) return null
    const [, family, start36, current, previous] = parts
    if (!FAMILY_RE.test(family) || !/^[a-f0-9]{16}$/.test(current) || !/^[a-f0-9]{16}$/.test(previous)) return null
    const startedAtMs = parseInt(start36, 36) * 1000
    if (!Number.isFinite(startedAtMs)) return null
    return { v2: true, family, startedAtMs, current, previous }
  }
  if (LEGACY_RE.test(s)) return { legacy: true, sid: s }
  return null
}

/** Parse "<uid>.<family>.<secret>" from the cookie. */
export function parseRefreshToken(token) {
  const s = String(token || '').trim()
  if (!s || s.length > 200) return null
  const m = /^(\d{1,10})\.([a-f0-9]{16})\.([A-Za-z0-9_-]{43})$/.exec(s)
  if (!m) return null
  const uid = Number(m[1])
  if (!Number.isSafeInteger(uid) || uid <= 0) return null
  return { uid, family: m[2], secret: m[3] }
}

function idleExpiry(from = Date.now()) {
  return new Date(from + sessionIdleMs())
}

export async function getUserSessionRow(uid) {
  await ensureUserSessionColumns()
  const id = Number(uid || 0)
  if (!id) return null
  const [rows] = await pool.query(
    `SELECT uid, session_id, session_expires_at
     FROM users WHERE uid = ? LIMIT 1`,
    [id]
  )
  return rows[0] || null
}

function absoluteExpired(rec, now) {
  return Boolean(rec?.v2) && now - rec.startedAtMs > sessionAbsoluteMs()
}

export function isSessionActive(row, now = new Date()) {
  const rec = parseSessionRecord(row?.session_id)
  if (!rec) return false
  const exp = row?.session_expires_at ? new Date(row.session_expires_at) : null
  if (!exp || Number.isNaN(exp.getTime())) return false
  if (exp.getTime() <= now.getTime()) return false
  if (absoluteExpired(rec, now.getTime())) return false
  return true
}

/** True when the JWT `sid` belongs to the user's currently active session. */
export function sessionMatchesSid(row, sid, now = new Date()) {
  const s = String(sid || '').trim()
  if (!s || !isSessionActive(row, now)) return false
  const rec = parseSessionRecord(row.session_id)
  if (rec?.v2) return safeEqualHex(rec.family, s)
  if (rec?.legacy) return safeEqualHex(rec.sid, s)
  return false
}

/**
 * Start a brand-new session family (login, password change). Ends any other session.
 * @returns {Promise<{ sessionId: string, refreshToken: string, expiresAt: Date }>}
 */
export async function startUserSession(uid) {
  await ensureUserSessionColumns()
  const id = Number(uid)
  const family = newSessionId()
  const secret = newSecret()
  const now = Date.now()
  const record = buildRecord(family, now, hashSecret(secret))
  const expiresAt = idleExpiry(now)
  await pool.query(`UPDATE users SET session_id = ?, session_expires_at = ? WHERE uid = ?`, [record, expiresAt, id])
  return { sessionId: family, refreshToken: `${id}.${family}.${secret}`, expiresAt }
}

/**
 * Rotate a refresh token.
 * @returns {Promise<
 *   | { status: 'ok', uid: number, sessionId: string, refreshToken: string, expiresAt: Date }
 *   | { status: 'grace', uid: number, sessionId: string }
 *   | { status: 'reuse', uid: number, sessionId: string }
 *   | { status: 'expired' | 'invalid', uid?: number }
 * >}
 */
export async function rotateRefreshToken(rawToken) {
  const parsed = parseRefreshToken(rawToken)
  if (!parsed) return { status: 'invalid' }
  const row = await getUserSessionRow(parsed.uid)
  if (!row) return { status: 'invalid' }
  const rec = parseSessionRecord(row.session_id)
  if (!rec?.v2 || !safeEqualHex(rec.family, parsed.family)) {
    // Family no longer active (logged out, replaced by a newer login, or revoked).
    return { status: 'invalid', uid: parsed.uid }
  }
  const now = Date.now()
  if (!isSessionActive(row, new Date(now))) return { status: 'expired', uid: parsed.uid }

  const presented = hashSecret(parsed.secret)
  if (safeEqualHex(rec.current, presented)) {
    const secret = newSecret()
    const next = buildRecord(rec.family, rec.startedAtMs, hashSecret(secret), rec.current)
    const expiresAt = idleExpiry(now)
    const [r] = await pool.query(
      `UPDATE users SET session_id = ?, session_expires_at = ? WHERE uid = ? AND session_id = ?`,
      [next, expiresAt, parsed.uid, row.session_id]
    )
    if (Number(r?.affectedRows || 0) === 1) {
      return {
        status: 'ok',
        uid: parsed.uid,
        sessionId: rec.family,
        refreshToken: `${parsed.uid}.${rec.family}.${secret}`,
        expiresAt,
      }
    }
    // Lost a race with a parallel refresh of the same token → treat like the grace path below.
    const again = parseSessionRecord((await getUserSessionRow(parsed.uid))?.session_id)
    if (again?.v2 && again.family === rec.family && safeEqualHex(again.previous, presented)) {
      return { status: 'grace', uid: parsed.uid, sessionId: rec.family }
    }
    return { status: 'invalid', uid: parsed.uid }
  }

  if (rec.previous !== ZERO_HASH && safeEqualHex(rec.previous, presented)) {
    const lastRotationMs = new Date(row.session_expires_at).getTime() - sessionIdleMs()
    if (now - lastRotationMs <= refreshReuseGraceMs()) {
      return { status: 'grace', uid: parsed.uid, sessionId: rec.family }
    }
  }

  // An old (already rotated) or forged secret for the live family → assume theft, revoke family.
  await revokeSessionFamily(parsed.uid, rec.family)
  return { status: 'reuse', uid: parsed.uid, sessionId: rec.family }
}

/**
 * Upgrade a pre-v2 session (bearer-only refresh) to a cookie-bound v2 family.
 * Only valid while the legacy session is still active and matches the JWT sid.
 */
export async function upgradeLegacySession(uid, legacySid) {
  const row = await getUserSessionRow(uid)
  const rec = parseSessionRecord(row?.session_id)
  if (!rec?.legacy || !sessionMatchesSid(row, legacySid)) return null
  return startUserSession(uid)
}

export async function revokeSessionFamily(uid, family) {
  await ensureUserSessionColumns()
  const id = Number(uid || 0)
  if (!id || !FAMILY_RE.test(String(family || ''))) return
  await pool.query(
    `UPDATE users SET session_id = NULL, session_expires_at = NULL WHERE uid = ? AND session_id LIKE ?`,
    [id, `v2.${family}.%`]
  )
}

/**
 * End a session. With a sid, only that session (v2 family or legacy id) is cleared;
 * without one, every session of the user is cleared (password reset, deactivation).
 */
export async function clearUserSession(uid, sessionId = null) {
  await ensureUserSessionColumns()
  const id = Number(uid || 0)
  if (!id) return
  const sid = String(sessionId || '').trim()
  if (sid) {
    if (FAMILY_RE.test(sid)) return revokeSessionFamily(id, sid)
    await pool.query(
      `UPDATE users SET session_id = NULL, session_expires_at = NULL WHERE uid = ? AND session_id = ?`,
      [id, sid]
    )
    return
  }
  await pool.query(`UPDATE users SET session_id = NULL, session_expires_at = NULL WHERE uid = ?`, [id])
}

/** Legacy sliding refresh (bearer-only sessions created before v2). */
export async function touchUserSession(uid, sessionId) {
  await ensureUserSessionColumns()
  const sid = String(sessionId || '').trim()
  const id = Number(uid || 0)
  if (!id || !LEGACY_RE.test(sid)) return false
  const [r] = await pool.query(
    `UPDATE users SET session_expires_at = ? WHERE uid = ? AND session_id = ?`,
    [idleExpiry(), id, sid]
  )
  return Number(r?.affectedRows || 0) > 0
}

/** Returns true when JWT sid matches the active DB session. */
export async function assertJwtSessionMatchesDb(user) {
  const uid = Number(user?.uid || 0)
  const sid = String(user?.sid || '').trim()
  if (!uid || !sid) return false
  const row = await getUserSessionRow(uid)
  return sessionMatchesSid(row, sid)
}

/** Back-compat helper kept for scripts. */
export function sessionExpiryDate(from = new Date()) {
  return idleExpiry(from.getTime())
}
