/**
 * Security audit log — one JSON line per event.
 *
 * Writes to stdout (CloudWatch on ECS). Optionally also appends to SECURITY_LOG_FILE with
 * size-based rotation (SECURITY_LOG_MAX_BYTES, SECURITY_LOG_KEEP). Files are created 0600.
 *
 * Never pass passwords, JWTs, refresh tokens, cookies or secrets: `redact()` strips any key that
 * looks sensitive as a second line of defence, and long opaque strings are truncated.
 */
import fs from 'fs'

const SENSITIVE_KEY = /pass(word)?|pwd|token|secret|authorization|cookie|jwt|refresh|api[_-]?key|credential|signature/i
const MAX_STRING = 300

function clientIpOf(req) {
  const ip = String(req?.ip || req?.socket?.remoteAddress || '').trim()
  return ip || 'unknown'
}

export function redact(value, depth = 0) {
  if (value == null) return value
  if (depth > 4) return '[depth]'
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (value instanceof Error) return { name: value.name, code: value.code, message: redact(value.message, depth + 1) }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1))
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)
    }
    return out
  }
  return String(value)
}

/** Minimal, non-sensitive request context for audit entries. */
export function requestContext(req) {
  if (!req) return {}
  return {
    ip: clientIpOf(req),
    method: req.method,
    path: String(req.originalUrl || req.url || '').split('?')[0].slice(0, 200),
    uid: req.user?.uid ?? null,
    ua: String(req.headers?.['user-agent'] || '').slice(0, 160),
  }
}

let fileWrites = 0

function rotateIfNeeded(file) {
  const max = Number(process.env.SECURITY_LOG_MAX_BYTES || 10 * 1024 * 1024)
  const keep = Math.max(1, Number(process.env.SECURITY_LOG_KEEP || 5))
  try {
    const st = fs.statSync(file)
    if (st.size < max) return
  } catch {
    return
  }
  for (let i = keep - 1; i >= 1; i -= 1) {
    try {
      fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`)
    } catch {
      /* missing generation */
    }
  }
  try {
    fs.renameSync(file, `${file}.1`)
  } catch {
    /* ignore */
  }
}

function writeFileLine(line) {
  const file = String(process.env.SECURITY_LOG_FILE || '').trim()
  if (!file) return
  try {
    fileWrites += 1
    if (fileWrites % 200 === 1) rotateIfNeeded(file)
    fs.appendFileSync(file, `${line}\n`, { mode: 0o600 })
  } catch {
    /* never let audit logging break a request */
  }
}

/**
 * @param {string} event e.g. 'auth.login.success'
 * @param {object} [fields]
 * @param {import('express').Request} [req]
 * @param {'info'|'warn'|'critical'} [severity]
 */
export function auditLog(event, fields = {}, req = null, severity = 'info') {
  const entry = {
    ts: new Date().toISOString(),
    kind: 'security_audit',
    severity,
    event,
    ...requestContext(req),
    ...redact(fields),
  }
  let line
  try {
    line = JSON.stringify(entry)
  } catch {
    line = JSON.stringify({ ts: entry.ts, kind: 'security_audit', event, severity, note: 'unserializable' })
  }
  if (process.env.SECURITY_AUDIT_SILENT !== '1') {
    try {
      process.stdout.write(`${line}\n`)
    } catch {
      /* ignore */
    }
  }
  writeFileLine(line)
}
