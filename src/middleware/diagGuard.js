import crypto from 'crypto'
import { isProduction } from '../lib/envValidate.js'
import { auditLog } from '../lib/security/audit.js'

function tokenMatches(provided, expected) {
  const a = Buffer.from(String(provided || ''), 'utf8')
  const b = Buffer.from(String(expected || ''), 'utf8')
  if (!a.length || a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * Protect /api/diag endpoints.
 * - Token only via the X-Diag-Token header (query strings end up in access logs).
 * - Production: DIAG_TOKEN (≥ 24 chars) required, otherwise the routes do not exist (404).
 * - Development without DIAG_TOKEN: localhost only.
 */
export function diagGuard(req, res, next) {
  const expected = String(process.env.DIAG_TOKEN || '').trim()
  const provided = String(req.headers['x-diag-token'] || '').trim()

  if (isProduction()) {
    if (expected.length >= 24 && tokenMatches(provided, expected)) return next()
    if (provided) auditLog('diag.denied', {}, req, 'warn')
    return res.status(404).json({ ok: false, error: 'Not found' })
  }

  if (expected) {
    if (tokenMatches(provided, expected)) return next()
    return res.status(401).json({ ok: false, error: 'Unauthorized' })
  }

  const ip = String(req.ip || req.socket?.remoteAddress || '')
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return next()
  return res.status(401).json({ ok: false, error: 'Unauthorized' })
}
