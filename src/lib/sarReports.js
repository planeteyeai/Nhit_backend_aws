/**
 * SAR displacement reports in Amazon S3:
 *   upload/download/SAR/{chainage}_SAR_{type}.pdf              (legacy flat)
 *   upload/download/SAR/{project}/{chainage}_SAR_{type}.pdf    (project-wise)
 */
import path from 'path'
import { PDFParse } from 'pdf-parse'
import {
  isStorageEnabled,
  listBucketObjectsUnderPrefix,
  objectExists,
  pipeBucketObjectToResponse,
  readObjectBuffer,
} from './storage.js'

export const SAR_BUCKET_PREFIX = 'upload/download/SAR/'

let catalogCache = { at: 0, files: [] }
let catalogInflight = null
const extractCache = new Map()
const CATALOG_TTL_MS = 5 * 60 * 1000

function extractChainageKey(text) {
  const m = String(text || '').match(/(\d+)\s*\+\s*(\d+)/)
  if (!m) return null
  return `${Number(m[1])}+${Number(m[2])}`
}

function parseObjectEntry(objectEntry) {
  const fullKey = String(objectEntry?.key || '').replace(/\\/g, '/')
  if (!/\.pdf$/i.test(fullKey)) return null
  const rel = fullKey.startsWith(SAR_BUCKET_PREFIX)
    ? fullKey.slice(SAR_BUCKET_PREFIX.length)
    : fullKey
  const parts = rel.split('/').filter(Boolean)
  if (!parts.length) return null
  const name = parts[parts.length - 1]
  if (!/\.pdf$/i.test(name)) return null
  const project = parts.length >= 2 ? parts.slice(0, -1).join('/') : ''
  const chainageKey = extractChainageKey(name)
  if (!chainageKey) return null
  const typeMatch = name.match(/SAR\d*_([A-Za-z]+)\.pdf$/i)
  return {
    file: name,
    relativePath: rel,
    key: fullKey,
    project,
    chainageKey,
    structureType: typeMatch ? typeMatch[1].toUpperCase() : '',
    sizeBytes: Number(objectEntry?.sizeBytes || 0),
  }
}

export function invalidateSarCatalogCache() {
  catalogCache = { at: 0, files: [] }
}

export async function listSarReportFiles() {
  if (!isStorageEnabled()) return []
  if (catalogCache.files.length && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.files
  }
  if (catalogInflight) return catalogInflight
  catalogInflight = (async () => {
    const objects = await listBucketObjectsUnderPrefix(SAR_BUCKET_PREFIX)
    const files = objects.map(parseObjectEntry).filter(Boolean)
    files.sort((a, b) => {
      const p = String(a.project || '').localeCompare(String(b.project || ''))
      if (p !== 0) return p
      return String(a.chainageKey || '').localeCompare(String(b.chainageKey || ''), undefined, {
        numeric: true,
      })
    })
    catalogCache = { at: Date.now(), files }
    return files
  })().finally(() => {
    catalogInflight = null
  })
  return catalogInflight
}

function chainageDigits(value) {
  return String(value || '')
    .replace(/\D/g, '')
    .replace(/^0+/, '')
}

function normalizeProjectToken(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/lakhandon/g, 'lakhnadon')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function projectMatchScore(folderName, projectName) {
  const folder = normalizeProjectToken(folderName)
  const project = normalizeProjectToken(projectName)
  if (!folder || !project) return 0
  if (folder === project) return 100
  if (folder.includes(project) || project.includes(folder)) return 85
  const folderParts = new Set(folder.split(' ').filter((p) => p.length > 2))
  const projectParts = project.split(' ').filter((p) => p.length > 2)
  if (!folderParts.size || !projectParts.length) return 0
  const hits = projectParts.filter((p) => folderParts.has(p)).length
  if (!hits) return 0
  return Math.round((hits / Math.max(folderParts.size, projectParts.length)) * 70)
}

function structureTypeScore(fileType, hint) {
  const a = String(fileType || '').toUpperCase()
  const b = String(hint || '').toUpperCase()
  if (!a || !b) return 0
  if (a === b) return 50
  if (b === 'MA' || b === 'EL') return ['MJB', 'FO', 'VUP', 'ROB'].includes(a) ? 12 : 0
  if (b === 'MI') return ['MNB', 'SC', 'PUP'].includes(a) ? 12 : 0
  if (b === 'CV' || b === 'LC') return ['BXC', 'HPC', 'CV'].includes(a) ? 12 : 0
  return 0
}

function pickBestSarPdf(matches, { projectName = '', structureType = '' } = {}) {
  if (!matches?.length) return null
  if (matches.length === 1) return matches[0]
  let best = null
  let bestScore = -1
  for (const file of matches) {
    // Prefer non-SAR# duplicate naming slightly.
    const base = /SAR\d+_/.test(file.file) ? 0 : 5
    const score =
      base +
      projectMatchScore(file.project, projectName) +
      structureTypeScore(file.structureType, structureType)
    if (score > bestScore) {
      best = file
      bestScore = score
    }
  }
  return best || matches[0]
}

/**
 * Match PDF under upload/download/SAR/{project}/{chainage}_SAR_{TYPE}.pdf
 * using chainage + project folder + structure-type shortcut.
 */
export async function findSarReportByChainage(
  chainage,
  projectName = '',
  structureType = '',
) {
  const files = await listSarReportFiles()
  if (!files.length) return null
  const key = extractChainageKey(chainage)
  let matches = []
  if (key) matches = files.filter((f) => f.chainageKey === key)
  if (!matches.length) {
    const digits = chainageDigits(key || chainage)
    if (digits.length >= 4) {
      matches = files.filter((f) => chainageDigits(f.chainageKey) === digits)
    }
  }
  if (!matches.length) return null
  return pickBestSarPdf(matches, { projectName, structureType })
}

function firstRange(label, block) {
  const re = new RegExp(`${label}[^\\n]{0,80}ranges from[^\\n]{0,40}(-?\\d+(?:\\.\\d+)?)\\s*mm to[^\\n]{0,20}([+\\-]?\\d+(?:\\.\\d+)?)\\s*mm`, 'i')
  const m = String(block || '').match(re)
  if (!m) return null
  return [Number(m[1]), Number(m[2])]
}

function monthlySeries(block) {
  const months = [
    ['january', 'Jan'],
    ['february', 'Feb'],
    ['march', 'Mar'],
    ['april', 'Apr'],
    ['may', 'May'],
    ['june', 'Jun'],
    ['july', 'Jul'],
    ['august', 'Aug'],
    ['september', 'Sep'],
    ['october', 'Oct'],
    ['november', 'Nov'],
    ['december', 'Dec'],
  ]
  const series = []
  for (const [full, short] of months) {
    const re = new RegExp(`${full}[^\\n]{0,40}:([\\s\\S]{0,280}?)(?=\\n•|\\n[A-Z][a-z]+ \\d{4}|A1 |A2 |$)`, 'i')
    const m = String(block || '').match(re)
    if (!m) continue
    const chunk = m[1]
    const vv = chunk.match(/VV[^\\n]{0,80}(~|around|near)?\s*([+\-]?\d+(?:\.\d+)?)(?:\s*[–\-]\s*([+\-]?\d+(?:\.\d+)?))?/i)
    const vh = chunk.match(/VH[^\\n]{0,80}(~|around|near)?\s*([+\-]?\d+(?:\.\d+)?)(?:\s*[–\-]\s*([+\-]?\d+(?:\.\d+)?))?/i)
    const avg = (a, b) => {
      const x = Number(a)
      const y = b != null && b !== '' ? Number(b) : x
      if (!Number.isFinite(x)) return null
      return Number.isFinite(y) ? (x + y) / 2 : x
    }
    series.push({
      period: short,
      label: `${short} ${chunk.match(/20\d{2}/)?.[0] || ''}`.trim(),
      vv: vv ? avg(vv[2], vv[3]) : null,
      vh: vh ? avg(vh[2], vh[3]) : null,
      note: chunk.replace(/\s+/g, ' ').trim().slice(0, 220),
    })
  }
  return series.filter((p) => p.vv != null || p.vh != null)
}

function parsePointBlock(abutment, side, block) {
  const vvRange = firstRange('VV', block) || firstRange('Vertical Displacement', block)
  const vhRange = firstRange('VH', block) || firstRange('Horizontal Displacement', block)
  const series = monthlySeries(block)
  const observations = []
  const vvObs = String(block).match(/Vertical Displacement \(VV\):([\s\S]*?)(?=•\s*Horizontal|Critical Events|$)/i)
  const vhObs = String(block).match(/Horizontal Displacement \(VH\):([\s\S]*?)(?=Critical Events|$)/i)
  if (vvObs) observations.push({ title: 'Vertical Displacement VV', text: vvObs[1].replace(/\s+/g, ' ').trim() })
  if (vhObs) observations.push({ title: 'Horizontal Displacement VH', text: vhObs[1].replace(/\s+/g, ' ').trim() })

  const events = []
  const eventBlock = String(block).match(/Critical Events[\s\S]*$/i)?.[0] || ''
  for (const m of eventBlock.matchAll(/•\s*([A-Z][a-z]+ \d{4}):\s*([^\n•]+)/g)) {
    events.push({ period: m[1], text: m[2].replace(/\s+/g, ' ').trim() })
  }

  const coord = String(block).match(/\((-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\)/)
  return {
    id: `${abutment} ${side}`,
    abutment,
    side,
    schematicPoint: abutment,
    coords: coord ? { lat: Number(coord[1]), lng: Number(coord[2]) } : null,
    vvRange,
    vhRange,
    series,
    observations,
    events,
    raw: String(block).replace(/\s+/g, ' ').trim().slice(0, 2500),
  }
}

function captureNum(text, re) {
  const m = String(text || '').match(re)
  if (!m) return null
  const n = Number(String(m[1]).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function sectionText(text, startRe, endRe) {
  const src = String(text || '')
  const start = src.search(startRe)
  if (start < 0) return ''
  const rest = src.slice(start)
  const end = rest.search(endRe)
  return (end > 0 ? rest.slice(0, end) : rest).replace(/\s+/g, ' ').trim()
}

function datedAxisSeries(block) {
  const series = []
  const re = /([+\-]?\d+(?:\.\d+)?)\s*mm[^\n]{0,24}on\s+(\d{1,2}[- ][A-Za-z]{3,}[- ]\d{2,4})/gi
  let m
  while ((m = re.exec(String(block || '')))) {
    series.push({ date: m[2].replace(/\s+/g, '-'), value: Number(m[1]) })
  }
  return series
}

function parseShmResults(text) {
  const src = String(text || '')
  return {
    fosVv: captureNum(src, /Factor of Safety \(FOS\) VV:\s*\**\s*([\d.]+)/i),
    fosVh: captureNum(src, /Factor of Safety \(FOS\) VH:\s*\**\s*([\d.]+)/i),
    governingFos: captureNum(src, /Governing FOS:\s*\**\s*([\d.]+)/i),
    stabilityVv: captureNum(src, /Percentage Stability VV:\s*\**\s*([\d.]+)/i),
    stabilityVh: captureNum(src, /Percentage Stability VH:\s*\**\s*([\d.]+)/i),
    lifetimeVvYears: captureNum(src, /VV:[^\n]{0,80}?=\s*\**\s*([\d.]+)\s*years/i),
    lifetimeVhYears: captureNum(src, /VH:[^\n]{0,80}?=\s*\**\s*([\d.]+)\s*years/i),
    avgRateVv: captureNum(src, /Average:[\s\S]{0,80}?VV:\s*\**\s*([+\-]?\d+(?:\.\d+)?)\s*mm\/month/i),
    avgRateVh: captureNum(src, /Average:[\s\S]{0,120}?VH:\s*\**\s*([+\-]?\d+(?:\.\d+)?)\s*mm\/month/i),
  }
}

function parseShmPeriodTable(text) {
  const rows = []
  const re =
    /(Jan[–\-].*?Feb\s+\d{4}|Mar[–\-].*?Apr\s+\d{4}|May[–\-].*?Jun\s+\d{4}|Jul[–\-].*?Aug\s+\d{4}|Sep[–\-].*?Oct\s+\d{4}|Nov[–\-].*?Dec\s+\d{4})\s+([+\-]?\d+(?:\.\d+)?\s+to\s+[+\-]?\d+(?:\.\d+)?)\s+([+\-]?\d+(?:\.\d+)?\s+to\s+[+\-]?\d+(?:\.\d+)?)\s+([+\-]?\d+(?:\.\d+)?)\s+([+\-]?\d+(?:\.\d+)?)/gi
  let m
  while ((m = re.exec(String(text || '')))) {
    rows.push({
      period: m[1].replace(/\s+/g, ' ').trim(),
      vv: m[2],
      vh: m[3],
      vvRate: Number(m[4]),
      vhRate: Number(m[5]),
    })
  }
  return rows
}

function parseShmPoint(block) {
  const src = String(block || '')
  const mp =
    src.match(/Monitoring Point:\s*\**\s*([A-Z0-9]+(?:\s+LHS|\s+RHS)?(?:\s+VH\/VV)?)/i)?.[1]?.replace(/\s+/g, ' ').trim() ||
    ''
  const idMatch = mp.match(/^(A\d+|P\d+)\s*(LHS|RHS)?/i)
  const abutment = idMatch ? idMatch[1].toUpperCase() : 'A1'
  const side = idMatch?.[2] ? idMatch[2].toUpperCase() : 'LHS'
  const period =
    src.match(/Monitoring Period:\s*\**\s*([0-9]{1,2}[- ][A-Za-z]{3,}[- ]\d{2,4}\s+to\s+[0-9]{1,2}[- ][A-Za-z]{3,}[- ]\d{2,4})/i)?.[1] ||
    ''

  const vvBlock = sectionText(src, /Vertical Displacement VV/i, /Horizontal Displacement VH|Overall Trend|PERIOD-WISE/i)
  const vhBlock = sectionText(src, /Horizontal Displacement VH/i, /Overall Trend|PERIOD-WISE|RATE OF CHANGE/i)
  const overall = sectionText(src, /Overall Trend/i, /PERIOD-WISE|RATE OF CHANGE/i)

  const observations = []
  if (vvBlock) observations.push({ title: 'Vertical Displacement VV', text: vvBlock.replace(/^Vertical Displacement VV[:\s]*/i, '') })
  if (vhBlock) observations.push({ title: 'Horizontal Displacement VH', text: vhBlock.replace(/^Horizontal Displacement VH[:\s]*/i, '') })
  if (overall) observations.push({ title: 'Overall Trend', text: overall.replace(/^Overall Trend[:\s]*/i, '') })

  const vvDates = datedAxisSeries(vvBlock || src)
  const vhDates = datedAxisSeries(vhBlock)
  const labels = [...new Set([...vvDates, ...vhDates].map((d) => d.date))]
  const series = labels.map((label) => ({
    period: label,
    label,
    vv: vvDates.find((d) => d.date === label)?.value ?? null,
    vh: vhDates.find((d) => d.date === label)?.value ?? null,
  }))

  const comments = []
  const commentBlock = src.match(/#\s*COMMENTS([\s\S]*?)(?:#\s+[A-Z]|$)/i)?.[1] || src.match(/COMMENTS([\s\S]*)$/i)?.[1] || ''
  for (const m of String(commentBlock).matchAll(/[•\-*]\s+([^\n•]+)/g)) {
    comments.push(m[1].replace(/\s+/g, ' ').trim())
  }

  const results = parseShmResults(src)
  const hasResults = Object.values(results).some((v) => v != null)

  return {
    id: `${abutment} ${side}`,
    abutment,
    side,
    schematicPoint: abutment,
    monitoringPoint: mp || `${abutment} ${side} VH/VV`,
    period,
    observations,
    series,
    periodTable: parseShmPeriodTable(src),
    results: hasResults ? results : null,
    comments,
    raw: src.replace(/\s+/g, ' ').trim().slice(0, 4000),
  }
}

function parseShmReports(text) {
  const src = String(text || '')
  if (!/SHM DISPLACEMENT|Monitoring Point:|Governing FOS/i.test(src)) return []
  const parts = src.split(/(?=#\s*SHM DISPLACEMENT ANALYSIS REPORT|Monitoring Point:)/i).filter((p) => /Monitoring Point:/i.test(p))
  const blocks = parts.length ? parts : [src]
  return blocks.map(parseShmPoint).filter((p) => p.monitoringPoint || p.observations.length || p.results)
}

function parseSarText(text, meta) {
  const points = []
  const re =
    /SAR Based Analysis at Abutment\s+(\d)\s+(LHS|RHS):([\s\S]*?)(?=SAR Based Analysis at Abutment|\nANALYSIS\b|$)/gi
  let m
  while ((m = re.exec(String(text || '')))) {
    points.push(parsePointBlock(`A${m[1]}`, m[2].toUpperCase(), m[3]))
  }

  const shmPoints = parseShmReports(text)
  const byId = new Map(points.map((p) => [p.id, p]))
  for (const shm of shmPoints) {
    const existing = byId.get(shm.id)
    byId.set(shm.id, existing ? { ...existing, ...shm, series: shm.series?.length ? shm.series : existing.series, observations: shm.observations?.length ? shm.observations : existing.observations } : shm)
  }

  const conclusion = String(text).match(/Conclusion:([\s\S]{0,900})/i)?.[1]?.replace(/\s+/g, ' ').trim() || ''
  const period =
    String(text).match(/From\s*:\s*([0-9]{1,2}\s+\w+\s+\d{4})\s*To\s*:\s*([0-9]{1,2}\s+\w+\s+\d{4})/i) ||
    String(text).match(/From\s+(\d{1,2}\s+\w+\s+\d{4})\s+to\s+(\d{1,2}\s+\w+\s+\d{4})/i) ||
    String(text).match(/Monitoring Period:\s*\**\s*([0-9]{1,2}[- ][A-Za-z]{3,}[- ]\d{2,4}\s+to\s+[0-9]{1,2}[- ][A-Za-z]{3,}[- ]\d{2,4})/i)
  const length = String(text).match(/Length\s*[–-]\s*([0-9.]+)\s*M/i)?.[1]

  return {
    ...meta,
    period: period ? (period[2] ? `${period[1]} to ${period[2]}` : period[1]) : '',
    lengthM: length ? Number(length) : null,
    conclusion,
    points: [...byId.values()],
  }
}

export async function extractSarReportByChainage(
  chainage,
  projectName = '',
  structureType = '',
) {
  const file = await findSarReportByChainage(chainage, projectName, structureType)
  if (!file) return null
  if (extractCache.has(file.file)) return extractCache.get(file.file)

  const buf = await readObjectBuffer(file.key)
  if (!buf) return null
  const parser = new PDFParse({ data: buf })
  try {
    const result = await parser.getText()
    const parsed = parseSarText(result.text || '', file)
    extractCache.set(file.file, parsed)
    return parsed
  } finally {
    await parser.destroy().catch(() => {})
  }
}

export async function streamSarPdf(res, fileName) {
  const raw = String(fileName || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
  if (!raw || raw.includes('..') || !/\.pdf$/i.test(raw)) return false

  const files = await listSarReportFiles()
  const hit =
    files.find((f) => f.relativePath === raw) ||
    files.find((f) => f.key === `${SAR_BUCKET_PREFIX}${raw}`) ||
    files.find((f) => f.file === path.basename(raw))

  const key = hit?.key || `${SAR_BUCKET_PREFIX}${path.basename(raw)}`
  if (!(await objectExists(key))) return false
  return pipeBucketObjectToResponse(res, key)
}
