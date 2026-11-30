/**
 * Security regression tests (run: npm run test:security).
 * Requires a LOCAL MySQL test database — see harness.mjs. Never run against production.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import {
  JWT_SECRET,
  ORIGIN,
  PASSWORDS,
  client,
  dbQuery,
  forge,
  readAudit,
  seed,
  startServer,
  stopServer,
} from './harness.mjs'

const PORT = 18081
let srv
let base

const PNG_1PX = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5470000000049454e44ae426082',
  'hex'
)

function claimsFor(uid, sid, extra = {}) {
  return { uid, username: 'x', role: 'superadmin', user_role: 'Super Admin', sid, typ: 'access', ...extra }
}

function stdOpts(uid) {
  return { issuer: 'nhit-bms-api', audience: 'nhit-bms-web', subject: String(uid), expiresIn: 300 }
}

async function sessionFamily(uid) {
  const [row] = await dbQuery('SELECT session_id FROM users WHERE uid = ?', [uid])
  return String(row?.session_id || '').split('.')[1] || ''
}

before(async () => {
  await seed()
  srv = await startServer(PORT)
  base = srv.base
})

after(async () => {
  await stopServer(srv)
})

describe('HTTP hardening & headers', () => {
  it('sets security headers and hides the framework', async () => {
    const r = await client(base).req('GET', '/bridge-list')
    assert.equal(r.status, 401)
    assert.equal(r.headers.get('x-powered-by'), null)
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/)
    assert.match(r.headers.get('content-security-policy') || '', new RegExp(`frame-ancestors 'self' ${ORIGIN}`))
    assert.match(r.headers.get('permissions-policy') || '', /camera=\(\)/)
    // Plain HTTP (no TLS at the proxy) must not receive HSTS.
    assert.equal(r.headers.get('strict-transport-security'), null)
  })

  it('sends HSTS only when the request arrived over HTTPS at the proxy', async () => {
    const r = await client(base).req('GET', '/health', { headers: { 'X-Forwarded-Proto': 'https' } })
    // /health is served before the app middleware; check an app route instead.
    const r2 = await client(base).req('GET', '/bridge-list', { headers: { 'X-Forwarded-Proto': 'https' } })
    assert.equal(r.status, 200)
    assert.match(r2.headers.get('strict-transport-security') || '', /max-age=\d+; includeSubDomains/)
  })

  it('rejects unsupported HTTP methods', async () => {
    const r = await fetch(`${base}/bridge-list`, { method: 'PROPFIND' })
    assert.equal(r.status, 405)
  })

  it('CORS only reflects allow-listed origins', async () => {
    const ok = await fetch(`${base}/login`, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' } })
    assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN)
    assert.equal(ok.headers.get('access-control-allow-credentials'), 'true')
    const bad = await fetch(`${base}/login`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } })
    assert.equal(bad.headers.get('access-control-allow-origin'), null)
    const dev = await fetch(`${base}/login`, { method: 'OPTIONS', headers: { Origin: 'https://localhost:5173', 'Access-Control-Request-Method': 'POST' } })
    assert.equal(dev.headers.get('access-control-allow-origin'), null, 'localhost must not be trusted in production')
  })

  it('health endpoint leaks no configuration details', async () => {
    const r = await client(base).req('GET', '/health')
    assert.equal(r.status, 200)
    for (const k of ['jwtLen', 'jwtReason', 'jwtPresent', 'pointcloud', 'mysqlConfigured', 'bootError', 'imageSha']) {
      assert.equal(k in r.json, false, `health exposes ${k}`)
    }
  })

  it('malformed JSON → 400 without parser details', async () => {
    const c = client(base)
    const r = await c.req('POST', '/login', { raw: '{"username": "a", ', headers: { 'Content-Type': 'application/json' } })
    assert.equal(r.status, 400)
    assert.equal(r.json.code, 'INVALID_JSON')
    assert.doesNotMatch(r.text, /SyntaxError|position|at /)
  })

  it('oversized JSON bodies are rejected (413)', async () => {
    const c = client(base)
    const big = JSON.stringify({ username: 'x', password: 'y', pad: 'a'.repeat(6 * 1024 * 1024) })
    const r = await c.req('POST', '/login', { raw: big, headers: { 'Content-Type': 'application/json' } })
    assert.equal(r.status, 413)
  })

  it('unknown routes do not echo the path in production', async () => {
    // Unauthenticated: the route guard answers 401 before routing (no route discovery).
    const anon = await client(base).req('GET', '/definitely/not/here')
    assert.equal(anon.status, 401)
    const c = client(base, { ip: '10.0.0.50' })
    await c.login('bmc1', PASSWORDS.bmc1, { force: true })
    const r = await c.req('GET', '/definitely/not/here')
    assert.equal(r.status, 404)
    assert.equal(r.json.path, undefined)
    assert.equal(r.json.method, undefined)
  })

  it('diagnostics are hidden without a token', async () => {
    const r = await client(base).req('GET', '/api/diag/db')
    assert.ok([401, 404].includes(r.status))
    const c = client(base, { ip: '10.0.0.51' })
    await c.login('bmc1', PASSWORDS.bmc1, { force: true })
    // Signed-in users still cannot reach diagnostics without the header token (query token ignored).
    const q = await c.req('GET', '/api/diag/db?token=anything')
    assert.equal(q.status, 404)
    const t = await c.req('GET', '/api/diag/tables')
    assert.equal(t.status, 404)
  })
})

describe('JWT validation', () => {
  let sa
  before(async () => {
    sa = client(base, { ip: '10.0.0.1' })
    const r = await sa.login('superadmin', PASSWORDS.superadmin, { force: true })
    assert.equal(r.status, 200)
  })

  it('a valid token works and carries no secrets', async () => {
    const ok = await sa.req('GET', '/users')
    assert.equal(ok.status, 200)
    const payload = jwt.decode(sa.token)
    assert.equal(payload.iss, 'nhit-bms-api')
    assert.equal(payload.aud, 'nhit-bms-web')
    assert.equal(payload.sub, '1')
    assert.ok(payload.exp - payload.iat <= 15 * 60)
    assert.equal('pass' in payload || 'password' in payload, false)
    assert.ok(ok.json.data.every((u) => !('pass' in u)))
  })

  it('rejects missing, malformed and garbage tokens', async () => {
    for (const auth of ['', 'Bearer', 'Bearer abc', 'Bearer a.b.c', 'Basic Zm9vOmJhcg==', `Bearer ${'x'.repeat(5000)}`]) {
      const r = await fetch(`${base}/users`, { headers: auth ? { Authorization: auth } : {} })
      assert.equal(r.status, 401, `accepted: ${auth.slice(0, 20)}`)
    }
  })

  it('rejects tampered payloads (role / uid changed without re-signing)', async () => {
    const [h, , s] = sa.token.split('.')
    const forged = Buffer.from(JSON.stringify({ ...jwt.decode(sa.token), uid: 2, role: 'superadmin' })).toString('base64url')
    const r = await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${h}.${forged}.${s}` } })
    assert.equal(r.status, 401)
  })

  it('rejects alg "none" and algorithm confusion (HS512 / RS256 headers)', async () => {
    const sid = await sessionFamily(1)
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(
      JSON.stringify({ ...claimsFor(1, sid), iss: 'nhit-bms-api', aud: 'nhit-bms-web', sub: '1', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })
    ).toString('base64url')}.`
    assert.equal((await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${none}` } })).status, 401)
    const hs512 = forge(claimsFor(1, sid), { ...stdOpts(1), algorithm: 'HS512' })
    assert.equal((await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${hs512}` } })).status, 401)
    // RS256 header but HMAC-signed with the secret (classic confusion attempt).
    const head = Buffer.from('{"alg":"RS256","typ":"JWT"}').toString('base64url')
    const body = Buffer.from(JSON.stringify({ ...claimsFor(1, sid), iss: 'nhit-bms-api', aud: 'nhit-bms-web', sub: '1', iat: 1, exp: 9999999999 })).toString('base64url')
    const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url')
    assert.equal((await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${head}.${body}.${sig}` } })).status, 401)
  })

  it('rejects expired tokens, wrong issuer / audience / subject / type and wrong secret', async () => {
    const sid = await sessionFamily(1)
    const cases = [
      forge(claimsFor(1, sid), { ...stdOpts(1), expiresIn: -60 }),
      forge(claimsFor(1, sid), { ...stdOpts(1), issuer: 'someone-else' }),
      forge(claimsFor(1, sid), { ...stdOpts(1), audience: 'other-app' }),
      forge(claimsFor(1, sid), { ...stdOpts(1), subject: '2' }),
      forge(claimsFor(1, sid, { typ: 'refresh' }), stdOpts(1)),
      forge(claimsFor(1, sid), stdOpts(1), 'not-the-real-secret-0123456789abcdef'),
      // Legacy shape (no iss/aud) minted after this deployment started → not accepted.
      forge(claimsFor(1, sid), { expiresIn: 300 }),
    ]
    for (const t of cases) {
      const r = await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${t}` } })
      assert.equal(r.status, 401, jwt.decode(t, { complete: true }).payload.iss || 'legacy')
    }
  })

  it('a correctly signed token for an ended session is rejected', async () => {
    const t = forge(claimsFor(1, '0123456789abcdef'), stdOpts(1))
    const r = await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${t}` } })
    assert.equal(r.status, 401)
  })

  it('role claims in the JWT are ignored — the DB role decides', async () => {
    const engg = client(base, { ip: '10.0.0.2' })
    await engg.login('engg1', PASSWORDS.engg1, { force: true })
    const sid = await sessionFamily(3)
    const lying = forge(claimsFor(3, sid, { role: 'superadmin', user_role: 'Super Admin' }), stdOpts(3))
    const r = await fetch(`${base}/users`, { headers: { Authorization: `Bearer ${lying}` } })
    assert.equal(r.status, 403)
  })
})

describe('Login, refresh rotation, reuse detection and logout', () => {
  it('login sets a Secure HttpOnly refresh cookie and never returns it in JSON', async () => {
    const c = client(base, { ip: '10.0.1.1' })
    const r = await c.login('bmc1', PASSWORDS.bmc1, { force: true })
    assert.equal(r.status, 200)
    const cookie = r.setCookie.find((x) => x.startsWith('__Host-bms_rt='))
    assert.ok(cookie, 'refresh cookie missing')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Secure/)
    assert.match(cookie, /SameSite=None/)
    assert.match(cookie, /Path=\//)
    assert.doesNotMatch(cookie, /Domain=/i)
    assert.equal(r.text.includes(c.jar.get('__Host-bms_rt')), false)
  })

  it('unknown user and wrong password give the same generic answer', async () => {
    const c = client(base, { ip: '10.0.1.2' })
    const a = await c.login('no_such_user_xyz', 'whatever-123')
    const b = await c.login('bmc1', 'wrong-password-1')
    assert.equal(a.status, 401)
    assert.equal(b.status, 401)
    assert.equal(a.json.message, b.json.message)
  })

  it('refresh rotates the cookie; replaying the old cookie revokes the whole session', async () => {
    const c = client(base, { ip: '10.0.1.3' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    const first = c.jar.get('__Host-bms_rt')
    const r1 = await c.req('POST', '/auth/refresh', { auth: false })
    assert.equal(r1.status, 200)
    assert.ok(r1.json.token)
    const second = c.jar.get('__Host-bms_rt')
    assert.notEqual(first, second, 'cookie not rotated')
    c.token = r1.json.token
    assert.equal((await c.req('GET', '/bridge-list')).status, 200)

    // Attacker replays the first cookie after the grace window: simulate by moving the
    // last rotation time back 5 minutes.
    await dbQuery(`UPDATE users SET session_expires_at = DATE_SUB(session_expires_at, INTERVAL 5 MINUTE) WHERE uid = 5`)
    const thief = client(base, { ip: '203.0.113.9' })
    thief.jar.set('__Host-bms_rt', first)
    const stolen = await thief.req('POST', '/auth/refresh', { auth: false })
    assert.equal(stolen.status, 401)
    // The legitimate user's session is gone too (family revoked) → forces re-login.
    assert.equal((await c.req('GET', '/bridge-list')).status, 401)
    assert.equal((await c.req('POST', '/auth/refresh', { auth: false })).status, 401)
    assert.ok(readAudit().some((e) => e.event === 'auth.refresh.reuse_detected' && e.uid === 5))
  })

  it('parallel tabs refreshing with the same cookie inside the grace window both succeed', async () => {
    const c = client(base, { ip: '10.0.1.4' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    const cookie = c.jar.get('__Host-bms_rt')
    const tabB = client(base, { ip: '10.0.1.4' })
    tabB.jar.set('__Host-bms_rt', cookie)
    const a = await c.req('POST', '/auth/refresh', { auth: false })
    const b = await tabB.req('POST', '/auth/refresh', { auth: false })
    assert.equal(a.status, 200)
    assert.equal(b.status, 200)
    tabB.token = b.json.token
    assert.equal((await tabB.req('GET', '/bridge-list')).status, 200)
  })

  it('refresh with the cookie from a foreign origin is blocked (CSRF)', async () => {
    const c = client(base, { ip: '10.0.1.5' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    const evil = client(base, { ip: '10.0.1.5', origin: 'https://evil.example' })
    evil.jar.set('__Host-bms_rt', c.jar.get('__Host-bms_rt'))
    assert.equal((await evil.req('POST', '/auth/refresh', { auth: false })).status, 403)
    assert.equal((await evil.req('POST', '/logout', { auth: false })).status, 403)
  })

  it('a stolen access token cannot refresh itself once the session is cookie-bound', async () => {
    const c = client(base, { ip: '10.0.1.6' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    const thief = client(base, { ip: '198.51.100.7' })
    thief.token = c.token
    const r = await thief.req('POST', '/auth/refresh')
    assert.equal(r.status, 401)
  })

  it('logout revokes access and refresh tokens immediately', async () => {
    const c = client(base, { ip: '10.0.1.7' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    const cookie = c.jar.get('__Host-bms_rt')
    const token = c.token
    const out = await c.req('POST', '/logout')
    assert.equal(out.status, 200)
    assert.ok(out.setCookie.some((x) => /__Host-bms_rt=;/.test(x) && /Max-Age=0/.test(x)))
    assert.equal((await fetch(`${base}/bridge-list`, { headers: { Authorization: `Bearer ${token}` } })).status, 401)
    const replay = client(base, { ip: '10.0.1.7' })
    replay.jar.set('__Host-bms_rt', cookie)
    assert.equal((await replay.req('POST', '/auth/refresh', { auth: false })).status, 401)
  })

  it('a second login is refused while a session is active unless forced', async () => {
    const a = client(base, { ip: '10.0.1.8' })
    await a.login('engg2', PASSWORDS.engg1, { force: true })
    const b = client(base, { ip: '10.0.1.9' })
    const r = await b.login('engg2', PASSWORDS.engg1)
    assert.equal(r.status, 409)
    const forced = await b.login('engg2', PASSWORDS.engg1, { force: true })
    assert.equal(forced.status, 200)
    assert.equal((await a.req('GET', '/bridge-list')).status, 401)
  })

  it('legacy MD5 password hashes are upgraded to bcrypt on login', async () => {
    const c = client(base, { ip: '10.0.1.10' })
    const r = await c.login('legacy', PASSWORDS.legacy, { force: true })
    assert.equal(r.status, 200)
    const [row] = await dbQuery('SELECT pass FROM users WHERE uid = 4')
    assert.match(row.pass, /^\$2[aby]\$10\$/)
  })

  it('deactivating a user cuts off their existing token immediately', async () => {
    const c = client(base, { ip: '10.0.1.11' })
    await c.login('legacy', PASSWORDS.legacy, { force: true })
    assert.equal((await c.req('GET', '/bridge-list')).status, 200)
    await dbQuery(`UPDATE users SET user_status = 'In-Active' WHERE uid = 4`)
    assert.equal((await c.req('GET', '/bridge-list')).status, 401)
    await dbQuery(`UPDATE users SET user_status = 'Active' WHERE uid = 4`)
  })
})

describe('Password policy and password change', () => {
  it('weak new passwords are rejected; change rotates the session', async () => {
    const c = client(base, { ip: '10.0.2.1' })
    await c.login('engg2', PASSWORDS.engg1, { force: true })
    for (const weak of ['short1', 'password123', 'aaaaaaaaaaaa', 'onlyletterspass', 'engg2-is-me-1']) {
      const r = await c.req('POST', '/login_con/change_password', {
        body: { old_pwd: PASSWORDS.engg1, new_pwd: weak, confirm_pwd: weak },
      })
      assert.equal(r.status, 400, weak)
    }
    const oldToken = c.token
    const ok = await c.req('POST', '/login_con/change_password', {
      body: { old_pwd: PASSWORDS.engg1, new_pwd: 'New-Strong-Pass-42', confirm_pwd: 'New-Strong-Pass-42' },
    })
    assert.equal(ok.status, 200)
    assert.ok(ok.json.token)
    assert.equal((await fetch(`${base}/bridge-list`, { headers: { Authorization: `Bearer ${oldToken}` } })).status, 401)
    c.token = ok.json.token
    assert.equal((await c.req('GET', '/bridge-list')).status, 200)
    await dbQuery('UPDATE users SET pass = (SELECT pass FROM (SELECT pass FROM users WHERE uid = 3) t) WHERE uid = 5')
  })
})

describe('Access control (admin, workflow, mass assignment)', () => {
  let sa
  let bmc
  let engg
  before(async () => {
    sa = client(base, { ip: '10.0.3.1' })
    bmc = client(base, { ip: '10.0.3.2' })
    engg = client(base, { ip: '10.0.3.3' })
    await sa.login('superadmin', PASSWORDS.superadmin, { force: true })
    await bmc.login('bmc1', PASSWORDS.bmc1, { force: true })
    await engg.login('engg1', PASSWORDS.engg1, { force: true })
  })

  it('only Super Admin can list / create / delete users', async () => {
    assert.equal((await bmc.req('GET', '/users')).status, 403)
    assert.equal((await engg.req('GET', '/users')).status, 403)
    const create = { username: 'newsa', password: 'Brand-New-Pass-1', user_role: 'Super Admin' }
    assert.equal((await bmc.req('POST', '/users', { body: create })).status, 403)
    assert.equal((await engg.req('DELETE', '/users/1')).status, 403)
    assert.equal((await sa.req('GET', '/users')).status, 200)
  })

  it('users cannot read or modify other users (IDOR) or escalate themselves', async () => {
    assert.equal((await engg.req('GET', '/users/1')).status, 403)
    assert.equal((await engg.req('GET', '/users/3')).status, 200)
    assert.equal((await engg.req('PUT', '/users/1', { body: { password: 'Hijack-Pass-123' } })).status, 403)
    assert.equal((await engg.req('PUT', '/users/3', { body: { user_role: 'Super Admin' } })).status, 403)
    assert.equal((await bmc.req('PUT', '/users/1', { body: { user_role: 'BMC' } })).status, 403)
    const [row] = await dbQuery('SELECT user_role FROM users WHERE uid = 3')
    assert.equal(row.user_role, 'Site Engineer')
    // Self profile edit still works.
    assert.equal((await engg.req('PUT', '/users/3', { body: { first_name: 'Ravi' } })).status, 200)
  })

  it('super admin guard rails: no self-delete, last Super Admin cannot be demoted', async () => {
    assert.equal((await sa.req('DELETE', '/users/1')).status, 400)
    assert.equal((await sa.req('PUT', '/users/1', { body: { user_role: 'BMC' } })).status, 400)
  })

  it('admin password reset ends the target user’s sessions and is audited', async () => {
    const victim = client(base, { ip: '10.0.3.9' })
    await victim.login('engg2', PASSWORDS.engg1, { force: true })
    const r = await sa.req('PUT', '/users/5', { body: { password: 'Reset-By-Admin-9' } })
    assert.equal(r.status, 200)
    assert.equal((await victim.req('GET', '/bridge-list')).status, 401)
    assert.ok(readAudit().some((e) => e.event === 'admin.user.update' && e.target === 5 && e.resetLogin === true))
  })

  it('only BMC / Super Admin can approve or reject', async () => {
    assert.equal((await engg.req('POST', '/inspections/10/approve')).status, 403)
    assert.equal((await engg.req('POST', '/bridges/1/approve')).status, 403)
    assert.equal((await engg.req('POST', '/bmc/inspection/confirm_by_bmc', { body: { bridge_inspection_id: 10, bmc_inspection_status: 'Approved' } })).status, 403)
    const [before] = await dbQuery('SELECT bmc_inspection_status FROM bridge_inspection WHERE bridge_inspection_id = 10')
    assert.equal(before.bmc_inspection_status, 'No')
    assert.equal((await bmc.req('POST', '/inspections/10/approve')).status, 200)
    const [afterRow] = await dbQuery('SELECT bmc_inspection_status FROM bridge_inspection WHERE bridge_inspection_id = 10')
    assert.equal(afterRow.bmc_inspection_status, 'Approved')
    await dbQuery(`UPDATE bridge_inspection SET status='Confirmed', bmc_inspection_status='No', bmc_user=0 WHERE bridge_inspection_id = 10`)
  })

  it('mass assignment cannot set approval fields (inspection + bridge)', async () => {
    const r = await engg.req('PUT', '/inspections/10', { body: { bmc_inspection_status: 'Approved', status: 'Approved', bmc_user: 2, remark: 'ok' } })
    assert.equal(r.status, 200)
    const [row] = await dbQuery('SELECT status, bmc_inspection_status, bmc_user FROM bridge_inspection WHERE bridge_inspection_id = 10')
    assert.equal(row.bmc_inspection_status, 'No')
    assert.equal(row.status, 'Confirmed')
    assert.equal(Number(row.bmc_user), 0)
    // The normal "submit for approval" flow still works.
    const submit = await engg.req('PUT', '/bridges/3', { body: { status: 'Completed', bmc_status: 'No' } })
    assert.equal(submit.status, 200)
    const forged = await engg.req('PUT', '/bridges/3', { body: { bmc_status: 'Approved' } })
    assert.equal(forged.status, 200)
    const [b] = await dbQuery('SELECT status, bmc_status FROM bridge WHERE bridge_id = 3')
    assert.equal(b.status, 'Completed')
    assert.equal(b.bmc_status, 'No')
  })

  it('approved bridges can only be deleted by a Super Admin', async () => {
    assert.equal((await engg.req('DELETE', '/bridges/2')).status, 403)
    assert.equal((await bmc.req('DELETE', '/bridges/2')).status, 403)
    assert.equal((await engg.req('DELETE', '/bridges/3')).status, 200)
  })

  it('point-cloud write/delete endpoints require authentication', async () => {
    const anon = client(base, { ip: '10.0.3.20' })
    assert.equal((await anon.req('DELETE', '/api/clouds?id=x')).status, 401)
    assert.equal((await anon.req('POST', '/api/clouds', { body: { name: 'x', s3: 'https://e.example/m' } })).status, 401)
    assert.equal((await anon.req('POST', '/api/upload/create', { body: { name: 'x', files: [{ filename: 'a.html', size: 1 }] } })).status, 401)
    assert.equal((await anon.req('POST', '/api/upload/part', { body: { key: 'a', uploadId: 'b', partNumber: 1 } })).status, 401)
    assert.equal((await anon.req('POST', '/api/local/convert')).status, 401)
    assert.equal((await anon.req('POST', '/api/bulk/publish', { body: {} })).status, 401)
    assert.equal((await anon.req('GET', '/api/bulk/las?prefix=')).status, 401)
    assert.equal((await anon.req('PUT', '/api/pointcloud-state/abc', { body: {} })).status, 401)
    // Delete of a cloud needs a reviewer even when signed in.
    assert.equal((await engg.req('DELETE', '/api/clouds?id=x')).status, 403)
  })

  it('presign only covers application file areas', async () => {
    for (const key of ['secrets/backup.sql', '../upload/x', 'potree-private/x', 'upload/../../etc']) {
      const r = await sa.req('GET', `/api/files/presign?key=${encodeURIComponent(key)}`)
      assert.equal(r.status, 403, key)
    }
  })
})

describe('Injection, traversal, uploads and information leakage', () => {
  let sa
  let engg
  before(async () => {
    sa = client(base, { ip: '10.0.4.1' })
    engg = client(base, { ip: '10.0.4.2' })
    await sa.login('superadmin', PASSWORDS.superadmin, { force: true })
    await engg.login('engg1', PASSWORDS.engg1, { force: true })
  })

  it('SQL injection payloads do not bypass login', async () => {
    const c = client(base, { ip: '10.0.4.3' })
    for (const u of ["' OR '1'='1", "superadmin' -- ", 'superadmin" OR 1=1 #', "admin'/*"]) {
      const r = await c.login(u, "' OR '1'='1")
      assert.equal(r.status, 401, u)
    }
  })

  it('SQL injection in search / paging parameters is inert', async () => {
    const r = await sa.req('GET', `/users?search=${encodeURIComponent("' OR 1=1; DROP TABLE users; -- ")}&page=1&limit=10`)
    assert.equal(r.status, 200)
    assert.equal(r.json.total, 0)
    const r2 = await sa.req('GET', `/users?limit=${encodeURIComponent('10; DELETE FROM users')}`)
    assert.equal(r2.status, 200)
    const [{ c }] = await dbQuery('SELECT COUNT(*) AS c FROM users')
    assert.ok(c >= 5)
    const r3 = await engg.req('GET', `/bridge-list?page=1&limit=${encodeURIComponent('1 UNION SELECT pass FROM users')}`)
    assert.ok([200, 400].includes(r3.status))
    assert.doesNotMatch(r3.text, /\$2[aby]\$/)
  })

  it('path traversal through URL ids is refused', async () => {
    for (const p of [
      '/bridges/1/panoramas/..%2F..%2F..%2Fsrc',
      '/bridges/..%2F..%2Fsrc/panoramas/abc',
      '/bridges/1/pono-photos/..%2F..%2Fx',
      '/upload/bridge_images/1/..%2F..%2F..%2Fpackage.json',
    ]) {
      const method = p.includes('panoramas') || p.includes('pono') ? 'DELETE' : 'GET'
      const r = await engg.req(method, p)
      assert.equal(r.status, 400, p)
    }
  })

  it('upload validation: scripts disguised as images and SVG are rejected; real images pass', async () => {
    const send = async (name, bytes, type) => {
      const fd = new FormData()
      fd.append('sign', new Blob([bytes], { type }), name)
      const res = await fetch(`${base}/users/3/signature`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${engg.token}`, Origin: ORIGIN, 'X-Forwarded-For': '10.0.4.2' },
        body: fd,
      })
      return { status: res.status, json: await res.json().catch(() => null) }
    }
    assert.equal((await send('evil.png', Buffer.from('<html><script>alert(1)</script></html>'), 'image/png')).status, 400)
    assert.equal((await send('x.svg', Buffer.from('<svg onload="alert(1)"/>'), 'image/svg+xml')).status, 400)
    assert.equal((await send('shell.php', Buffer.from('<?php system($_GET[1]); ?>'), 'image/png')).status, 400)
    const ok = await send('sig.png', PNG_1PX, 'image/png')
    assert.equal(ok.status, 200)
    assert.doesNotMatch(ok.json.filename, /\.\.|\//)
    // Signatures are not public static files.
    const pub = await fetch(`${base}/upload/sign/${ok.json.filename}`)
    assert.equal(pub.status, 401)
    const authed = await fetch(`${base}/upload/sign/${ok.json.filename}`, { headers: { Authorization: `Bearer ${engg.token}` } })
    assert.equal(authed.status, 200)
    assert.match(authed.headers.get('content-security-policy') || '', /sandbox/)
  })

  it('5xx responses never carry SQL / stack / filesystem details', async () => {
    // Force a DB error path: an inspection id that is numeric but huge goes through queries fine,
    // so instead call an endpoint with a table that does not exist in the test schema.
    const probes = [
      ['GET', '/dashboard/projects'],
      ['GET', '/inspection/table-list'],
      ['GET', '/states'],
    ]
    // Point-cloud handlers write raw responses; their 5xx bodies must be generic too.
    const clouds = await engg.req('GET', '/api/clouds')
    if (clouds.status >= 500) assert.deepEqual(clouds.json, { error: 'Server error' })
    for (const [m, p] of probes) {
      const r = await engg.req(m, p)
      if (r.status >= 500) {
        assert.doesNotMatch(r.text, /ER_|SQL|Table '|at .+\.js|\/home\/|node_modules/, `${p} leaked: ${r.text.slice(0, 120)}`)
      }
    }
  })
})

describe('Rate limiting', () => {
  it('login brute force from one IP is locked out with 429 + Retry-After', async () => {
    const c = client(base, { ip: '10.0.9.9' })
    let last
    for (let i = 0; i < 6; i += 1) last = await c.login('bmc1', `wrong-${i}-password`)
    assert.equal(last.status, 429)
    assert.ok(Number(last.headers.get('retry-after')) > 0)
    // The correct password is also refused while locked.
    assert.equal((await c.login('bmc1', PASSWORDS.bmc1)).status, 429)
    assert.ok(readAudit().some((e) => e.event === 'auth.login.locked' || (e.event === 'auth.login.failure' && e.locked)))
    // Audit log never contains secrets.
    const raw = JSON.stringify(readAudit())
    assert.doesNotMatch(raw, new RegExp(PASSWORDS.bmc1))
    assert.doesNotMatch(raw, /eyJ[A-Za-z0-9_-]+\.eyJ/)
  })

  it('request flood on login returns 429', async () => {
    const c = client(base, { ip: '10.0.9.10' })
    const results = []
    for (let i = 0; i < 45; i += 1) results.push((await c.login(`flood${i}`, 'x')).status)
    assert.ok(results.includes(429))
  })
})
