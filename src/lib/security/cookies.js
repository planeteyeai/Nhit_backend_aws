/**
 * Refresh-token cookie + CSRF origin checks for cookie-authenticated endpoints.
 * Built on Node primitives only (no cookie-parser dependency).
 */
import {
  isProd,
  refreshCookieName,
  refreshCookieSameSite,
  refreshCookieSecure,
  sessionAbsoluteMs,
  trustedOrigins,
} from './config.js'

export function parseCookieHeader(header) {
  const out = Object.create(null)
  const raw = String(header || '')
  if (!raw || raw.length > 8192) return out
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim()
    if (!key || key in out) continue
    let value = part.slice(eq + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    try {
      out[key] = decodeURIComponent(value)
    } catch {
      out[key] = value
    }
  }
  return out
}

export function readRefreshCookie(req) {
  return parseCookieHeader(req.headers?.cookie)[refreshCookieName()] || ''
}

function serialize(name, value, { maxAgeSec }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', `SameSite=${refreshCookieSameSite()}`]
  if (refreshCookieSecure()) parts.push('Secure')
  if (Number.isFinite(maxAgeSec)) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`)
    if (maxAgeSec <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT')
  }
  return parts.join('; ')
}

function appendSetCookie(res, value) {
  const prev = res.getHeader('Set-Cookie')
  if (!prev) res.setHeader('Set-Cookie', value)
  else res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : [prev]), value])
}

/** Cookie lifetime = absolute session cap; the server enforces idle expiry itself. */
export function setRefreshCookie(res, token) {
  appendSetCookie(res, serialize(refreshCookieName(), token, { maxAgeSec: sessionAbsoluteMs() / 1000 }))
}

export function clearRefreshCookie(res) {
  appendSetCookie(res, serialize(refreshCookieName(), '', { maxAgeSec: 0 }))
}

function isLocalDevOrigin(origin) {
  try {
    const { hostname } = new URL(origin)
    return hostname === 'localhost' || hostname === '127.0.0.1'
  } catch {
    return false
  }
}

/**
 * CSRF defence for endpoints that act on the refresh cookie (refresh / logout / change-password):
 * the browser must identify an allow-listed Origin (or Referer). Non-browser clients that send no
 * Origin/Referer and no Sec-Fetch-Site are allowed (they cannot ride a victim's cookies).
 */
export function isTrustedCookieRequest(req) {
  const origin = String(req.headers?.origin || '').trim()
  const fetchSite = String(req.headers?.['sec-fetch-site'] || '').toLowerCase()
  let candidate = origin
  if (!candidate) {
    const referer = String(req.headers?.referer || '').trim()
    if (referer) {
      try {
        candidate = new URL(referer).origin
      } catch {
        return false
      }
    }
  }
  if (!candidate) {
    return fetchSite === '' || fetchSite === 'same-origin' || fetchSite === 'none'
  }
  if (candidate === 'null') return false
  const allowed = trustedOrigins()
  if (allowed.includes(candidate)) return true
  if (!isProd() && isLocalDevOrigin(candidate)) return true
  // Same-origin requests (e.g. reverse-proxied deployments).
  try {
    const host = String(req.headers?.host || '')
    if (host && new URL(candidate).host === host) return true
  } catch {
    /* ignore */
  }
  return false
}
