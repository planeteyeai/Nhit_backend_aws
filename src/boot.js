/**
 * ECS-safe entrypoint: bind /health on 0.0.0.0 BEFORE loading the heavy app graph.
 * If attach fails, health still returns 200 with ready=false so the circuit breaker
 * does not flap while CloudWatch shows the real stack (stack traces are never sent to clients).
 */
import path from 'path'
import { fileURLToPath } from 'url'
import express from 'express'
import dotenv from 'dotenv'
import { bootState } from './bootState.js'

const __bootDir = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__bootDir, '..', '.env') })
dotenv.config()

const PORT = Number(process.env.PORT || 8080)
/** Always bind all interfaces in containers — HOST=127.0.0.1 breaks ALB health checks. */
const HOST = '0.0.0.0'
const IS_PROD = String(process.env.NODE_ENV || '').toLowerCase() === 'production'

const app = express()
app.disable('x-powered-by')

/** Cover common ALB/TG probe paths — many target groups default to `/`, not `/health`. */
function sendHealth(_req, res) {
  const body = { ok: true, ready: bootState.ready }
  if (!IS_PROD) {
    body.imageSha = String(process.env.IMAGE_SHA || '').slice(0, 12) || undefined
    if (bootState.bootError) body.bootError = String(bootState.bootError).slice(0, 300)
  } else if (bootState.bootError) {
    body.bootError = true
  }
  if (typeof bootState.enrich === 'function') {
    try {
      Object.assign(body, bootState.enrich() || {})
    } catch {
      body.enrichError = true
    }
  }
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200).json(body)
}

app.get(['/', '/health', '/api/health', '/healthz', '/ready', '/api', '/ping'], sendHealth)

const server = app.listen(PORT, HOST, () => {
  const mode = String(process.env.NODE_ENV || 'development')
  console.log(`BMS boot bind http://${HOST}:${PORT} (${mode}) — loading app…`)

  import('./attachApp.js')
    .then(({ attachBmsApp }) => attachBmsApp(app))
    .then(() => {
      bootState.ready = true
      bootState.bootError = null
      console.log('BMS app attached — ready')
    })
    .catch((err) => {
      bootState.bootError = err?.stack || err?.message || String(err)
      console.error('[FATAL] BMS app attach failed — /health stays up for ECS:', bootState.bootError)
    })
})

/*
 * Resource-exhaustion limits (slowloris, idle sockets). requestTimeout keeps Node's 5-minute
 * default explicitly; raise HTTP_REQUEST_TIMEOUT_MS only if very large uploads need it.
 */
server.headersTimeout = Number(process.env.HTTP_HEADERS_TIMEOUT_MS || 60_000)
server.requestTimeout = Number(process.env.HTTP_REQUEST_TIMEOUT_MS || 300_000)
// Longer than the AWS ALB idle timeout (60 s) so the ALB never reuses a socket Node just closed.
server.keepAliveTimeout = Number(process.env.HTTP_KEEPALIVE_TIMEOUT_MS || 65_000)
server.maxRequestsPerSocket = Number(process.env.HTTP_MAX_REQUESTS_PER_SOCKET || 1000)

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use.`)
    process.exit(1)
  }
  throw err
})

server.on('clientError', (err, socket) => {
  // Malformed HTTP (bad headers, oversized headers): answer 400 without echoing anything.
  if (socket.writable && !socket.destroyed) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  } else {
    socket.destroy()
  }
})

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[shutdown] ${signal} received — draining connections`)
  bootState.ready = false
  const force = setTimeout(() => {
    console.error('[shutdown] forced exit after timeout')
    process.exit(1)
  }, Number(process.env.SHUTDOWN_TIMEOUT_MS || 25_000))
  force.unref()
  server.close(async () => {
    try {
      const { closePool } = await import('./config/db.js')
      await closePool()
    } catch {
      /* pool not loaded */
    }
    console.log('[shutdown] complete')
    process.exit(0)
  })
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections()
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason?.code || reason?.name || 'Error', String(reason?.message || reason).slice(0, 300))
})
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.stack || err)
  // State may be corrupt: stop accepting work and let ECS / the process manager restart a clean task.
  shutdown('uncaughtException')
  setTimeout(() => process.exit(1), 5000).unref()
})
