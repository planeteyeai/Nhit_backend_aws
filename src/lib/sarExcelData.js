/**
 * InSAR Excel workbooks in Amazon S3:
 *   upload/download/SAR EXCEL DATA/{project}/{TYPE} CH-{chainage}.xlsx
 *   upload/download/SAR EXCEL DATA/{project}/{TYPE} CH {chainage}.xlsx
 */
import {
  isStorageEnabled,
  listBucketObjectsUnderPrefix,
  readObjectBuffer,
} from './storage.js'

export const SAR_EXCEL_PREFIX = 'upload/download/SAR EXCEL DATA/'

let catalogCache = { at: 0, files: [] }
let catalogInflight = null
const CATALOG_TTL_MS = 5 * 60 * 1000

function extractChainageKey(text) {
  const s = String(text || '').trim()
  const plusMatch = s.match(/(\d+)\s*\+\s*(\d+)/)
  if (plusMatch) return `${Number(plusMatch[1])}+${Number(plusMatch[2])}`

  const digits = s.replace(/\D/g, '')
  if (digits.length >= 4 && !/\+/.test(s)) {
    // Prefer km+mmm when meters look like 3 digits (common in SAR Excel names).
    if (digits.length === 5) return `${Number(digits.slice(0, 2))}+${Number(digits.slice(2))}`
    if (digits.length === 6) return `${Number(digits.slice(0, 3))}+${Number(digits.slice(3))}`
    if (digits.length === 7) return `${Number(digits.slice(0, 4))}+${Number(digits.slice(4))}`
    const mid = Math.max(2, Math.floor(digits.length / 2))
    return `${Number(digits.slice(0, mid))}+${Number(digits.slice(mid))}`
  }
  return null
}

/** "71+565" / "0071565" / "71565" → "71565" for equality checks. */
function chainageDigits(value) {
  const key = extractChainageKey(value)
  const raw = key ? key.replace(/\D/g, '') : String(value || '').replace(/\D/g, '')
  return raw.replace(/^0+/, '') || raw
}

function normalizeProjectToken(value) {
  return String(value || '')
    .toLowerCase()
    // Common S3 vs DB spelling drift
    .replace(/lakhandon/g, 'lakhnadon')
    .replace(/kharagpur/g, 'kharagpur')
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

function parseStructureTypeFromFileName(name) {
  // "MJB CH-1415+180.xlsx" / "ROB CH-64+067-LHS.xlsx" / "FO CH-71+565.xlsx"
  const m = String(name || '').match(/^([A-Za-z]{2,8})(?=[\s_\-]|$)/)
  return m ? m[1].toUpperCase() : ''
}

function parseSideFromFileName(name) {
  const m = String(name || '').match(/\b(LHS|RHS)\b/i)
  return m ? m[1].toUpperCase() : ''
}

function parseObjectEntry(objectEntry) {
  const fullKey = String(objectEntry?.key || '').replace(/\\/g, '/')
  if (!/\.xlsx?$/i.test(fullKey)) return null
  const rel = fullKey.startsWith(SAR_EXCEL_PREFIX)
    ? fullKey.slice(SAR_EXCEL_PREFIX.length)
    : fullKey
  const parts = rel.split('/').filter(Boolean)
  if (!parts.length) return null
  const name = parts[parts.length - 1]
  if (!/\.xlsx?$/i.test(name)) return null
  const project = parts.length >= 2 ? parts.slice(0, -1).join('/') : ''
  const chainageKey = extractChainageKey(name)
  if (!chainageKey) return null
  return {
    file: name,
    relativePath: rel,
    key: fullKey,
    project,
    chainageKey,
    structureType: parseStructureTypeFromFileName(name),
    side: parseSideFromFileName(name),
    sizeBytes: Number(objectEntry?.sizeBytes || 0),
  }
}

function structureTypeScore(fileType, hint) {
  const a = String(fileType || '').toUpperCase()
  const b = String(hint || '').toUpperCase()
  if (!a || !b) return 0
  if (a === b) return 40
  // Inventory codes → common SAR shortcuts (soft preference only).
  if (b === 'MA' || b === 'EL') return ['MJB', 'FO', 'VUP', 'ROB'].includes(a) ? 15 : 0
  if (b === 'MI') return ['MNB', 'SC', 'PUP'].includes(a) ? 15 : 0
  if (b === 'CV' || b === 'LC') return ['BXC', 'HPC', 'CV'].includes(a) ? 15 : 0
  return 0
}

function sideScore(fileSide, bridgeSide) {
  const a = String(fileSide || '').toUpperCase()
  const b = String(bridgeSide || '').toUpperCase()
  if (!a || !b) return 0
  if (a === b) return 20
  if ((a === 'LHS' || a === 'L') && /left|lhs|\bl\b/i.test(b)) return 20
  if ((a === 'RHS' || a === 'R') && /right|rhs|\br\b/i.test(b)) return 20
  return 0
}

function pickBestSarFile(matches, { projectName = '', structureType = '', bridgeSide = '' } = {}) {
  if (!matches?.length) return null
  if (matches.length === 1) return matches[0]
  let best = matches[0]
  let bestScore = -1
  for (const file of matches) {
    const score =
      projectMatchScore(file.project, projectName) +
      structureTypeScore(file.structureType, structureType) +
      sideScore(file.side, bridgeSide)
    if (score > bestScore) {
      best = file
      bestScore = score
    }
  }
  return best
}

export function invalidateSarExcelCatalogCache() {
  catalogCache = { at: 0, files: [] }
}

export async function listSarExcelFiles() {
  if (!isStorageEnabled()) return []
  if (catalogCache.files.length && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.files
  }
  if (catalogInflight) return catalogInflight
  catalogInflight = (async () => {
    const objects = await listBucketObjectsUnderPrefix(SAR_EXCEL_PREFIX)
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

/**
 * Pick Excel by chainage, then prefer project folder + structure-type shortcut
 * from the filename (e.g. MJB / ROB / FO) and LHS/RHS when present.
 */
export async function findSarExcelByChainage(
  chainage,
  projectName = '',
  structureType = '',
  bridgeSide = '',
) {
  const key = extractChainageKey(chainage)
  const digits = chainageDigits(chainage)
  if (!key && !digits) return null
  const files = await listSarExcelFiles()
  const matches = files.filter(
    (f) =>
      (key && f.chainageKey === key) ||
      (digits && chainageDigits(f.chainageKey) === digits),
  )
  if (!matches.length) return null
  return pickBestSarFile(matches, { projectName, structureType, bridgeSide })
}

export async function readSarExcelBuffer(fileOrKey) {
  const key =
    typeof fileOrKey === 'object'
      ? String(fileOrKey.key || '').trim()
      : String(fileOrKey || '').trim()
  if (!key) return null
  const safeKey = key.startsWith(SAR_EXCEL_PREFIX) ? key : `${SAR_EXCEL_PREFIX}${key.replace(/^\/+/, '')}`
  if (!safeKey.startsWith(SAR_EXCEL_PREFIX) || safeKey.includes('..')) return null
  const buf = await readObjectBuffer(safeKey)
  return buf || null
}
