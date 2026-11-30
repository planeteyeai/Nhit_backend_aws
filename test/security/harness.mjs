/**
 * Test harness: seeds a LOCAL test MySQL database and runs the real server (NODE_ENV=production)
 * on a local port. Never point TEST_MYSQL_* at a production database — the seed step deletes and
 * re-creates rows in `users`, `bridge` and `bridge_inspection`.
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import mysql from 'mysql2/promise'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const DB = {
  host: process.env.TEST_MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.TEST_MYSQL_PORT || 3306),
  user: process.env.TEST_MYSQL_USER || 'bms_app',
  password: process.env.TEST_MYSQL_PASSWORD || 'TestOnly-Local-Pw-123',
  database: process.env.TEST_MYSQL_DATABASE || 'bms_test',
}

if (!/test/i.test(DB.database) || !['127.0.0.1', 'localhost'].includes(DB.host)) {
  throw new Error('Security tests only run against a local *test* database')
}

export const JWT_SECRET = crypto.randomBytes(48).toString('hex')
export const ORIGIN = 'https://app.example.test'
export const PASSWORDS = {
  superadmin: 'Sup3r-Admin-Pass',
  bmc1: 'Bmc-Reviewer-91',
  engg1: 'Site-Engg-Pass-7',
  legacy: 'legacy-md5-pass',
}
export const auditFile = path.join(os.tmpdir(), `bms-audit-${process.pid}.log`)

export async function seed() {
  const conn = await mysql.createConnection(DB)
  await conn.query(`SET SESSION sql_mode = ''`)
  await conn.query('DELETE FROM users')
  const h = (p) => bcrypt.hashSync(p, 10)
  const md5 = (p) => crypto.createHash('md5').update(p).digest('hex')
  const users = [
    [1, 'superadmin', h(PASSWORDS.superadmin), 'Super Admin', 'Active'],
    [2, 'bmc1', h(PASSWORDS.bmc1), 'BMC', 'Active'],
    [3, 'engg1', h(PASSWORDS.engg1), 'Site Engineer', 'Active'],
    [4, 'legacy', md5(PASSWORDS.legacy), 'BMC', 'Active'],
    [5, 'engg2', h(PASSWORDS.engg1), 'Site Engineer', 'Active'],
  ]
  for (const [uid, username, pass, role, status] of users) {
    await conn.query(
      `INSERT INTO users (uid, username, pass, first_name, last_name, email, phone_number, address, state_id, user_role, user_status, sign)
       VALUES (?, ?, ?, 'T', 'U', 't@example.test', '0', '', 1, ?, ?, '')`,
      [uid, username, pass, role, status]
    )
  }
  await conn.query('DELETE FROM bridge')
  await conn.query(
    `INSERT INTO bridge (bridge_id, bridge_identity_no, status, bmc_status, bmc_user, project_name) VALUES
     (1, 'TEST-1', 'Pending', 'No', 0, 'P'), (2, 'TEST-2', 'Completed', 'Approved', 2, 'P'), (3, 'TEST-3', 'Pending', 'No', 0, 'P')`
  )
  await conn.query('DELETE FROM bridge_inspection')
  await conn.query(
    `INSERT INTO bridge_inspection (bridge_inspection_id, bridge_id, status, bmc_inspection_status, bmc_user)
     VALUES (10, 1, 'Confirmed', 'No', 0)`
  )
  await conn.end()
}

export async function dbQuery(sql, params = []) {
  const conn = await mysql.createConnection(DB)
  try {
    const [rows] = await conn.query(sql, params)
    return rows
  } finally {
    await conn.end()
  }
}

export function serverEnv(port, extra = {}) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    PORT: String(port),
    MYSQL_HOST: DB.host,
    MYSQL_PORT: String(DB.port),
    MYSQL_USER: DB.user,
    MYSQL_PASSWORD: DB.password,
    MYSQL_DATABASE: DB.database,
    JWT_SECRET,
    CORS_ORIGIN: ORIGIN,
    SECURITY_AUDIT_SILENT: '1',
    SECURITY_LOG_FILE: auditFile,
    BCRYPT_ROUNDS: '10',
    ...extra,
  }
}

export async function startServer(port, extra = {}) {
  const child = spawn(process.execPath, ['src/boot.js'], {
    cwd: ROOT,
    env: serverEnv(port, extra),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await fetch(`${base}/health`)
      const b = await r.json()
      if (b.ready) return { child, base, log: () => log }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  child.kill()
  throw new Error(`server did not become ready:\n${log}`)
}

export async function stopServer(srv) {
  if (!srv?.child || srv.child.exitCode !== null) return
  await new Promise((resolve) => {
    srv.child.once('exit', resolve)
    srv.child.kill('SIGTERM')
  })
}

/** Minimal HTTP client with a cookie jar per "browser". */
export function client(base, { ip = '127.0.0.1', origin = ORIGIN } = {}) {
  const jar = new Map()
  let token = ''
  async function req(method, p, { body, headers = {}, raw, auth = true, sendOrigin = true } = {}) {
    const h = { 'X-Forwarded-For': ip, ...headers }
    if (sendOrigin && origin) h.Origin = origin
    if (auth && token) h.Authorization = `Bearer ${token}`
    if (jar.size) h.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    let payload = raw
    if (body !== undefined && raw === undefined) {
      h['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    const res = await fetch(`${base}${p}`, { method, headers: h, body: payload, redirect: 'manual' })
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';')
      const i = pair.indexOf('=')
      const k = pair.slice(0, i)
      const v = pair.slice(i + 1)
      if (!v || /Max-Age=0/i.test(c)) jar.delete(k)
      else jar.set(k, v)
    }
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* not json */
    }
    return { status: res.status, headers: res.headers, json, text, setCookie: res.headers.getSetCookie() }
  }
  return {
    jar,
    get token() {
      return token
    },
    set token(t) {
      token = t
    },
    req,
    async login(username, password, extra = {}) {
      const r = await req('POST', '/login', { body: { username, password, ...extra }, auth: false })
      if (r.json?.token) token = r.json.token
      return r
    },
  }
}

export function forge(payload, opts = {}, secret = JWT_SECRET) {
  return jwt.sign(payload, secret, { algorithm: 'HS256', ...opts })
}

export function readAudit() {
  try {
    return fs
      .readFileSync(auditFile, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
