const WEAK_JWT_SECRETS = new Set([
  'bms-dev-secret-change-in-production',
  'change-me-in-production',
  'change-me-in-development-only',
])

function isWeakJwtSecret(value) {
  return jwtWeakReason(value) !== null
}

/** Why JWT is unusable — never returns the secret itself. */
export function jwtWeakReason(value) {
  const s = String(value || '').trim()
  if (!s) return 'missing'
  if (s.length < 16) return 'too_short'
  if (WEAK_JWT_SECRETS.has(s)) return 'known_dev_default'
  if (/change.?me|your.?jwt|placeholder|secret.?from.?production/i.test(s)) {
    return 'placeholder_pattern'
  }
  return null
}

/** Safe status for /health — booleans only (never length, reason or value of the secret). */
export function getJwtHealthStatus() {
  const raw = process.env.JWT_SECRET
  const present = raw !== undefined && String(raw).trim() !== ''
  const reason = jwtWeakReason(raw)
  return {
    jwtOk: !authConfigBlocked && reason === null && present,
  }
}

export function isProduction() {
  return String(process.env.NODE_ENV || '').toLowerCase() === 'production'
}

/** True when production JWT_SECRET is missing/weak — auth must refuse, but process stays up for health checks. */
let authConfigBlocked = false

export function isAuthConfigBlocked() {
  return authConfigBlocked
}

export function isJwtSecretConfigured() {
  const jwt = String(process.env.JWT_SECRET || '').trim()
  if (!jwt) return false
  if (isProduction() && isWeakJwtSecret(jwt)) return false
  return true
}

/** Public HTTPS URL for logs / docs (Railway sets RAILWAY_PUBLIC_DOMAIN). */
export function resolvePublicApiBase() {
  const explicit = String(
    process.env.PUBLIC_API_URL ||
      process.env.API_PUBLIC_URL ||
      process.env.BMS_PUBLIC_URL ||
      ''
  ).trim()
  if (explicit) return explicit.replace(/\/+$/, '')

  const railwayDomain = String(process.env.RAILWAY_PUBLIC_DOMAIN || '').trim()
  if (railwayDomain) {
    const host = railwayDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
    return `https://${host}`
  }

  const staticUrl = String(process.env.RAILWAY_STATIC_URL || '').trim()
  if (staticUrl) return staticUrl.replace(/\/+$/, '')

  return ''
}

/**
 * Validate production configuration.
 * Never process.exit — ECS circuit breaker needs /health to stay up.
 * Weak/missing JWT_SECRET blocks auth (503) until operators set a strong secret.
 */
export function assertProductionConfig() {
  if (!isProduction()) return

  const missing = []
  for (const key of ['MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE']) {
    const v = process.env[key]
    if (v === undefined || String(v).trim() === '') missing.push(key)
  }
  if (missing.length) {
    console.warn(`[WARN] Missing env vars: ${missing.join(', ')} — DB queries will fail`)
  }

  const jwt = String(process.env.JWT_SECRET || '').trim()
  const reason = jwtWeakReason(jwt)
  if (reason) {
    authConfigBlocked = true
    console.error(
      `[FATAL] JWT_SECRET ${reason} — login/API auth disabled (503). ` +
        'Set a strong JWT_SECRET (≥16 chars, not a placeholder) in ECS task Secrets, then Force new deployment.'
    )
  }

  if (!reason && jwt.length < 32) {
    console.warn('[WARN] JWT_SECRET is shorter than 32 characters — rotate to a random 64-hex-char secret')
  }

  const dbUser = String(process.env.MYSQL_USER || '').trim().toLowerCase()
  if (dbUser === 'root' || dbUser === 'admin') {
    console.warn(
      '[WARN] MYSQL_USER is a root/master account — use a dedicated least-privilege application user'
    )
  }
  const ssl = ['1', 'true'].includes(String(process.env.MYSQL_SSL || '').toLowerCase())
  if (!ssl) {
    console.warn('[WARN] MYSQL_SSL is off — database traffic is not encrypted in transit')
  } else if (['0', 'false'].includes(String(process.env.MYSQL_SSL_REJECT_UNAUTHORIZED || '').toLowerCase())) {
    console.warn(
      '[WARN] MYSQL_SSL_REJECT_UNAUTHORIZED=false — server certificate is not verified (set MYSQL_SSL_CA to the RDS CA bundle)'
    )
  }

  const cors = String(process.env.CORS_ORIGIN || '').trim()
  if (!cors) {
    console.warn('[WARN] CORS_ORIGIN not set — browser requests from production frontend will be blocked')
  } else if (cors.split(',').some((o) => o.trim() === '*')) {
    console.warn('[WARN] CORS_ORIGIN contains "*" — ignored; list explicit https origins')
  }
}
