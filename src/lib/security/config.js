/**
 * Central security settings (all overridable by environment variables).
 * No secret values live here.
 */

export function isProd() {
  return String(process.env.NODE_ENV || '').toLowerCase() === 'production'
}

/** Parse "15m", "30m", "12h", "7d", "45s" or plain seconds into milliseconds. */
export function durationMs(raw, fallbackMs) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return fallbackMs
  const m = /^(\d+)\s*([smhd])?$/.exec(s)
  if (!m) return fallbackMs
  const n = Number(m[1])
  const unit = m[2] || 's'
  const mult = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit]
  const ms = n * mult
  return Number.isFinite(ms) && ms > 0 ? ms : fallbackMs
}

/** Short-lived access token (JWT). Default 15 minutes, capped at 60 minutes. */
export function accessTokenTtlSec() {
  const ms = durationMs(process.env.JWT_EXPIRES_IN, 15 * 60_000)
  return Math.max(60, Math.min(Math.floor(ms / 1000), 60 * 60))
}

/** Idle timeout: a session with no refresh for this long ends (sliding). Default 30 minutes. */
export function sessionIdleMs() {
  return durationMs(process.env.SESSION_IDLE_TIMEOUT, 30 * 60_000)
}

/** Absolute session lifetime regardless of activity. Default 12 hours. */
export function sessionAbsoluteMs() {
  return durationMs(process.env.SESSION_ABSOLUTE_TIMEOUT, 12 * 3_600_000)
}

/** Window in which a just-rotated refresh token is accepted again (parallel tabs). */
export function refreshReuseGraceMs() {
  return durationMs(process.env.REFRESH_REUSE_GRACE, 30_000)
}

export function jwtIssuer() {
  return String(process.env.JWT_ISSUER || 'nhit-bms-api').trim()
}

export function jwtAudience() {
  return String(process.env.JWT_AUDIENCE || 'nhit-bms-web').trim()
}

export function refreshCookieSecure() {
  if (process.env.REFRESH_COOKIE_SECURE === '0') return false
  if (process.env.REFRESH_COOKIE_SECURE === '1') return true
  return isProd()
}

/** SameSite for the refresh cookie: None (cross-site frontend) | Lax | Strict. */
export function refreshCookieSameSite() {
  const raw = String(process.env.REFRESH_COOKIE_SAMESITE || '').trim().toLowerCase()
  if (raw === 'strict') return 'Strict'
  if (raw === 'lax') return 'Lax'
  if (raw === 'none') return refreshCookieSecure() ? 'None' : 'Lax'
  return isProd() && refreshCookieSecure() ? 'None' : 'Lax'
}

/** `__Host-` prefix = Secure + Path=/ + no Domain (browser-enforced). */
export function refreshCookieName() {
  const custom = String(process.env.REFRESH_COOKIE_NAME || '').trim()
  if (custom) return custom
  return refreshCookieSecure() ? '__Host-bms_rt' : 'bms_rt'
}

/** Explicit browser origins trusted for CORS, CSRF origin checks and frame-ancestors. */
export function trustedOrigins() {
  const list = [
    ...String(process.env.CORS_ORIGIN || '').split(','),
    ...String(process.env.POINTCLOUD_VIEWER_ORIGINS || '').split(','),
  ]
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .filter((o) => {
      try {
        const u = new URL(o)
        return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === o
      } catch {
        return false
      }
    })
  return [...new Set(list)]
}

/** DB roles allowed to administer user accounts. Default: Super Admin only. */
export function userAdminRoles() {
  const raw = String(process.env.USER_ADMIN_ROLES || 'Super Admin')
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

export function passwordMinLength() {
  const n = Number(process.env.PASSWORD_MIN_LENGTH || 10)
  return Number.isFinite(n) ? Math.max(8, Math.min(n, 64)) : 10
}

export function bcryptRounds() {
  const n = Number(process.env.BCRYPT_ROUNDS || 12)
  return Number.isFinite(n) ? Math.max(10, Math.min(n, 14)) : 12
}
