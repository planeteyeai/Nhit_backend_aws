/**
 * Bridge distress analysis from LAS — finds distress clusters and overlays them
 * on the ORIGINAL Potree model (no full-bridge recolor).
 */
import { Router } from 'express'
import { spawn } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import fs from 'fs'
import {
  listBucketObjectsUnderPrefix,
  isStorageEnabled,
  objectExists,
  objectSizeBytes,
  readObjectText,
} from '../lib/storage.js'
import { requireAuth } from '../middleware/auth.js'
import {
  extractChainageKey,
  findPotreeModelByChainage,
  potreeModelLeaf,
  chainageFromFolder,
  POTREE_BUCKET_PREFIX,
} from '../lib/potreeModels.js'

const require = createRequire(import.meta.url)
const inspectionStore = require('../pointcloudViewer/lib/inspectionStore.js')

const router = Router()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BACKEND_ROOT = path.resolve(__dirname, '../..')
const CLI_PATH = path.join(BACKEND_ROOT, 'distress_analyze_cli.py')
const DEMO_JSON = path.join(BACKEND_ROOT, 'distress_report_demo.json')
const LOCAL_LAS = path.join(BACKEND_ROOT, 'bridge_distress_colored.las')

const DEFAULT_PREFIX = String(process.env.DISTRESS_LAS_PREFIX || 'upload/model_3d/').replace(/^\/+/, '')
/** Max LAS size for distress analyze (download + chunked sample). */
const MAX_LAS_BYTES = Number(process.env.DISTRESS_MAX_LAS_BYTES) || 50 * 1024 * 1024 * 1024
const MAX_LAS_GB = Math.round((MAX_LAS_BYTES / (1024 * 1024 * 1024)) * 10) / 10
const DISTRESS_CACHE_DIR = path.join(BACKEND_ROOT, 'tmp', 'distress-cache')
const DISTRESS_JOBS_DIR = path.join(BACKEND_ROOT, 'tmp', 'distress-jobs')

/** Only one heavy analyze at a time — prevents :8080 OOM / ECONNRESET. */
let analyzeInFlight = null
const jobs = new Map()
/** Large LAS download + sample can exceed 20 min; keep generous. */
const PYTHON_TIMEOUT_MS = Number(process.env.DISTRESS_PYTHON_TIMEOUT_MS) || 2_700_000
const JOB_STALE_MS = Number(process.env.DISTRESS_JOB_STALE_MS) || 2_700_000

function ensureJobsDir() {
  try {
    fs.mkdirSync(DISTRESS_JOBS_DIR, { recursive: true })
  } catch {
    /* ignore */
  }
}

function jobPath(id) {
  return path.join(DISTRESS_JOBS_DIR, `${id}.json`)
}

function writeJob(job) {
  jobs.set(job.id, job)
  ensureJobsDir()
  try {
    fs.writeFileSync(jobPath(job.id), JSON.stringify(job), 'utf8')
  } catch (e) {
    console.warn('[distress] job write failed:', e.message)
  }
}

function readJob(id) {
  if (jobs.has(id)) return jobs.get(id)
  try {
    const raw = fs.readFileSync(jobPath(id), 'utf8')
    const job = JSON.parse(raw)
    jobs.set(id, job)
    return job
  } catch {
    return null
  }
}

function newJobId() {
  return `dj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function jobAgeMs(job) {
  const t = Date.parse(job?.startedAt || '')
  return Number.isFinite(t) ? Date.now() - t : 0
}

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isFinite(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch {
    return false
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

const resumingJobs = new Set()

/** Mark truly dead jobs as error; keep live detached Python jobs alive across restarts. */
function reclaimOrphanJobs() {
  ensureJobsDir()
  let files = []
  try {
    files = fs.readdirSync(DISTRESS_JOBS_DIR).filter((f) => f.endsWith('.json') && !f.includes('.tmp'))
  } catch {
    return
  }
  for (const f of files) {
    const id = f.replace(/\.json$/i, '')
    // force disk read
    jobs.delete(id)
    const job = readJob(id)
    if (!job) continue
    const active = job.status === 'running' || job.status === 'queued'
    if (!active) continue

    const livePy = isPidAlive(job.pythonPid)
    const hasPyReport = !!job.python_report
    const stale = jobAgeMs(job) > JOB_STALE_MS

    if (livePy || hasPyReport) {
      // Detached worker still going / finished — reattach after Node --watch restart
      if (!analyzeInFlight) analyzeInFlight = job.id
      if (!resumingJobs.has(job.id)) {
        resumingJobs.add(job.id)
        setImmediate(() => {
          resumeDetachedJob(job.id).finally(() => resumingJobs.delete(job.id))
        })
      }
      continue
    }

    const orphaned = analyzeInFlight !== job.id
    if (!orphaned && !stale) continue
    writeJob({
      ...job,
      status: 'error',
      phase: 'error',
      finishedAt: new Date().toISOString(),
      error: stale
        ? `Analysis timed out after ${Math.round(JOB_STALE_MS / 60000)} min. Retry Analyze.`
        : 'Analysis interrupted. Retry — cached LAS makes the next run faster.',
    })
    if (analyzeInFlight === job.id) analyzeInFlight = null
  }
}

function formatGb(bytes) {
  return Math.round((Number(bytes) / (1024 * 1024 * 1024)) * 100) / 100
}

function autoSampleRate(sizeBytes, requested) {
  const sizeMb = sizeBytes / 1e6
  const auto =
    sizeMb > 20000
      ? 5000
      : sizeMb > 10000
        ? 3500
        : sizeMb > 8000
          ? 2500
          : sizeMb > 2000
            ? 1200
            : sizeMb > 800
              ? 600
              : sizeMb > 300
                ? 250
                : requested
  return Math.max(requested, auto)
}

/** Exact Superstructure OT distress dropdown (ObservationTable.jsx). */
const POTREE_DISTRESS_TYPES = [
  'Honeycombing',
  'Delamination',
  'Spalling',
  'Scaling',
  'Corrosion',
  'Efflorescence',
  'Leaching',
  'Seepage Marks',
  'Cracking',
  'Settlement',
  'Scour',
  'Tilting',
  'Rusting in Exposed Steel',
  'Strains',
  'Movements',
  'Vegetation Growth',
  'Hollow Section',
  'Steel Exposed',
  'Other Damages',
  'Abnormal',
  'Transverse Crack',
  'Longitudinal Crack',
  'Hairline Crack',
  'Diagonal Crack',
  'Exposed Reinforcement',
  'Rusting',
  'Bar Diameter Reduction',
  'Wear of Deck Surface',
  'Surface Stains',
  'Rust Stains',
  'Damage Due to Moving Vehicle',
  'Accumulation of Silt and Debris',
  'Buckling',
  'Kinking',
  'Warping',
  'Waviness',
  'Apparent Fracture',
  'Excessive Wear',
  'Excessive Loss of Camber',
  'Excessive Deflections/Deformations',
  'Cracks Around Anchorage Zone',
  'Drainage of Spandrel Fillings Damaged',
]

/**
 * Gemini confirm: reject false positives (parapet/ground/noise) + refine type.
 * Optional top-down heightmap PNG per cluster improves judgment.
 */
async function confirmClustersWithGemini(clusters) {
  if (!Array.isArray(clusters) || clusters.length === 0) {
    return { clusters: [], rejected: 0, confirmed: 0 }
  }
  const apiKey = String(process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return { clusters, rejected: 0, confirmed: clusters.length, skipped: 'no_api_key' }
  }

  const allowed = new Set(POTREE_DISTRESS_TYPES)
  const summaries = clusters.map((c, i) => ({
    id: i + 1,
    heuristic_type: c.type,
    severity: c.severity,
    point_count: c.point_count,
    strength: c.strength,
    roughness_mean: c.roughness_mean,
    size_m: {
      x: Number(c.bbox?.sizeX) || 0,
      y: Number(c.bbox?.sizeY) || 0,
      z: Number(c.bbox?.sizeZ) || 0,
    },
    has_heightmap: Boolean(c.heightmap_png_b64),
  }))

  const parts = [
    {
      text: `You are a bridge inspection expert. These candidates are from LiDAR on the bridge DECK.

Goal: find real structural/surface distress that inspectors record in the Observation Table (OT).

For each region decide:
- keep: true if it is plausible OT distress on the deck (do NOT drop borderline real defects — prefer recall of real damage)
- keep: false ONLY for clear parapet/rail, ground, vegetation, abutment edge, or pure scanner noise / healthy flat concrete
- type: MUST be exactly one label from this OT Superstructure dropdown list:
${POTREE_DISTRESS_TYPES.join(' | ')}
- confidence: High|Medium|Low
- reason: short

Prefer OT labels like: Cracking, Longitudinal Crack, Transverse Crack, Hairline Crack, Diagonal Crack, Spalling, Delamination, Scaling, Honeycombing, Wear of Deck Surface, Corrosion, Efflorescence, Hollow Section, Excessive Deflections/Deformations, Other Damages.

Attached images (when present) are top-down height heatmaps (blue=low, red=high).

Regions JSON:
${JSON.stringify(summaries)}

Return ONLY JSON:
{"results":[{"id":1,"keep":true,"type":"Spalling","confidence":"Medium","reason":"..."},...]}
Same length/order as regions. No markdown.`,
    },
  ]

  // Cap images — too many large payloads can stall/kill the request
  let imgs = 0
  for (let i = 0; i < clusters.length && imgs < 8; i++) {
    const b64 = String(clusters[i]?.heightmap_png_b64 || '').trim()
    if (!b64 || b64.length > 120_000) continue
    parts.push({ text: `Heightmap for region id=${i + 1}:` })
    parts.push({ inlineData: { mimeType: 'image/png', data: b64 } })
    imgs += 1
  }

  try {
    const model = 'gemini-3.5-flash'
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
    const upstream = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
      }),
    })
    const json = await upstream.json().catch(() => ({}))
    if (!upstream.ok) {
      console.warn('[distress] gemini confirm failed:', json?.error?.message || upstream.status)
      return { clusters, rejected: 0, confirmed: clusters.length, skipped: 'gemini_error' }
    }
    const text =
      json?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('\n') || ''
    const match = text.match(/\{[\s\S]*\}/)
    const parsed = match ? JSON.parse(match[0]) : null
    const results = Array.isArray(parsed?.results) ? parsed.results : []
    if (!results.length) {
      return { clusters, rejected: 0, confirmed: clusters.length, skipped: 'empty_results' }
    }

    const kept = []
    let rejected = 0
    for (let i = 0; i < clusters.length; i++) {
      const r = results[i] || results.find((x) => Number(x?.id) === i + 1) || {}
      const keep = r.keep === true || r.keep === 'true' || r.keep === 1
      if (!keep) {
        rejected += 1
        continue
      }
      const t = String(r.type || clusters[i].type || 'Other').trim()
      kept.push({
        ...clusters[i],
        type: allowed.has(t) ? t : clusters[i].type || 'Other',
        type_source: 'gemini_confirm',
        gemini_confidence: r.confidence || null,
        gemini_reason: r.reason || null,
      })
    }
    // Safety: if Gemini rejects everything, keep strongest few geometry hits
    if (!kept.length && clusters.length) {
      const fallback = [...clusters]
        .sort((a, b) => (Number(b.strength) || 0) - (Number(a.strength) || 0))
        .slice(0, Math.min(5, clusters.length))
        .map((c) => ({ ...c, type_source: 'geometry_fallback' }))
      return { clusters: fallback, rejected, confirmed: fallback.length, skipped: 'all_rejected_fallback' }
    }
    return { clusters: kept, rejected, confirmed: kept.length }
  } catch (e) {
    console.warn('[distress] gemini confirm error:', e.message)
    return { clusters, rejected: 0, confirmed: clusters.length, skipped: 'exception' }
  }
}

/**
 * Spawn Python detached so `node --watch` restarts do not kill multi‑GB downloads.
 * Progress + final report are written to the job JSON by the CLI.
 */
function startDetachedPython(jobId, payload) {
  ensureJobsDir()
  const jPath = jobPath(jobId)
  const payloadPath = path.join(DISTRESS_JOBS_DIR, `${jobId}.in.json`)
  const logPath = path.join(DISTRESS_JOBS_DIR, `${jobId}.log`)
  const body = { ...payload, job_file: jPath }
  fs.writeFileSync(payloadPath, JSON.stringify(body), 'utf8')

  const outFd = fs.openSync(logPath, 'a')
  const child = spawn('python', ['-u', CLI_PATH], {
    cwd: BACKEND_ROOT,
    env: {
      ...process.env,
      PYTHONUNBUFFERED: '1',
      OMP_NUM_THREADS: '2',
      DISTRESS_PAYLOAD_FILE: payloadPath,
      DISTRESS_JOB_FILE: jPath,
    },
    windowsHide: true,
    detached: true,
    stdio: ['ignore', outFd, outFd],
  })
  child.unref()
  try {
    fs.closeSync(outFd)
  } catch {
    /* ignore */
  }

  const prev = readJob(jobId) || {}
  writeJob({
    ...prev,
    id: jobId,
    status: 'running',
    phase: 'python',
    pythonPid: child.pid,
    updatedAt: new Date().toISOString(),
  })
  return child.pid
}

async function waitForPythonReport(jobId, timeoutMs = PYTHON_TIMEOUT_MS) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    await sleep(2000)
    jobs.delete(jobId)
    const job = readJob(jobId)
    if (!job) continue
    if (job.python_error) throw new Error(job.python_error)
    if (job.python_report) return job.python_report
    if (job.pythonPid && !isPidAlive(job.pythonPid)) {
      // allow brief flush window
      await sleep(1500)
      jobs.delete(jobId)
      const again = readJob(jobId)
      if (again?.python_report) return again.python_report
      throw new Error(again?.python_error || 'Python process exited before writing a report')
    }
  }
  throw new Error(`Distress analysis timed out after ${Math.round(timeoutMs / 1000)}s`)
}

async function runPythonCli(payload, { jobId, timeoutMs = PYTHON_TIMEOUT_MS } = {}) {
  if (!jobId || jobId === 'sync') {
    // Sync/local tiny path: still use attached spawn for simplicity
    return new Promise((resolve, reject) => {
      const child = spawn('python', ['-u', CLI_PATH], {
        cwd: BACKEND_ROOT,
        env: { ...process.env, PYTHONUNBUFFERED: '1', OMP_NUM_THREADS: '2' },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        try {
          child.kill('SIGTERM')
        } catch {
          /* ignore */
        }
        reject(new Error(`Distress analysis timed out after ${Math.round(timeoutMs / 1000)}s`))
      }, timeoutMs)
      child.stdout.on('data', (c) => {
        stdout += c.toString()
      })
      child.stderr.on('data', (c) => {
        stderr += c.toString()
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        const lines = stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.startsWith('{'))
        let parsed = null
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          try {
            const obj = JSON.parse(lines[i])
            if (obj?.error) {
              parsed = obj
              break
            }
            if (obj?.sampled_points != null || obj?.distress_percent != null || obj?.clusters) {
              parsed = obj
              break
            }
          } catch {
            /* continue */
          }
        }
        if (parsed?.error || code !== 0 || !parsed) {
          reject(new Error(parsed?.error || stderr.trim() || `Python exited with code ${code}`))
          return
        }
        resolve(parsed)
      })
      child.stdin.write(JSON.stringify(payload))
      child.stdin.end()
    })
  }

  const existing = readJob(jobId)
  if (existing?.python_report) return existing.python_report
  if (existing?.pythonPid && isPidAlive(existing.pythonPid)) {
    return waitForPythonReport(jobId, timeoutMs)
  }
  startDetachedPython(jobId, payload)
  return waitForPythonReport(jobId, timeoutMs)
}

async function readPotreeOffset(folder) {
  const leaf = potreeModelLeaf(folder) || folder
  const candidates = [
    `${POTREE_BUCKET_PREFIX}${folder}/metadata.json`,
    folder !== leaf ? `${POTREE_BUCKET_PREFIX}${leaf}/metadata.json` : null,
  ].filter(Boolean)
  // Nested project/model: also try listing via find when flat path fails
  for (const key of candidates) {
    try {
      const raw = await readObjectText(key)
      if (!raw) continue
      const meta = JSON.parse(raw)
      const off = meta?.offset
      if (Array.isArray(off) && off.length >= 3) {
        return [Number(off[0]) || 0, Number(off[1]) || 0, Number(off[2]) || 0]
      }
    } catch (e) {
      console.warn('[distress] metadata offset read failed:', key, e.message)
    }
  }
  try {
    const ch = chainageFromFolder(folder) || extractChainageKey(leaf)
    const potree = ch ? await findPotreeModelByChainage(ch) : null
    if (potree?.folder && potree.folder !== folder) {
      const raw = await readObjectText(`${POTREE_BUCKET_PREFIX}${potree.folder}/metadata.json`)
      const meta = raw ? JSON.parse(raw) : null
      const off = meta?.offset
      if (Array.isArray(off) && off.length >= 3) {
        return [Number(off[0]) || 0, Number(off[1]) || 0, Number(off[2]) || 0]
      }
    }
  } catch {
    /* ignore */
  }
  return [0, 0, 0]
}

/**
 * Store LAS absolute XYZ (same frame as Potree metadata.boundingBox).
 * Only add Potree offset when the sample is clearly local while offset is UTM-scale.
 */
function toWorldCluster(cluster, origin) {
  const [ox, oy, oz] = Array.isArray(origin) ? origin : [0, 0, 0]
  let sample = (cluster.point_sample || []).map((p) => [
    Number(p[0]) || 0,
    Number(p[1]) || 0,
    Number(p[2]) || 0,
  ])
  const c = cluster.center || {}
  const b = cluster.bbox || {}
  let minX = Number(b.minX) || 0
  let minY = Number(b.minY) || 0
  let minZ = Number(b.minZ) || 0
  let maxX = Number(b.maxX) || 0
  let maxY = Number(b.maxY) || 0
  let maxZ = Number(b.maxZ) || 0
  let centerX = Number(b.centerX ?? c.x) || (minX + maxX) * 0.5
  let centerY = Number(b.centerY ?? c.y) || (minY + maxY) * 0.5
  let centerZ = Number(b.centerZ ?? c.z) || (minZ + maxZ) * 0.5
  const sizeX = Number(b.sizeX) || Math.max(0, maxX - minX)
  const sizeY = Number(b.sizeY) || Math.max(0, maxY - minY)
  const sizeZ = Number(b.sizeZ) || Math.max(0, maxZ - minZ)

  const s0 = sample[0]
  const sampleHyp = s0 ? Math.hypot(Number(s0[0]) || 0, Number(s0[1]) || 0) : Math.hypot(centerX, centerY)
  const originHyp = Math.hypot(ox, oy)
  // Local LAS (~tens of m) + UTM Potree offset → uplift to absolute
  if (sampleHyp < 5000 && originHyp > 10000) {
    sample = sample.map((p) => [p[0] + ox, p[1] + oy, p[2] + oz])
    minX += ox
    maxX += ox
    minY += oy
    maxY += oy
    minZ += oz
    maxZ += oz
    centerX += ox
    centerY += oy
    centerZ += oz
  }

  const bbox = { minX, minY, minZ, maxX, maxY, maxZ, centerX, centerY, centerZ, sizeX, sizeY, sizeZ }
  const dtype = cluster.type || 'Other'
  return {
    type: dtype,
    severity: cluster.severity || 'Medium',
    confidence: cluster.type_source === 'gemini' ? 'Medium' : 'Low',
    note: `Auto ${dtype} from point-cloud roughness (${cluster.point_count || sample.length} pts; ${cluster.type_source || 'geometry_heuristic'})`,
    pointCount: cluster.point_count || sample.length,
    tool: 'distress-highlighter',
    autoRoughness: true,
    regionKind: 'aabb',
    coordSpace: 'world',
    bbox,
    center: {
      x: centerX,
      y: centerY,
      z: centerZ,
      local: { x: centerX - ox, y: centerY - oy, z: centerZ - oz },
    },
    measurements: {
      length: Math.max(sizeX, sizeY),
      width: Math.min(sizeX, sizeY),
      height: sizeZ,
      area: sizeX * sizeY,
    },
    pointSample: sample,
  }
}

async function replaceAutoDistressOnPotree(folder, clusters, origin, userLabel) {
  // Viewer derivePointCloudId() uses the LEAF folder only — must match or overlays never load.
  const leaf = potreeModelLeaf(folder) || path.basename(String(folder || ''))
  const projectId = leaf
  const legacyId = String(folder || '').replace(/\\/g, '/') // nested Project/model → was wrongly used before
  await inspectionStore.createOrUpdateProject(
    {
      projectId,
      title: `${leaf} · auto distress`,
      cloudName: leaf,
      localOrigin: origin,
      metadataUrl: null,
    },
    userLabel || 'distress-auto',
  )

  // Remove previous auto overlays (leaf id + legacy nested id)
  const idsToClean = new Set([projectId])
  if (legacyId && legacyId !== projectId) idsToClean.add(legacyId)
  if (legacyId.includes('/')) idsToClean.add(legacyId.replace(/\//g, '_'))
  for (const pid of idsToClean) {
    try {
      const existing = await inspectionStore.getProject(pid)
      for (const d of existing?.distress || []) {
        if (d?.autoRoughness || String(d?.id || '').startsWith('AUTO-')) {
          try {
            await inspectionStore.deleteDistress(pid, d.id)
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  // Prefer stronger findings only (skip weak Low unless nothing else)
  const strong = clusters.filter((c) => {
    const sev = String(c.severity || '')
    const strength = Number(c.strength) || 0
    return sev !== 'Low' || strength >= 1.4
  })
  const use = strong.length ? strong : clusters.slice(0, 8)

  const saved = []
  let i = 0
  for (const cluster of use) {
    i += 1
    const record = toWorldCluster(cluster, origin)
    record.id = `AUTO-${String(i).padStart(3, '0')}`
    record.regionKind = 'aabb'
    const out = await inspectionStore.saveDistress(projectId, record, userLabel || 'distress-auto')
    saved.push({
      id: out.id,
      type: out.type || record.type,
      severity: out.severity,
      pointCount: out.pointCount,
    })
  }
  return saved
}

/** GET /distress/bridges */
router.get('/distress/bridges', requireAuth, async (_req, res) => {
  try {
    if (!isStorageEnabled()) {
      const local = []
      if (fs.existsSync(LOCAL_LAS)) {
        local.push({
          name: path.basename(LOCAL_LAS),
          project: 'local',
          s3_key: `local:${path.basename(LOCAL_LAS)}`,
          size_mb: Math.round((fs.statSync(LOCAL_LAS).size / 1024 / 1024) * 10) / 10,
          local: true,
        })
      }
      return res.json({ bridges: local, source: 'local' })
    }

    const objects = await listBucketObjectsUnderPrefix(DEFAULT_PREFIX)
    const bridges = objects
      .filter((o) => {
        const key = String(o.key || '')
        return key.toLowerCase().endsWith('.las') && Number(o.sizeBytes) > 0
      })
      .map((o) => {
        const key = String(o.key)
        const parts = key.split('/')
        const name = parts[parts.length - 1] || key
        const project = parts.length >= 3 ? parts[2] : ''
        const sizeBytes = Number(o.sizeBytes) || 0
        return {
          name,
          project,
          s3_key: key,
          size_mb: Math.round((sizeBytes / 1024 / 1024) * 10) / 10,
          size_gb: formatGb(sizeBytes),
          over_limit: sizeBytes > MAX_LAS_BYTES,
          chainage_key: extractChainageKey(name),
        }
      })
      .sort((a, b) => {
        const p = a.project.localeCompare(b.project)
        return p !== 0 ? p : a.name.localeCompare(b.name)
      })

    return res.json({
      bridges,
      count: bridges.length,
      prefix: DEFAULT_PREFIX,
      max_las_gb: MAX_LAS_GB,
    })
  } catch (e) {
    console.error('[distress/bridges]', e)
    return res.status(500).json({ error: e.message || 'Failed to list LAS files' })
  }
})

async function runAnalyzeJob({
  s3Key,
  sampleRate,
  roughnessPercentile,
  overlayPotree,
  userLabel,
  jobId,
}) {
  let payload
  let chainageHint = extractChainageKey(s3Key)

  if (s3Key.startsWith('local:')) {
    const localName = s3Key.slice('local:'.length)
    const localPath = path.join(BACKEND_ROOT, localName)
    if (!fs.existsSync(localPath)) throw new Error(`Local LAS not found: ${localName}`)
    const localBytes = fs.statSync(localPath).size
    if (localBytes > MAX_LAS_BYTES) {
      throw new Error(`LAS is ${formatGb(localBytes)} GB; max allowed is ${MAX_LAS_GB} GB`)
    }
    chainageHint = extractChainageKey(localName)
    payload = {
      local_path: localPath,
      sample_rate: autoSampleRate(localBytes, sampleRate),
      roughness_percentile: roughnessPercentile,
      emit_clusters: overlayPotree,
      cluster_cell: 0.45,
      deck_mask: true,
    }
  } else {
    if (!(await objectExists(s3Key))) throw new Error(`S3 key not found: ${s3Key}`)
    const sizeBytes = await objectSizeBytes(s3Key)
    if (sizeBytes > MAX_LAS_BYTES) {
      throw new Error(`LAS is ${formatGb(sizeBytes)} GB; max allowed is ${MAX_LAS_GB} GB`)
    }
    try {
      fs.mkdirSync(DISTRESS_CACHE_DIR, { recursive: true })
    } catch {
      /* ignore */
    }
    const rate = autoSampleRate(sizeBytes, sampleRate)
    console.log(
      `[distress/analyze] job=${jobId} s3=${s3Key} size=${formatGb(sizeBytes)}GB sample_rate=${rate}`,
    )
    payload = {
      s3_key: s3Key,
      cache_dir: DISTRESS_CACHE_DIR,
      sample_rate: rate,
      roughness_percentile: roughnessPercentile,
      emit_clusters: overlayPotree,
      cluster_cell: 0.45,
      deck_mask: true,
    }
  }

  const prevJob = jobId && jobId !== 'sync' ? readJob(jobId) : null
  writeJob({
    id: jobId,
    status: 'running',
    phase: prevJob?.python_report ? 'overlay' : 'python',
    s3_key: s3Key,
    startedAt: prevJob?.startedAt || new Date().toISOString(),
    pythonPid: prevJob?.pythonPid,
    python_report: prevJob?.python_report,
  })

  const report = await runPythonCli(payload, {
    jobId,
    timeoutMs: PYTHON_TIMEOUT_MS,
  })
  report.chainage_key = chainageHint || extractChainageKey(report.bridge_name) || null

  if (overlayPotree) {
    writeJob({
      id: jobId,
      status: 'running',
      phase: 'overlay',
      s3_key: s3Key,
      startedAt: jobs.get(jobId)?.startedAt,
    })
    const chainage = report.chainage_key
    if (!chainage) {
      report.potree_error =
        'Could not read chainage from LAS name — cannot match original Potree model.'
    } else {
      const potree = await findPotreeModelByChainage(chainage)
      if (!potree?.folder) {
        report.potree_error =
          `No original Potree model found for chainage ${chainage}. Convert this bridge LAS to Potree first (Projects & 3D Models), then re-run Analyze.`
      } else {
        const origin = await readPotreeOffset(potree.folder)
        let clusters = Array.isArray(report.clusters) ? report.clusters : []
        try {
          writeJob({
            id: jobId,
            status: 'running',
            phase: 'gemini',
            s3_key: s3Key,
            cluster_count: clusters.length,
            startedAt: jobs.get(jobId)?.startedAt,
          })
          const confirmed = await confirmClustersWithGemini(clusters)
          clusters = confirmed.clusters || []
          report.gemini_confirmed = confirmed.confirmed ?? clusters.length
          report.gemini_rejected = confirmed.rejected ?? 0
          if (confirmed.skipped) report.gemini_note = confirmed.skipped

          const typeCounts = {}
          for (const c of clusters) {
            const t = c.type || 'Other'
            typeCounts[t] = (typeCounts[t] || 0) + 1
          }
          report.type_counts = typeCounts
          report.distress_types = POTREE_DISTRESS_TYPES
          report.cluster_count = clusters.length

          for (const c of clusters) delete c.heightmap_png_b64

          const saved = await replaceAutoDistressOnPotree(
            potree.folder,
            clusters,
            origin,
            userLabel || 'distress-auto',
          )
          report.potree_folder = potree.folder
          report.potree_name = potree.name || potree.folder
          report.potree_project = potree.project || ''
          report.overlay_count = saved.length
          report.overlay_ids = saved.map((s) => s.id)
          report.overlay_types = saved.map((s) => ({
            id: s.id,
            type: s.type || clusters[0]?.type,
            severity: s.severity,
          }))
          delete report.clusters
        } catch (e) {
          console.error('[distress] overlay save failed:', e)
          report.potree_error = e.message || String(e)
        }
      }
    }
  }

  return report
}

/**
 * POST /distress/analyze
 * Async job: returns { job_id } immediately. Poll GET /distress/analyze/:jobId
 * so long Python runs do not hold the HTTP socket (avoids ECONNRESET / unreachable).
 */
router.post('/distress/analyze', requireAuth, async (req, res) => {
  const s3Key = String(req.body?.s3_key || '').trim().replace(/\\/g, '/')
  const sampleRate = Math.max(1, Number(req.body?.sample_rate) || 100)
  const roughnessPercentile = Math.min(99, Math.max(1, Number(req.body?.roughness_percentile) || 90))
  const forceDemo = ['1', 'true', 'yes'].includes(String(req.body?.demo || '').toLowerCase())
  const overlayPotree = !['0', 'false', 'no'].includes(String(req.body?.overlay_potree ?? 'true').toLowerCase())
  const sync = ['1', 'true', 'yes'].includes(String(req.body?.sync || '').toLowerCase())

  try {
    if (forceDemo || s3Key === 'demo') {
      if (!fs.existsSync(DEMO_JSON)) {
        return res.status(404).json({ error: 'Demo report not found' })
      }
      const demo = JSON.parse(fs.readFileSync(DEMO_JSON, 'utf8'))
      return res.json({ ...demo, demo: true })
    }

    if (!s3Key) {
      return res.status(400).json({ error: 's3_key is required' })
    }
    if (!fs.existsSync(CLI_PATH)) {
      return res.status(503).json({ error: 'distress_analyze_cli.py missing on server' })
    }
    reclaimOrphanJobs()
    if (analyzeInFlight) {
      const active = readJob(analyzeInFlight)
      if (!active || active.status === 'done' || active.status === 'error' || jobAgeMs(active) > JOB_STALE_MS) {
        analyzeInFlight = null
      }
    }
    if (analyzeInFlight) {
      return res.status(409).json({
        error: 'Another distress analysis is already running. Wait for it to finish, then retry.',
        job_id: analyzeInFlight,
      })
    }

    // Optional sync path for tiny/local tests only
    if (sync) {
      req.setTimeout?.(1_200_000)
      res.setTimeout?.(1_200_000)
      analyzeInFlight = s3Key
      try {
        const report = await runAnalyzeJob({
          s3Key,
          sampleRate,
          roughnessPercentile,
          overlayPotree,
          userLabel: req.user?.email || req.user?.username || 'distress-auto',
          jobId: 'sync',
        })
        return res.json(report)
      } finally {
        analyzeInFlight = null
      }
    }

    const jobId = newJobId()
    analyzeInFlight = jobId
    writeJob({
      id: jobId,
      status: 'queued',
      phase: 'queued',
      s3_key: s3Key,
      startedAt: new Date().toISOString(),
    })

    // Fire-and-forget — keep :8080 free for health/proxy
    setImmediate(() => {
      runAnalyzeJob({
        s3Key,
        sampleRate,
        roughnessPercentile,
        overlayPotree,
        userLabel: req.user?.email || req.user?.username || 'distress-auto',
        jobId,
      })
        .then((report) => {
          writeJob({
            id: jobId,
            status: 'done',
            phase: 'done',
            s3_key: s3Key,
            startedAt: jobs.get(jobId)?.startedAt,
            finishedAt: new Date().toISOString(),
            report,
          })
        })
        .catch((e) => {
          console.error('[distress/analyze] job failed:', e)
          writeJob({
            id: jobId,
            status: 'error',
            phase: 'error',
            s3_key: s3Key,
            startedAt: jobs.get(jobId)?.startedAt,
            finishedAt: new Date().toISOString(),
            error: e.message || String(e),
          })
        })
        .finally(() => {
          if (analyzeInFlight === jobId) analyzeInFlight = null
        })
    })

    return res.status(202).json({
      job_id: jobId,
      status: 'queued',
      message: 'Distress analysis started. Poll GET /distress/analyze/' + jobId,
    })
  } catch (e) {
    analyzeInFlight = null
    console.error('[distress/analyze]', e)
    return res.status(500).json({ error: e.message || 'Distress analysis failed' })
  }
})

/** Continue a detached Python job after Node --watch restart. */
async function resumeDetachedJob(jobId) {
  const job = readJob(jobId)
  if (!job?.s3_key) return
  if (job.status === 'done' || job.status === 'error') return
  analyzeInFlight = jobId
  console.log(`[distress] resuming job ${jobId} (pid=${job.pythonPid || '-'} report=${!!job.python_report})`)
  try {
    const report = await runAnalyzeJob({
      s3Key: job.s3_key,
      sampleRate: 80,
      roughnessPercentile: 90,
      overlayPotree: true,
      userLabel: 'distress-auto',
      jobId,
    })
    writeJob({
      id: jobId,
      status: 'done',
      phase: 'done',
      s3_key: job.s3_key,
      startedAt: job.startedAt,
      finishedAt: new Date().toISOString(),
      report,
    })
  } catch (e) {
    console.error('[distress] resume failed:', e)
    writeJob({
      id: jobId,
      status: 'error',
      phase: 'error',
      s3_key: job.s3_key,
      startedAt: job.startedAt,
      finishedAt: new Date().toISOString(),
      error: e.message || String(e),
    })
  } finally {
    if (analyzeInFlight === jobId) analyzeInFlight = null
  }
}

// After helpers exist: reclaim / resume any live detached workers
reclaimOrphanJobs()

/** GET /distress/analyze/:jobId — poll async job */
router.get('/distress/analyze/:jobId', requireAuth, (req, res) => {
  const jobId = String(req.params.jobId || '').trim()
  if (!jobId) return res.status(400).json({ error: 'jobId required' })
  let job = readJob(jobId)
  if (!job) return res.status(404).json({ error: 'Job not found' })
  // Expire orphaned/stale running jobs so the UI does not spin forever
  if (
    (job.status === 'running' || job.status === 'queued') &&
    (analyzeInFlight !== jobId || jobAgeMs(job) > JOB_STALE_MS)
  ) {
    reclaimOrphanJobs()
    job = readJob(jobId) || job
  }
  if (job.status === 'done') {
    return res.json({ job_id: jobId, status: 'done', phase: 'done', ...(job.report || {}) })
  }
  if (job.status === 'error') {
    return res.status(500).json({
      job_id: jobId,
      status: 'error',
      error: job.error || 'Distress analysis failed',
    })
  }
  return res.json({
    job_id: jobId,
    status: job.status || 'running',
    phase: job.phase || 'running',
    s3_key: job.s3_key,
    cluster_count: job.cluster_count,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    progress: job.progress || null,
  })
})

export default router
