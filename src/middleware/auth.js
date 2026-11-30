import jwt from 'jsonwebtoken'
import { pool } from '../config/db.js'
import { isAdminOrBmcRole, normalizeAppRole } from '../lib/roles.js'
import { isAuthConfigBlocked, isJwtSecretConfigured } from '../lib/envValidate.js'
import { ensureUserSessionColumns, sessionMatchesSid } from '../lib/userSession.js'
import { accessTokenTtlSec, jwtAudience, jwtIssuer, userAdminRoles } from '../lib/security/config.js'
import { auditLog } from '../lib/security/audit.js'

/** Only HS256 is ever accepted: blocks `alg: none` and RS/HS algorithm-confusion attacks. */
const ALLOWED_ALGS = ['HS256']
const MAX_TOKEN_LENGTH = 4096
const SID_RE = /^[a-f0-9]{16}$|^[a-f0-9]{48}$/
/** Tokens issued by the previous release (no iss/aud) are honoured only if minted before this boot. */
const BOOT_EPOCH_SEC = Math.floor(Date.now() / 1000)

/** Resolve JWT secret — never falls back to a hardcoded value. */
export function getJwtSecret() {
  if (isAuthConfigBlocked() || !isJwtSecretConfigured()) {
    throw new Error('JWT_SECRET is missing or too weak for production')
  }
  const s = String(process.env.JWT_SECRET || '').trim()
  if (!s) {
    throw new Error('JWT_SECRET is not configured')
  }
  return s
}

/** Access-token lifetime in seconds (JWT_EXPIRES_IN, default 15m, max 60m). */
export function getJwtExpiresIn() {
  return accessTokenTtlSec()
}

/**
 * Sign a short-lived access token. Only non-sensitive identifiers go in the payload;
 * role claims are informational for the UI — the server always re-reads the role from MySQL.
 */
export function signToken(payload) {
  const uid = Number(payload?.uid)
  const claims = {
    uid,
    username: String(payload?.username || ''),
    role: payload?.role,
    user_role: payload?.user_role,
    sid: String(payload?.sid || ''),
    typ: 'access',
  }
  return jwt.sign(claims, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: getJwtExpiresIn(),
    issuer: jwtIssuer(),
    audience: jwtAudience(),
    subject: String(uid),
  })
}

function extractBearer(req) {
  const h = req.headers.authorization
  if (typeof h !== 'string') return ''
  const m = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)$/.exec(h.trim())
  return m ? m[1] : ''
}

function assertClaims(decoded, { legacy }) {
  if (!decoded || typeof decoded !== 'object') throw new jwt.JsonWebTokenError('invalid payload')
  const uid = Number(decoded.uid)
  if (!Number.isSafeInteger(uid) || uid <= 0) throw new jwt.JsonWebTokenError('invalid uid claim')
  if (!SID_RE.test(String(decoded.sid || ''))) throw new jwt.JsonWebTokenError('invalid sid claim')
  if (!Number.isFinite(decoded.exp) || !Number.isFinite(decoded.iat)) {
    throw new jwt.JsonWebTokenError('missing exp/iat')
  }
  if (!legacy) {
    if (decoded.typ !== 'access') throw new jwt.JsonWebTokenError('invalid token type')
    if (String(decoded.sub || '') !== String(uid)) throw new jwt.JsonWebTokenError('subject mismatch')
  }
  return decoded
}

/**
 * Verify signature, algorithm, expiry, issuer, audience and required claims.
 * Throws on any problem (malformed, tampered, expired, wrong alg/iss/aud).
 */
export function verifyAccessToken(token) {
  if (!token || token.length > MAX_TOKEN_LENGTH) throw new jwt.JsonWebTokenError('jwt malformed')
  const secret = getJwtSecret()
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ALLOWED_ALGS,
      issuer: jwtIssuer(),
      audience: jwtAudience(),
      clockTolerance: 5,
    })
    return assertClaims(decoded, { legacy: false })
  } catch (err) {
    // One-release transition: tokens minted before this deploy carry no iss/aud.
    if (!/jwt (issuer|audience) invalid/.test(String(err?.message || ''))) throw err
    const decoded = jwt.verify(token, secret, { algorithms: ALLOWED_ALGS, clockTolerance: 5 })
    if (decoded.iss !== undefined || decoded.aud !== undefined) throw err
    if (!(Number(decoded.iat) < BOOT_EPOCH_SEC)) throw err
    return assertClaims(decoded, { legacy: true })
  }
}

/**
 * Decode the bearer token if present and valid (signature verified). Never overwrites a user
 * already authenticated (with DB role) by the route guard.
 */
export function optionalAuth(req, res, next) {
  if (req.user && req.user.__dbVerified) return next()
  const token = extractBearer(req)
  if (!token) {
    req.user = null
    return next()
  }
  try {
    const d = verifyAccessToken(token)
    req.user = { uid: Number(d.uid), sid: String(d.sid), username: d.username, __dbVerified: false }
  } catch {
    req.user = null
  }
  next()
}

/** Session + authoritative role/status in one query. */
async function loadSessionUser(uid) {
  await ensureUserSessionColumns()
  const [rows] = await pool.query(
    `SELECT uid, username, user_role, user_status, session_id, session_expires_at
     FROM users WHERE uid = ? LIMIT 1`,
    [Number(uid)]
  )
  return rows[0] || null
}

export function requireAuth(req, res, next) {
  if (req.user && req.user.__dbVerified) return next()
  if (isAuthConfigBlocked() || !isJwtSecretConfigured()) {
    return res.status(503).json({
      message: 'Authentication is misconfigured — set a strong JWT_SECRET in the service environment',
    })
  }
  const token = extractBearer(req)
  if (!token) {
    return res.status(401).json({ message: 'Unauthorized' })
  }
  let decoded
  try {
    decoded = verifyAccessToken(token)
  } catch (e) {
    if (String(e?.message || '').includes('JWT_SECRET')) {
      return res.status(503).json({ message: 'Authentication is misconfigured' })
    }
    if (e?.name !== 'TokenExpiredError') {
      auditLog('auth.token.rejected', { reason: String(e?.message || e?.name || 'invalid').slice(0, 80) }, req, 'warn')
    }
    return res.status(401).json({ message: 'Invalid or expired token' })
  }
  Promise.resolve()
    .then(async () => {
      const row = await loadSessionUser(decoded.uid)
      if (!row || String(row.user_status || '').trim() !== 'Active' || !sessionMatchesSid(row, decoded.sid)) {
        return res.status(401).json({
          message: 'Session ended. Please login again.',
          code: 'SESSION_INVALID',
        })
      }
      req.user = {
        uid: Number(row.uid),
        username: row.username,
        user_role: row.user_role,
        role: normalizeAppRole(row.user_role),
        sid: String(decoded.sid),
        exp: decoded.exp,
        __dbVerified: true,
      }
      return next()
    })
    .catch((e) => {
      console.error('[auth] session check failed:', e.code || e.message)
      return res.status(500).json({ message: 'Authorization failed' })
    })
}

/**
 * Load authoritative role/status from MySQL — JWT claims alone must not grant admin.
 * Returns null if user missing / inactive.
 */
export async function loadActiveDbUser(uid) {
  const id = Number(uid || 0)
  if (!id) return null
  const [rows] = await pool.query(
    `SELECT uid, username, user_role, user_status FROM users WHERE uid = ? LIMIT 1`,
    [id]
  )
  const row = rows[0]
  if (!row) return null
  if (String(row.user_status || '').trim() !== 'Active') return null
  return row
}

/** Attach DB role onto req.user (overwrites any JWT role claims). */
export async function attachDbUserRole(req) {
  const row = await loadActiveDbUser(req.user?.uid)
  if (!row) return null
  req.user = {
    ...req.user,
    uid: row.uid,
    username: row.username,
    user_role: row.user_role,
    role: normalizeAppRole(row.user_role),
  }
  return row
}

function roleKey(raw) {
  return String(raw || '').trim().toLowerCase()
}

export function isSuperAdminDbRole(raw) {
  return roleKey(raw) === 'super admin'
}

/** BMC reviewers and Super Admins approve / reject / archive. */
export function isReviewerDbRole(raw) {
  const k = roleKey(raw)
  return k === 'bmc' || k === 'super admin'
}

/** BMS operational roles (Site Engineer, BMC, Super Admin). */
export function isBmsDbRole(raw) {
  return isAdminOrBmcRole(raw)
}

export function isUserAdminDbRole(raw) {
  return userAdminRoles().includes(roleKey(raw))
}

/** Express middleware: authenticated + DB role satisfies `predicate`. */
export function requireDbRole(predicate, label = 'role') {
  return (req, res, next) =>
    requireAuth(req, res, () => {
      if (predicate(req.user?.user_role)) return next()
      auditLog('authz.denied', { required: label, role: req.user?.user_role || null }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    })
}

export const requireReviewer = requireDbRole(isReviewerDbRole, 'reviewer')
export const requireSuperAdmin = requireDbRole(isSuperAdminDbRole, 'super_admin')

/** User administration (default Super Admin only; USER_ADMIN_ROLES may widen it). */
export function requireUserAdmin(req, res, next) {
  return requireDbRole(isUserAdminDbRole, 'user_admin')(req, res, next)
}

/** Kept for pointcloud inspection projects: managers = BMC / Super Admin / Site Engineer (DB role). */
export function isUserManager(user) {
  if (!user) return false
  if (user.__dbVerified) return isAdminOrBmcRole(user.user_role)
  return false
}
