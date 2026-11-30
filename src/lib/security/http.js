/**
 * HTTP-level hardening for the Express app: method allowlist, URL/header sanity, security headers
 * (CSP with frame-ancestors, Permissions-Policy), body-size limits per route class, and
 * production-safe 5xx bodies (no DB errors / stack traces / paths reach the client).
 */
import express from 'express'
import { isProd, trustedOrigins } from './config.js'
import { auditLog } from './audit.js'

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const MAX_URL_LENGTH = 8 * 1024

export function methodAndUrlGuard(req, res, next) {
  if (!ALLOWED_METHODS.has(req.method)) {
    res.setHeader('Allow', [...ALLOWED_METHODS].join(', '))
    return res.status(405).json({ ok: false, error: 'Method not allowed' })
  }
  const url = String(req.originalUrl || req.url || '')
  if (url.length > MAX_URL_LENGTH) {
    return res.status(414).json({ ok: false, error: 'URI too long' })
  }
  // NUL bytes / malformed percent-encoding in the path are never legitimate.
  if (url.includes('\0') || /%00/i.test(url)) {
    auditLog('request.malformed', { reason: 'nul_byte' }, req, 'warn')
    return res.status(400).json({ ok: false, error: 'Bad request' })
  }
  try {
    decodeURIComponent(url.split('?')[0])
  } catch {
    return res.status(400).json({ ok: false, error: 'Bad request' })
  }
  const ct = req.headers['content-type']
  if (ct !== undefined && (typeof ct !== 'string' || ct.length > 256)) {
    return res.status(400).json({ ok: false, error: 'Bad request' })
  }
  return next()
}

function frameAncestors() {
  const list = trustedOrigins()
  return ["'self'", ...list].join(' ')
}

const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()'

/**
 * The API serves JSON, images, PDFs and Potree binaries — never active HTML.
 * CSP is chosen at write time from the response Content-Type:
 *   - images/video  → sandboxed, no script (neutralises SVG/HTML smuggled into uploads)
 *   - PDFs          → only frame-ancestors (keeps the browser PDF viewer working)
 *   - everything else → default-src 'none'
 */
export function securityHeaders(req, res, next) {
  const fa = frameAncestors()
  const strict = `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${fa}`
  const media = `default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors ${fa}; sandbox`
  const pdf = `frame-ancestors ${fa}; base-uri 'none'; form-action 'none'`
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const origWriteHead = res.writeHead
  res.writeHead = function patchedWriteHead(...args) {
    if (!res.getHeader('Content-Security-Policy')) {
      let ct = String(res.getHeader('Content-Type') || '')
      const hdrArg = args.find((a) => a && typeof a === 'object' && !Array.isArray(a))
      if (!ct && hdrArg) {
        const key = Object.keys(hdrArg).find((k) => k.toLowerCase() === 'content-type')
        if (key) ct = String(hdrArg[key])
      }
      let policy = strict
      if (/application\/pdf/i.test(ct)) policy = pdf
      else if (/^(image|video|audio)\//i.test(ct)) policy = media
      try {
        res.setHeader('Content-Security-Policy', policy)
      } catch {
        /* headers already sent */
      }
    }
    return origWriteHead.apply(this, args)
  }
  next()
}

/** HSTS only on HTTPS responses in production (and not if HSTS_ENABLED=0). */
export function hsts(req, res, next) {
  if (isProd() && process.env.HSTS_ENABLED !== '0' && req.secure) {
    const maxAge = Number(process.env.HSTS_MAX_AGE || 15552000) // 180 days
    res.setHeader('Strict-Transport-Security', `max-age=${maxAge}; includeSubDomains`)
  }
  next()
}

const SAFE_5XX_PREFIX = /^(Failed to|Could not|Login failed|Session refresh failed|Authorization failed|Authentication is misconfigured|Object storage is not configured|Service temporarily unavailable|Database unavailable|Internal server error|Server error|Upload failed)/i
const INTERNAL_HINT = /(ER_[A-Z_]+|SQL|sql|SELECT |INSERT |UPDATE |DELETE |ECONN|ETIMEDOUT|ENOTFOUND|ENOENT|EACCES|\/(app|home|usr|var|tmp)\/|[A-Z]:\\|at .+:\d+:\d+|Cannot read|undefined|null|TypeError|ReferenceError|column|table|Unknown|Duplicate|syntax)/

function scrubBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body
  const out = { ...body }
  for (const key of ['message', 'error', 'detail', 'details', 'stack', 'sql', 'sqlMessage', 'code']) {
    if (!(key in out)) continue
    const v = out[key]
    if (key === 'stack' || key === 'sql' || key === 'sqlMessage' || key === 'detail' || key === 'details') {
      delete out[key]
      continue
    }
    if (key === 'code') {
      if (typeof v === 'string' && /^(ER_|E[A-Z]{3,})/.test(v)) delete out[key]
      continue
    }
    if (typeof v !== 'string' || INTERNAL_HINT.test(v) || !SAFE_5XX_PREFIX.test(v)) {
      out[key] = 'Internal server error'
    }
  }
  if (!('message' in out) && !('error' in out)) out.message = 'Internal server error'
  return out
}

/**
 * Production: rewrite 5xx JSON bodies so raw `e.message` (SQL errors, file paths, stack text)
 * never reaches clients. The original is still logged server-side by the handler.
 */
export function productionErrorScrubber(req, res, next) {
  if (!isProd()) return next()
  const origJson = res.json.bind(res)
  res.json = (body) => {
    if (res.statusCode >= 500) return origJson(scrubBody(body))
    return origJson(body)
  }
  next()
}

/** Large JSON bodies are only accepted where the product needs them. */
const LARGE_JSON_ROUTES = [
  /^\/(api\/)?point-cloud-data(\/|$)/,
  /^\/(api\/)?bridges\/\d+\/point-cloud-data(\/|$)/,
  /^\/(api\/)?thermal\/generate$/,
]

export function bodyParsers() {
  const small = String(process.env.API_JSON_LIMIT || '5mb')
  const large = String(process.env.API_JSON_LIMIT_LARGE || '64mb')
  const jsonSmall = express.json({ limit: small, strict: true })
  const jsonLarge = express.json({ limit: large, strict: true })
  const formSmall = express.urlencoded({ extended: true, limit: small, parameterLimit: 1000 })
  return [
    (req, res, next) => {
      const p = req.path || ''
      const isLarge = LARGE_JSON_ROUTES.some((re) => re.test(p))
      return (isLarge ? jsonLarge : jsonSmall)(req, res, next)
    },
    formSmall,
  ]
}
