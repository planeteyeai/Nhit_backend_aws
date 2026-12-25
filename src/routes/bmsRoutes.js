import { Router } from 'express'
import multer from 'multer'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import PDFDocument from 'pdfkit'
import ExcelJS from 'exceljs'
import { pool } from '../config/db.js'
import {
  normalizeAppRole,
  isAdminOrBmcRole,
  coerceDbUserRole,
  DEFAULT_DB_USER_ROLE,
} from '../lib/roles.js'
import {
  verifyPassword,
  hashPassword,
  needsPasswordUpgrade,
  assertPasswordPolicy,
  burnPasswordCheck,
  warmPasswordHashing,
} from '../lib/password.js'
import {
  signToken,
  getJwtExpiresIn,
  requireAuth,
  optionalAuth,
  requireUserAdmin,
  requireReviewer,
  attachDbUserRole,
  loadActiveDbUser,
  isReviewerDbRole,
  isSuperAdminDbRole,
  isUserAdminDbRole,
  isBmsDbRole,
} from '../middleware/auth.js'
import {
  clearUserSession,
  getUserSessionRow,
  isSessionActive,
  parseRefreshToken,
  parseSessionRecord,
  rotateRefreshToken,
  startUserSession,
  upgradeLegacySession,
} from '../lib/userSession.js'
import { auditLog } from '../lib/security/audit.js'
import {
  clearRefreshCookie,
  isTrustedCookieRequest,
  readRefreshCookie,
  setRefreshCookie,
} from '../lib/security/cookies.js'
import { safeSegment, withContentCheck } from '../lib/security/uploads.js'
import { applyWorkflowFieldGuard } from '../lib/security/workflowGuard.js'
import { productionRouteGuard } from '../middleware/routeGuard.js'
import {
  getLoginLockStatus,
  recordLoginFailure,
  clearLoginFailures,
  loginLockMessage,
  getPasswordChangeLockStatus,
  recordPasswordChangeFailure,
  clearPasswordChangeFailures,
  passwordChangeLockMessage,
} from '../lib/loginRateLimit.js'
import { createFixedWindowRateLimit, clientIp } from '../lib/rateLimit.js'
import { createTwinRouter } from './twinRoutes.js'

/** Cap login POSTs per IP (stops bcrypt CPU burn / flood even before lockout). */
const loginRequestLimit = createFixedWindowRateLimit({
  name: 'login-req',
  max: 40,
  windowMs: 60 * 1000,
  keyFn: (req) => clientIp(req),
  message: 'Too many login requests. Please wait a minute and try again.',
})

const changePasswordRequestLimit = createFixedWindowRateLimit({
  name: 'pwd-change-req',
  max: 20,
  windowMs: 60 * 1000,
  keyFn: (req) => `${clientIp(req)}:${req.user?.uid || 0}`,
  message: 'Too many password-change requests. Please wait a minute and try again.',
})
import { INSPECTION_DROPDOWNS } from '../config/inspectionDropdowns.js'
import { createWriteStream } from 'fs'
import { createGzip } from 'zlib'
import { STRUCTURAL_RM_OPTIONS, NON_STRUCTURAL_RM_OPTIONS } from '../config/constants/repairOptions.js'
import { RM_MEASUREMENT_MAP } from '../config/constants/measurementMap.js'
import { buildBoqExcelBuffer } from '../lib/boqExcelExport.js'
import { renderBoqPdf } from '../lib/boqPdfExport.js'
import { BOQ_Items } from '../config/constants/boqItemsMeta.js'
import { bearingRatingDesc, componentRatingDesc } from '../config/constants/ratings.js'
import { processPanoramaUpload, listBridgePanoramas, deleteBridgePanorama } from '../lib/panaroma_3d.js'
import {
  listBridgePonoPhotos,
  uploadBridgePonoPhoto,
  deleteBridgePonoPhoto,
  updateBridgePonoPhotoMarkers,
} from '../lib/ponoPhotos.js'
import {
  listPointCloudData,
  listPointCloudDataByCloudId,
  resolveBridgeIdForPointCloud,
  replacePointCloudData,
  applyPointCloudDataPatch,
  ensurePointCloudDataSchema,
  rowsToImageAnnotations,
  rowsToPotreeProject,
  rowsForApiList,
  countPointCloudImages,
  listPointCloudImageMeta,
  getPointCloudImage,
  applyPointCloudChanges,
  loadPointCloudView,
} from '../lib/pointCloudData.js'
import {
  addPanoramaMarkerImage,
  attachMarkersToStations,
  createPanoramaMarker,
  deletePanoramaMarker,
  deletePanoramaStationRecords,
  ensurePanoramaMarkerTables,
  listPanoramaStationsForBridge,
  panoramaMarkerImageRelPath,
  syncPanoramaStations,
  updatePanoramaMarker,
  upsertPanoramaStation,
} from '../lib/panoramaMarkersDb.js'
import {
  ensureBridgeInspectionDistressColumns,
  ensureNonStructuralDistressTable,
  ensureWearingCoatInspectionColumns,
  listNonStructuralTableTypeVariants,
} from '../lib/nonStructuralDistressDb.js'
import {
  fetchBridgeExpansionTemplates,
  replaceExpansionJointBridgeItems,
  ensureExpansionJointBridgeLinkColumn,
} from '../lib/expansionJointDb.js'
import {
  fetchDashboardProjectsMeta,
  fetchDashboardProjectRows,
  fetchDashboardProjectCards,
  summarizeDashboardProjectRows,
} from '../lib/dashboardProjects.js'
import { assertValid3dUploadFiles } from '../lib/glbValidate.js'
import {
  computeBridgeLifecycleStage,
  bridgeTrackingStatusHint,
} from '../lib/bridgeLifecycle.js'
import { getBridgeScheduleGate } from '../lib/bridgeScheduleGate.js'
import {
  extractSarReportByChainage,
  findSarReportByChainage,
  listSarReportFiles,
  streamSarPdf,
} from '../lib/sarReports.js'
import {
  getSarRowdataDownloadUrl,
  listSarRowdataCatalog,
  streamSarRowdataFile,
} from '../lib/sarRowdata.js'
import {
  findLidarReportByChainage,
  listLidarReportFiles,
  streamLidarPdf,
} from '../lib/lidarReports.js'
import { listUnmatchedShmReports } from '../lib/shmUnmatchedReports.js'
import { buildInspectionPdf, INSPECTION_PDF_PAGE } from '../lib/inspectionPdf.js'
import {
  INSPECTION_SECTION_FLAGS,
  INSPECTION_COMPONENT_FLAGS,
  resetInspectionSectionFlags,
  blankBoqFields,
  markInspectionSectionYes,
  markInspectionSectionNo,
  markBridgeStepYes,
  refreshBridgeFormFilled,
  applyBridgeBmcDecision,
  closeBridgeInventory,
} from '../lib/statusFlags.js'

const COMPONENT_NOT_APPLICABLE_MARKER = 'NOT_APPLICABLE'
import {
  findPotreeModelByChainage,
  invalidatePotreeCatalogCache,
  listPotreeModels,
  sanitizePotreeFile,
  streamPotreeFile,
} from '../lib/potreeModels.js'
import {
  getBulkConvertStatus,
  getLocalConvertJobStatus,
  getPointcloudViewerHealth,
  listLasSources,
  startLasConversion,
  startLasConversionForChainage,
  uploadLasToPointcloudViewer,
} from '../lib/potreeConvertBridge.js'
import { thermalGenerateHandler } from '../lib/thermalGemini.js'
import {
  enrichRowsWithUrls,
  getPresignedUrl,
  isStorageEnabled,
  mirrorUploadRelPath,
  mirrorUploadRelPaths,
  mirrorPanoramaUploadResult,
  isS3ObjectKey,
  objectExists,
  pipeBucketObjectToResponse,
  redirectToBucketObject,
  storageStatus,
  toObjectKey,
} from '../lib/storage.js'

const router = Router()
router.use(productionRouteGuard)

/**
 * URL parameters are percent-decoded by Express ("..%2F" becomes "../"). Several handlers build
 * filesystem paths from them, so every id-like parameter is validated once, centrally.
 */
const NUMERIC_PARAMS = ['bridgeId', 'userId', 'pId', 'foundationId', 'superstructureId', 'siId', 'notificationId', 'adhocId', 'expansionJointId', 'expansionPilersId']
// (Potree :folder/:file are excluded: nested model folders legitimately arrive as %2F and are
//  validated by sanitizePotreeFile / the S3 key resolver.)
const SEGMENT_PARAMS = ['pointCloudId', 'inspectionId', 'stationId', 'markerId', 'photoId', 'imageId', 'id', 'key', 'status', 'ratingType', 'componentType', 'name', 'filename']
for (const name of NUMERIC_PARAMS) {
  router.param(name, (req, res, next, value) => {
    if (/^\d{1,12}$/.test(String(value))) return next()
    return res.status(400).json({ success: false, message: `Invalid ${name}` })
  })
}
for (const name of SEGMENT_PARAMS) {
  router.param(name, (req, res, next, value) => {
    const v = String(value)
    // Never path separators, NUL or "..".
    if (v.length <= 200 && !v.includes('..') && !/[\/\\\0]/.test(v)) return next()
    return res.status(400).json({ success: false, message: `Invalid ${name}` })
  })
}
const uploadNone = multer().none()
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const uploadRoot = path.resolve(__dirname, '../../upload')

const NON_STRUCTURAL_TABLE_TYPES = new Map([
  ['approaches', 'approaches'],
  ['wearing coat', 'WEARING COAT'],
  ['drainage spouts and vest holes', 'DRAINAGE SPOUTS AND VEST HOLES'],
  ['handrails, parapets, crash barriers', 'HANDRAILS, PARAPETS, CRASH BARRIERS'],
  ['footpaths', 'FOOTPATHS'],
  ['utilities', 'UTILITIES'],
  ['non-structural elements', 'NON-STRUCTURAL ELEMENTS'],
])

function canonicalNonStructuralTableType(value) {
  const key = String(value || '').trim().toLowerCase()
  if (!key) return null
  return NON_STRUCTURAL_TABLE_TYPES.get(key) || null
}

/**
 * BOQ non-structural split, same as the PHP BMC module (Boq::boq_list): Expansion Joint, Approaches,
 * Wearing Coat, Drainage Spouts And Vest Holes, Handrails Parapets Crash Barriers, Utilities.
 * Matching ignores case, commas and underscores (rows are stored as e.g. 'HANDRAILS, PARAPETS, CRASH BARRIERS',
 * 'Handrails Parapets Crash Barriers' or 'expansion_joint'). Footpaths / non-structural elements stay non-structural.
 */
const BOQ_NON_STRUCTURAL_KEYS = new Set([
  'expansion joint',
  'approaches',
  'wearing coat',
  'drainage spouts and vest holes',
  'handrails parapets crash barriers',
  'utilities',
  'footpaths',
  'non structural elements',
])

function isBoqNonStructuralTableType(value) {
  const key = String(value || '')
    .toLowerCase()
    .replace(/[,_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return BOQ_NON_STRUCTURAL_KEYS.has(key)
}

function resolveActorUserId(req) {
  const n = Number(req.user?.uid)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

function isFoundationTableType(value) {
  return String(value || '').trim().toLowerCase() === 'foundation'
}

function nonStructuralTableTypeMatches(value) {
  const canonical = canonicalNonStructuralTableType(value)
  if (!canonical) return []
  const key = String(value || '').trim().toLowerCase()
  const legacyByKey = {
    approaches: ['approaches', 'Approaches'],
    'wearing coat': ['WEARING COAT', 'Wearing Coat'],
    'drainage spouts and vest holes': ['DRAINAGE SPOUTS AND VEST HOLES', 'Drainage Spouts And Vest Holes'],
    'handrails, parapets, crash barriers': ['HANDRAILS, PARAPETS, CRASH BARRIERS', 'Handrails Parapets Crash Barriers'],
    footpaths: ['FOOTPATHS', 'Footpaths'],
    utilities: ['UTILITIES', 'Utilities'],
    'non-structural elements': ['NON-STRUCTURAL ELEMENTS'],
  }
  return [...new Set([canonical, key, ...(legacyByKey[key] || [])])]
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}
function normalizeUploadSubfolder(value, fallback = 'non_structural_elements') {
  const raw = String(value || '').trim().replace(/\\/g, '/')
  const safe = raw
    .split('/')
    .map((x) => x.trim())
    .filter(Boolean)
    .join('/')
  if (!safe) return fallback
  if (!/^[a-zA-Z0-9_/-]+$/.test(safe) || safe.length > 120 || safe.split('/').length > 4) return fallback
  // Never let a client-chosen folder land in protected areas (signatures, report downloads).
  const top = safe.split('/')[0].toLowerCase()
  if (top === 'sign' || top === 'download') return fallback
  return safe
}
function safeInspectionFolderSegment(value, fallback = 'common') {
  const s = String(value || '').trim()
  if (!s) return fallback
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return fallback
  return s
}
async function ensureInspection3DAssetsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bridge_inspection_3d_assets (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      bridge_inspection_id INT DEFAULT NULL,
      bridge_id INT NOT NULL,
      asset_type ENUM('glb','panorama','distress_icon') NOT NULL,
      pano_face ENUM('right','left','top','bottom','front','back') DEFAULT NULL,
      title VARCHAR(255) DEFAULT NULL,
      distress_type VARCHAR(255) DEFAULT NULL,
      distress_note TEXT DEFAULT NULL,
      distress_x DECIMAL(12,4) DEFAULT NULL,
      distress_y DECIMAL(12,4) DEFAULT NULL,
      distress_z DECIMAL(12,4) DEFAULT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_path VARCHAR(512) NOT NULL,
      original_name VARCHAR(255) DEFAULT NULL,
      mime_type VARCHAR(128) DEFAULT NULL,
      size_bytes BIGINT UNSIGNED DEFAULT NULL,
      uploaded_by INT DEFAULT NULL,
      created_on DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_bi3da_inspection (bridge_inspection_id),
      KEY idx_bi3da_bridge (bridge_id),
      KEY idx_bi3da_asset_type (asset_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `)
}
async function getBridgeIdByInspection(inspectionId) {
  const safeId = Number(inspectionId || 0)
  if (!safeId) return null
  try {
    const [rows] = await pool.query('SELECT bridge_id FROM bridge_inspection WHERE id = ? LIMIT 1', [safeId])
    const bridgeId = Number(rows?.[0]?.bridge_id || 0) || null
    if (bridgeId) return bridgeId
  } catch {
    // fallback below
  }
  try {
    const [rows] = await pool.query('SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1', [safeId])
    return Number(rows?.[0]?.bridge_id || 0) || null
  } catch {
    return null
  }
}
ensureDir(uploadRoot)
ensureDir(path.join(uploadRoot, 'download'))

const uploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    if (req.path.includes('/signature')) {
      const dir = path.join(uploadRoot, 'sign')
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/bridge/update_images/')) {
      const bridgeDir = /^\d{1,10}$/.test(String(req.params.bridgeId || '')) ? String(req.params.bridgeId) : null
      if (!bridgeDir) return cb(uploadRejected('Invalid bridge id'))
      const dir = path.join(uploadRoot, 'bridge_images', bridgeDir)
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/inspection/non_structural/upload_images')) {
      const subfolder = normalizeUploadSubfolder(req.query?.folder, 'non_structural_elements')
      const dir = path.join(uploadRoot, subfolder)
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/inspection/3d-assets/upload/')) {
      const dir = path.join(uploadRoot, 'inspection_3d_assets', safeInspectionFolderSegment(req.params?.inspectionId))
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/bridges/') && req.path.includes('/3d-assets/upload')) {
      const baseSegment = safeInspectionFolderSegment(req.body?.inspectionId || req.params?.bridgeId)
      const dir = path.join(uploadRoot, 'inspection_3d_assets', baseSegment)
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/inspection/draft_report/upload_structure_layout')) {
      const dir = path.join(uploadRoot, 'structure_layout')
      ensureDir(dir)
      return cb(null, dir)
    }
    if (req.path.includes('/inspection/upload_lidar_pdf') || req.path.includes('/inspection/upload_sar_pdf')) {
      const dir = path.join(uploadRoot, 'download')
      ensureDir(dir)
      return cb(null, dir)
    }
    return cb(null, uploadRoot)
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase()
    // Server-generated name: timestamp + 48 random bits + sanitised original name (no dot-files, ≤ 80 chars).
    const safe = String(file.originalname || 'file')
      .replace(/\s+/g, '_')
      .replace(/[^a-zA-Z0-9_.-]/g, '')
      .replace(/^\.+/, '')
      .slice(-80)
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safe || `upload${ext}`}`)
  },
})
function uploadRejected(message) {
  const err = new Error(message)
  err.status = 400
  return err
}

/** SVG is not accepted: it can carry script and is served from the API origin. */
function imageUploadFilter(_req, file, cb) {
  const name = String(file.originalname || '').toLowerCase()
  const mime = String(file.mimetype || '').toLowerCase()
  const okExt = /\.(jpe?g|png|gif|webp|bmp)$/i.test(name)
  const okMime = (mime.startsWith('image/') && mime !== 'image/svg+xml') || mime === 'application/octet-stream'
  if (okExt && okMime) return cb(null, true)
  return cb(uploadRejected('Only image uploads are allowed (jpg, png, gif, webp)'))
}

function asset3dUploadFilter(_req, file, cb) {
  const name = String(file.originalname || '').toLowerCase()
  if (/\.(glb|gltf|bin|json|obj|mtl|fbx|zip)$/i.test(name)) return cb(null, true)
  return cb(uploadRejected('Only 3D asset files are allowed (glb, gltf, obj, zip, …)'))
}

function pdfUploadFilter(_req, file, cb) {
  const name = String(file.originalname || '').toLowerCase()
  const mime = String(file.mimetype || '').toLowerCase()
  if (name.endsWith('.pdf') && (mime === 'application/pdf' || mime === 'application/octet-stream')) {
    return cb(null, true)
  }
  return cb(uploadRejected('Only PDF uploads are allowed'))
}

const upload = withContentCheck(multer({
  storage: uploadStorage,
  limits: { fileSize: 10 * 1024 * 1024, files: 20, fields: 200, fieldSize: 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // Signatures + site photos are images; PDFs use dedicated routes with pdfUploadFilter.
    if (String(req.path || '').includes('upload_lidar_pdf') || String(req.path || '').includes('upload_sar_pdf')) {
      return pdfUploadFilter(req, file, cb)
    }
    return imageUploadFilter(req, file, cb)
  },
}))
/** GLB / large 3D assets (default upload limit is too small for many bridge models). */
const upload3d = multer({
  storage: uploadStorage,
  limits: { fileSize: 150 * 1024 * 1024, files: 20 },
  fileFilter: asset3dUploadFilter,
})
const uploadPanoramaMem = withContentCheck(multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
  fileFilter: imageUploadFilter,
}))
const uploadPanoramaMarkerImage = withContentCheck(multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      // URL params are decoded by Express ("..%2F" → "../"): only plain ids may reach the filesystem.
      const stationId = safeSegment(req.params.stationId)
      const markerId = safeSegment(req.params.markerId)
      if (!stationId || !markerId) return cb(uploadRejected('Invalid station or marker id'))
      const dir = path.join(uploadRoot, 'panaroma_3d', stationId, 'markers', markerId)
      ensureDir(dir)
      cb(null, dir)
    },
    filename: (_req, file, cb) => {
      const ext = (path.extname(file.originalname || '').toLowerCase().match(/^\.(jpe?g|png|gif|webp|bmp)$/) || ['.jpg'])[0]
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`)
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
  fileFilter: imageUploadFilter,
}))

const uploadLasTemp = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 50 * 1024 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(las|laz)$/i.test(String(file.originalname || ''))) {
      return cb(new Error('Only .las or .laz files are allowed'))
    }
    cb(null, true)
  },
})

const BRIDGE_COLUMNS = new Set([
  'project_name', 'state_id', 'zone', 'road_type', 'highway_no', 'chainage', 'bridge_no',
  'direction_of_inventory_start', 'direction_of_inventory_end', 'latitude', 'longitude', 'date',
  'consultant_name', 'popular_name_of_bridge', 'custodian', 'engineer_designation', 'contact_details',
  'email_id', 'departmental_chainage', 'departmental_bridge_number', 'bridge_side', 'width_of_bridge',
  'length_of_bridge', 'height_of_bridge', 'total_no_of_span', 'traffic_lane_on_bridge', 'type_of_bridge',
  'age_of_bridge', 'structural_form', 'material_of_construction', 'loading_as_per_irc',
  'hydraluic_tone_weightage', 'pay_load', 'bridge_crossing_feature', 'rating_of_deck_geometry',
  'rating_for_vertical_clearance', 'rating_of_waterway_adequacy', 'rating_of_average_daily_traffic',
  'rating_for_social_importance', 'rating_for_economic_growth_potential', 'rating_alternate_route',
  'rating_environmental_impact', 'structure_data_bridge', 'general_bridge', 'approaches_bridge',
  'protection_works_bridge', 'foundation_bridge', 'substructure_bridge', 'bearing_and_pedistal_bridge',
  'superstructure_bridge', 'expansion_joint_bridge', 'wearing_coat_bridge',
  'handrails_parapets_crash_barriers_bridge', 'bridge_images', 'status', 'bmc_status', 'bmc_user',
  'bmc_status_updated_on', 'is_inspecion_schedule', 'bridge_identity_no', 'design_discharge_in_cumecs',
  'form_filled',
])

const USER_WRITABLE = new Set([
  'username', 'first_name', 'last_name', 'email', 'phone_number', 'address', 'state_id', 'user_role',
  'user_status', 'sign', 'pass',
])

const STEP_TABLE_MAP = {
  structure_data: { table: 'structure_data_bridge', pk: 'structure_data_bridge_id' },
  general_data: { table: 'general_bridge', pk: 'general_id' },
  approaches_data: { table: 'approaches_bridge', pk: 'approaches_bridge_id' },
  protection_works: { table: 'protection_works_bridge', pk: 'protection_works_bridge_id' },
  foundation: { table: 'foundation_bridge', pk: 'foundation_bridge_id' },
  substructure: { table: 'substructure_bridge', pk: 'substructure_bridge_id' },
  bearing_pedestal: { table: 'bearing_and_pedistal_bridge', pk: 'bearing_and_pedistal_bridge_id' },
  superstructure: { table: 'superstructure_bridge', pk: 'superstructure_bridge_id' },
  expansion_joint: { table: 'expansion_joint_bridge', pk: 'expansion_joint_bridge_id' },
  wearing_coat: { table: 'wearing_coat_bridge', pk: 'wearing_coat_bridge_id' },
  handrails: {
    table: 'handrails_parapets_crash_barriers_bridge',
    pk: 'handrails_parapets_crash_barriers_bridge_id',
  },
}

const RATING_DESCRIPTION_DEFAULT = {
  1: { condition: 'Very Good', description: 'No significant distress observed' },
  2: { condition: 'Good', description: 'Minor distress; maintenance may be required' },
  3: { condition: 'Fair', description: 'Moderate distress; planned repair recommended' },
  4: { condition: 'Poor', description: 'Major distress; urgent repair required' },
  5: { condition: 'Critical', description: 'Severe distress; immediate intervention required' },
}

const OVERALL_BRIDGE_RATING_DESCRIPTIONS = {
  1: {
    condition: 'Excellent condition',
    description:
      'No visible distress/deterioration observed. Only constructional deficiencies may be present. Extent of deficiencies is nil or insignificant. Severity of deficiencies is very low.',
  },
  2: {
    condition: 'Good Condition',
    description:
      'Extent of deficiencies is minor. Severity of deficiencies is low. 0 to 5 % of area affected by any of the following: Honeycombing, Delamination, Spalling, minor/medium cracks, exposed reinforcement, 0 to 1 mm visible cracks, 1 to 5% unevenness on concrete superstructure, no section loss of superstructure, unevenness due to wear and tear, no potholes on concrete surface, drainage spouts are functional.',
  },
  3: {
    condition: 'Fair condition',
    description:
      'Extent of deficiencies is major. Severity of deficiencies is medium. 5 to 25 % of area affected by any some of the following: Honeycombing, Delamination, Spalling, medium cracks, exposed reinforcement, 1 to 4 mm visible cracks, 0 to 3 % of section loss of superstructure, unevenness due to wear and tear, potholes on concrete surface, drainage spouts are non-functional.',
  },
  4: {
    condition: 'Poor condition',
    description:
      'Extent of deficiencies is large. Severity of deficiencies is high. 25 to 40 % of area affected by any of the following: Honeycombing, Delamination, Spalling, major cracks, exposed reinforcement, 4 to 6 mm visible cracks and 3 to 5 % of section loss of superstructure, unevenness due to wear and tear, potholes on concrete surface, drainage spouts are non-functional.',
  },
  5: {
    condition: 'Critical condition',
    description:
      'Extent of deficiencies is very large/extensive. Severity of deficiencies is very high. >40% of area affected by some of the following: Honeycombing, Delamination, Spalling, major cracks, exposed reinforcement, >6 mm visible cracks and >5 % of section loss of superstructure, unevenness due to wear and tear, potholes on concrete surface, drainage spouts are non-functional. Bridge closed.',
  },
}

const APPROACHES_RATING_DESCRIPTIONS = {
  1: {
    condition: 'Excellent condition',
    description:
      'No visible distress/ deterioration observed. Only constructional deficiencies may be present. Extent of deficiencies is nil or insignificant. Severity of deficiencies is very low.',
  },
  2: {
    condition: 'Good condition',
    description:
      '0 to 5% of area effect of Honeycombing, Delamination, Spalling, Scaling, corrosion, Efflorescence and Leaching of the total Superstructure. 0 to 1mm visible cracks and 0 to 5% of exposed reinforcement of concrete superstructure. 1 to 5% of unevenness on concrete Superstructure. No Section loss of superstructure',
  },
  3: {
    condition: 'Fair condition',
    description:
      '5 to 25 % of area effect of Honeycombing, Delamination, Spalling, Scaling, corrosion, Efflorescence and Leaching of the total Superstructure. 1 to 4mm visible cracks and 5 to 25 % of exposed reinforcement of concrete superstructure. 5 to 25% of unevenness on concrete Superstructure. 0 to 3 % of Section loss of superstructure.',
  },
  4: {
    condition: 'Poor condition',
    description:
      '25 to 40% of area effect of Honeycombing, Delamination, Spalling, Scaling, corrosion, Efflorescence and Leaching of the total Superstructure. 4 to 6mm visible cracks and 25 to 40 % of exposed reinforcement of concrete superstructure. 25 to 40% of unevenness on concrete Superstructure. 3 to 5 % of Section loss of superstructure.',
  },
  5: {
    condition: 'Critical condition',
    description:
      '> 40% of area effect of Honeycombing, Delamination, Spalling, Scaling, corrosion, Efflorescence and Leaching of the total Superstructure. > 6mm visible cracks and >40 % of exposed reinforcement of concrete superstructure. >40% of unevenness on concrete Superstructure. >5 % of Section loss of superstructure.',
  },
}

const FOUNDATION_RATING_DESCRIPTIONS = {
  1: {
    condition: 'Excellent condition',
    description:
      'Foundation not visible and surrounded by dense soil, and no visibility of soil erosion',
  },
  2: {
    condition: 'Good Condition',
    description:
      'Footing not visible and surrounded by soil, soil erosion is evident.',
  },
  3: {
    condition: 'Fair condition',
    description:
      'Foundation top is visible and erosion is noticeable',
  },
  4: {
    condition: 'Poor condition',
    description:
      'Foundation top and partial Foundation depth is visible due to erosion; Footing bottom/ piles stems are visible',
  },
  5: {
    condition: 'Critical condition',
    description:
      'Complete footing is exposed and piles stems are exposed for a certain length; Bridge Closing is required for immediate R&R of foundation',
  },
}

function toSnakeCase(key) {
  return String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/\s+/g, '_')
    .replace(/-+/g, '_')
    .toLowerCase()
}

function normalizeStepBody(body = {}) {
  // Frontend sends objects like { structureData, bridgeUpdateData }.
  const preferred =
    body.structureData ||
    body.generalData ||
    body.approachData ||
    body.protectionData ||
    body.foundationData ||
    body.substructureData ||
    body.bearingData ||
    body.superstructureData ||
    body.expansionData ||
    body.wearingCoatData ||
    body.handrailsData ||
    body
  const out = {}
  for (const [k, v] of Object.entries(preferred || {})) {
    out[toSnakeCase(k)] = v
  }
  return out
}

function isNaChoice(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase()
  return s === 'na' || s === 'n/a' || s === 'not applicable'
}

/** ENUM('No','Yes') rejects '' — avoids MySQL "Data truncated" on structure_data_bridge. */
function coerceYesNoEnum(v) {
  const s = String(v ?? '')
    .trim()
    .toLowerCase()
  if (s === 'yes') return 'Yes'
  if (s === 'no') return 'No'
  return 'No'
}

function coerceYesNoOrNaEnum(v) {
  if (isNaChoice(v)) return 'NA'
  return coerceYesNoEnum(v)
}

const STRUCTURE_HIGH_LEVEL = new Set(['High-Level', 'Submersible', 'Causeway', 'NA'])

function coerceStructureHighLevelEnum(v) {
  if (isNaChoice(v)) return 'NA'
  let s = String(v ?? '').trim()
  if (s === 'High Level') s = 'High-Level'
  if (STRUCTURE_HIGH_LEVEL.has(s)) return s
  return 'High-Level'
}

/** Mutates patch in place for known ENUM columns on structure_data_bridge. */
function coerceStructureDataBridgePatch(patch, allowed) {
  if (!patch || typeof patch !== 'object') return
  if (allowed.has('average_skew') && Object.prototype.hasOwnProperty.call(patch, 'average_skew')) {
    patch.average_skew = coerceYesNoOrNaEnum(patch.average_skew)
  }
  if (allowed.has('whether_navigable') && Object.prototype.hasOwnProperty.call(patch, 'whether_navigable')) {
    patch.whether_navigable = coerceYesNoEnum(patch.whether_navigable)
  }
  if (
    allowed.has('hign_level_submersible_causeway') &&
    Object.prototype.hasOwnProperty.call(patch, 'hign_level_submersible_causeway')
  ) {
    patch.hign_level_submersible_causeway = coerceStructureHighLevelEnum(patch.hign_level_submersible_causeway)
  }
}

let structureNaColumnsReady = false

async function ensureEnumIncludes(table, column, extraValues) {
  const [rows] = await pool.query(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
     LIMIT 1`,
    [table, column],
  )
  if (!rows?.length) return
  const type = String(rows[0].COLUMN_TYPE || '')
  if (!/^enum\(/i.test(type)) return
  const current = enumValuesFromColumnType(type)
  const missing = extraValues.filter((v) => !current.includes(v))
  if (!missing.length) return
  const next = [...current, ...missing]
  const enumSql = next.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(',')
  const nullable = rows[0].IS_NULLABLE === 'YES' ? 'NULL' : 'NOT NULL'
  const def = rows[0].COLUMN_DEFAULT
  const defaultSql =
    def != null && next.includes(String(def)) ? ` DEFAULT '${String(def).replace(/'/g, "''")}'` : ''
  await pool.query(
    `ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ENUM(${enumSql}) ${nullable}${defaultSql}`,
  )
}

async function ensureGroundLevelAcceptsNa(table) {
  const [rows] = await pool.query(
    `SELECT DATA_TYPE, IS_NULLABLE
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'ground_level'
     LIMIT 1`,
    [table],
  )
  if (!rows?.length) return
  const t = String(rows[0].DATA_TYPE || '').toLowerCase()
  if (!['float', 'double', 'decimal'].includes(t)) return
  const nullable = rows[0].IS_NULLABLE === 'YES' ? 'NULL' : 'NOT NULL'
  await pool.query(
    `ALTER TABLE \`${table}\` MODIFY COLUMN \`ground_level\` VARCHAR(64) ${nullable}`,
  )
}

async function ensureStructureNaColumns() {
  if (structureNaColumnsReady) return true
  try {
    for (const table of ['structure_data_bridge', 'bridge_inspection']) {
      await ensureEnumIncludes(table, 'average_skew', ['NA'])
      await ensureEnumIncludes(table, 'hign_level_submersible_causeway', ['NA'])
      await ensureGroundLevelAcceptsNa(table)
    }
    structureNaColumnsReady = true
    return true
  } catch (e) {
    console.error('[db] structure NA columns ensure:', e.message)
    return false
  }
}

function fallbackValueForDataType(dataType) {
  const t = String(dataType || '').toLowerCase()
  if (['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double'].includes(t)) {
    return 0
  }
  if (['date', 'datetime', 'timestamp'].includes(t)) {
    return new Date()
  }
  return ''
}

function enumValuesFromColumnType(columnType) {
  if (typeof columnType !== 'string') return []
  const m = columnType.match(/enum\((.*)\)/i)
  if (!m) return []
  return m[1].split(',').map((part) => part.trim().replace(/^'+|'+$/g, ''))
}

function ensureEnumValue(metaRow, value, fallback = '') {
  if (!metaRow || String(metaRow.DATA_TYPE || '').toLowerCase() !== 'enum') {
    return value ?? fallback
  }
  const allowed = enumValuesFromColumnType(metaRow.COLUMN_TYPE)
  if (!allowed.length) return value ?? fallback
  const v = String(value ?? '').trim()
  if (v && allowed.includes(v)) return v
  return allowed[0] || fallback
}

function stripPassword(row) {
  if (!row) return row
  const { pass, password, ...rest } = row
  return rest
}

/** Single `project_name` or multi `project_names` (pipe-separated) for round filters. */
function appendProjectNameFilter(where, params, query = {}, alias = 'b') {
  const single = String(query.project_name || '').trim()
  const multi = String(query.project_names || '')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean)
  if (single) {
    where += ` AND ${alias}.project_name = ?`
    params.push(single)
  } else if (multi.length === 1) {
    where += ` AND ${alias}.project_name = ?`
    params.push(multi[0])
  } else if (multi.length > 1) {
    where += ` AND ${alias}.project_name IN (${multi.map(() => '?').join(',')})`
    params.push(...multi)
  }
  return where
}

function normalizeBridgePayload(body = {}) {
  const b = body || {}
  const out = {
    project_name: b.project_name ?? b.projectName ?? '',
    state_id: b.state_id ?? b.state ?? null,
    zone: b.zone ?? '',
    road_type: b.road_type ?? b.roadType ?? '',
    highway_no: b.highway_no ?? b.roadHighwayNo ?? '',
    chainage: b.chainage ?? '',
    bridge_no: b.bridge_no ?? b.bridgeNo ?? '',
    bridge_identity_no: b.bridge_identity_no ?? b.bridgeIdentityNo ?? '',
    status: b.status ?? 'Pending',
    bmc_status: b.bmc_status ?? b.bmcStatus ?? null,
  }

  // PHP parity (C:\xampp\htdocs\bms\application\controllers\Bridge.php):
  // bridge_identity_no = state_id + '-' + zone + '-' + road_type + '-' + highway_no + '-' + chainage
  if (!out.bridge_identity_no) {
    const stateId = out.state_id != null ? String(out.state_id).trim() : ''
    const zone = String(out.zone || '').trim()
    const roadType = String(out.road_type || '').trim()
    const highwayNo = String(out.highway_no || '').trim()
    const chainage = String(out.chainage || '').trim()
    if (stateId && zone && roadType && highwayNo && chainage) {
      out.bridge_identity_no = `${stateId}-${zone}-${roadType}-${highwayNo}-${chainage}`
    }
  }

  return out
}

function inspectionWhereClause(mode, scope = 'bmc') {
  // PHP Inspection_model::InspectionLists (BMC) vs getAllInspectionsList (site).
  const notClosed = `LOWER(TRIM(i.status)) <> 'closed'`
  const isSite = String(scope || '').toLowerCase() === 'site'
  switch (mode) {
    case 'scheduled':
      return `${notClosed} AND LOWER(TRIM(i.status)) = 'pending'`
    case 'ongoing':
      if (isSite) {
        return `${notClosed} AND LOWER(TRIM(i.status)) IN ('pending', 'confirmed')`
      }
      return `${notClosed}
        AND LOWER(TRIM(i.status)) = 'confirmed'
        AND LOWER(TRIM(COALESCE(i.bmc_inspection_status, 'no'))) = 'no'`
    case 'approved':
      if (isSite) {
        return `${notClosed} AND LOWER(TRIM(i.status)) = 'approved'`
      }
      return `${notClosed}
        AND LOWER(TRIM(i.status)) = 'approved'
        AND LOWER(TRIM(i.bmc_inspection_status)) = 'approved'`
    case 'rejected':
      return `${notClosed}
        AND LOWER(TRIM(i.status)) = 'pending'
        AND LOWER(TRIM(i.bmc_inspection_status)) = 'rejected'`
    case 'pending_approval':
      return `${notClosed}
        AND LOWER(TRIM(i.status)) = 'confirmed'
        AND LOWER(TRIM(COALESCE(i.bmc_inspection_status, 'no'))) IN ('no', 'rejected')`
    default:
      return notClosed
  }
}

/** PHP Inspection_model::getAllScheduleInspections date window (today .. today+15). */
function scheduleNotificationDateRange() {
  const today = new Date()
  const future = new Date(today)
  future.setDate(future.getDate() + 15)
  const toYmd = (d) => {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }
  return { today: toYmd(today), future: toYmd(future) }
}

function formatReminderDate(value) {
  if (value == null || value === '') return ''
  if (value instanceof Date) {
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const day = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }
  const s = String(value)
  return s.length >= 10 ? s.slice(0, 10) : s
}

/** PHP apply_bridge_project_scope — site engineers see only their assigned project. */
async function resolveSiteEngineerProjectName(req) {
  const role = String(req.user?.role || req.user?.userrole || '').toLowerCase()
  if (!role.includes('site') && role !== 'fieldinspector') return ''
  const uid = Number(req.user?.uid || 0)
  if (!uid) return ''
  try {
    const [cols] = await pool.query(`SHOW COLUMNS FROM users LIKE 'project_name'`)
    if (!cols.length) return ''
    const [rows] = await pool.query('SELECT project_name FROM users WHERE uid = ? LIMIT 1', [uid])
    return String(rows[0]?.project_name || '').trim()
  } catch {
    return ''
  }
}

function scheduleNotificationListSelectSql() {
  return `
    SELECT
      sin.notification_id,
      sin.bridge_id,
      sin.si_id,
      sin.inspecion_type,
      sin.reminder_date,
      sin.status AS notification_status,
      b.bridge_identity_no,
      b.chainage,
      b.popular_name_of_bridge,
      b.project_name,
      b.highway_no,
      b.bridge_no,
      b.bridge_side,
      b.consultant_name,
      b.custodian,
      b.type_of_bridge`
}

async function buildScheduleNotificationFilters(req) {
  const params = []
  let where = `LOWER(TRIM(sin.status)) = 'pending'`

  const scopedProject = await resolveSiteEngineerProjectName(req)
  if (scopedProject) {
    where += ' AND b.project_name = ?'
    params.push(scopedProject)
  } else {
    where = appendProjectNameFilter(where, params, {
      project_name: String(req.query?.project_name || req.query?.projectName || '').trim(),
      project_names: String(req.query?.project_names || '').trim(),
    })
  }

  const structureType = String(req.query?.structureType || req.query?.structure_type || req.query?.type_of_bridge || '').trim()
  if (structureType) {
    where += ' AND b.type_of_bridge = ?'
    params.push(structureType)
  }

  const highwayNo = String(req.query?.highwayNo || req.query?.highway_no || '').trim()
  if (highwayNo) {
    where += ' AND b.highway_no LIKE ?'
    params.push(`%${highwayNo}%`)
  }

  const search = String(req.query?.search || '').trim()
  if (search) {
    where += ` AND (b.bridge_identity_no LIKE ? OR b.project_name LIKE ? OR b.highway_no LIKE ? OR b.chainage LIKE ? OR b.popular_name_of_bridge LIKE ? OR b.bridge_no LIKE ?)`
    const q = `%${search}%`
    params.push(q, q, q, q, q, q)
  }

  return { where, params }
}

/** PHP Index_con + Inspection::index — pending notifications (upcoming then overdue). */
async function countScheduleNotificationList(req) {
  const { today, future } = scheduleNotificationDateRange()
  const { where, params } = await buildScheduleNotificationFilters(req)
  const fromSql = `
    FROM schedule_inspecion_notification sin
    INNER JOIN bridge b ON b.bridge_id = sin.bridge_id
    WHERE ${where}`
  const [[upcomingRows], [overdueRows]] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS c ${fromSql} AND sin.reminder_date BETWEEN ? AND ?`, [
      ...params,
      today,
      future,
    ]),
    pool.query(`SELECT COUNT(*) AS c ${fromSql} AND sin.reminder_date < ?`, [...params, today]),
  ])
  return Number(upcomingRows[0]?.c || 0) + Number(overdueRows[0]?.c || 0)
}

/** PHP bmc/Bridge.php — reminder on 15th of month before selected schedule month. */
function reminderDateFromScheduleMonth(monthStr, yearStr = '') {
  const month = String(monthStr || '').trim()
  if (!month) return null
  const mm = Number(month)
  if (!Number.isFinite(mm) || mm < 1 || mm > 12) return null
  const parsedYear = Number(String(yearStr || '').trim())
  const year =
    Number.isFinite(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : new Date().getFullYear()
  const d = new Date(year, mm - 1, 1)
  d.setMonth(d.getMonth() - 1)
  d.setDate(15)
  return formatReminderDate(d)
}

/** PHP adhoc schedule — reminder 15 days before adhoc inspection date. */
function reminderDateFromAdhocDate(adhocDate) {
  const raw = String(adhocDate || '').trim()
  if (!raw) return null
  const d = new Date(raw.length <= 10 ? `${raw}T12:00:00` : raw)
  if (Number.isNaN(d.getTime())) return null
  d.setDate(d.getDate() - 15)
  return formatReminderDate(d)
}

async function insertScheduleNotification({
  bridgeId,
  siId = 0,
  adhocInspecionId = 0,
  inspecionType,
  reminderDate,
}) {
  if (!bridgeId || !inspecionType || !reminderDate) return null
  const [ins] = await pool.query(
    `INSERT INTO schedule_inspecion_notification
     (bridge_id, si_id, adhoc_inspecion_id, inspecion_type, reminder_date, status)
     VALUES (?, ?, ?, ?, ?, 'Pending')`,
    [bridgeId, Number(siId) || 0, Number(adhocInspecionId) || 0, inspecionType, reminderDate],
  )
  return ins.insertId
}

/** Mark Active regular/adhoc schedules InActive once the cycle is finished (start or BMC approve). */
async function deactivateActiveSchedulesForBridge(bridgeId, userId = 0) {
  const id = Number(bridgeId)
  if (!id) return
  const uid = Number(userId) || 0
  await Promise.all([
    pool.query(
      `UPDATE schedule_inspecion
       SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
       WHERE bridge_id = ?
         AND LOWER(REPLACE(TRIM(COALESCE(status, '')), '-', '')) IN ('active', '')`,
      [uid, id],
    ),
    pool.query(
      `UPDATE schedule_adhoc_inspecion
       SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
       WHERE bridge_id = ?
         AND LOWER(REPLACE(TRIM(COALESCE(status, '')), '-', '')) IN ('active', '')`,
      [uid, id],
    ),
  ])
}

/** PHP bmc/Bridge.php schedule_inspecion — create pending site notifications. */
async function syncRegularScheduleNotifications(
  bridgeId,
  siId,
  { preMonth, postMonth, routineMonth, scheduleYear, routineYear },
) {
  const created = []
  if (String(preMonth || '').trim()) {
    await pool.query(`UPDATE schedule_inspecion_notification SET status = 'Read' WHERE bridge_id = ?`, [
      bridgeId,
    ])
    const id = await insertScheduleNotification({
      bridgeId,
      siId,
      inspecionType: 'Pre Monsoon',
      reminderDate: reminderDateFromScheduleMonth(preMonth, scheduleYear),
    })
    if (id) created.push(id)
  }
  if (String(postMonth || '').trim()) {
    const id = await insertScheduleNotification({
      bridgeId,
      siId,
      inspecionType: 'Post Monsoon',
      reminderDate: reminderDateFromScheduleMonth(postMonth, scheduleYear),
    })
    if (id) created.push(id)
  }
  if (String(routineMonth || '').trim()) {
    const routineYearNum = Number(String(routineYear || '').trim())
    const fallbackRoutineYear = Number(scheduleYear) + 1 || new Date().getFullYear() + 1
    const resolvedRoutineYear =
      Number.isFinite(routineYearNum) && routineYearNum >= 2000 && routineYearNum <= 2100
        ? String(routineYearNum)
        : String(fallbackRoutineYear)
    const id = await insertScheduleNotification({
      bridgeId,
      siId,
      inspecionType: 'Routine Inspecion',
      reminderDate: reminderDateFromScheduleMonth(routineMonth, resolvedRoutineYear),
    })
    if (id) created.push(id)
  }
  return created
}

function issueAccessToken(row, sessionId) {
  const rawRole = String(row.user_role || '').trim()
  const role = normalizeAppRole(rawRole)
  return {
    role,
    token: signToken({ uid: row.uid, username: row.username, role, user_role: rawRole || role, sid: sessionId }),
  }
}

function parseForceFlag(req) {
  const forceRaw = req.body?.force ?? req.body?.force_login ?? req.query?.force
  if (forceRaw === true || forceRaw === 1) return true
  const s = String(forceRaw || '').trim().toLowerCase()
  return s === '1' || s === 'true'
}

async function handleLogin(req, res) {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : ''
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : ''
  if (!username || !password || username.length > 100 || password.length > 256) {
    return res.status(400).json({ message: 'Username and password are required' })
  }

  const lock = getLoginLockStatus(req, username)
  if (lock.locked) {
    auditLog('auth.login.locked', { username }, req, 'warn')
    res.setHeader('Retry-After', String(lock.retryAfterSec))
    return res.status(429).json({
      message: loginLockMessage(lock.retryAfterSec),
      retry_after_seconds: lock.retryAfterSec,
      locked: true,
    })
  }

  const [rows] = await pool.query(
    `SELECT uid, username, pass, first_name, last_name, user_role, user_status FROM users
     WHERE LOWER(TRIM(username)) = LOWER(?) AND user_status = 'Active' LIMIT 1`,
    [username]
  )
  const user = rows[0]
  // Unknown users still cost one bcrypt comparison (no timing oracle for valid usernames).
  const passwordOk = user ? await verifyPassword(user.pass, password) : await burnPasswordCheck(password)
  if (!user || !passwordOk) {
    const afterFail = recordLoginFailure(req, username)
    auditLog('auth.login.failure', { username, locked: Boolean(afterFail.locked) }, req, 'warn')
    if (afterFail.locked) {
      res.setHeader('Retry-After', String(afterFail.retryAfterSec))
      return res.status(429).json({
        message: loginLockMessage(afterFail.retryAfterSec),
        retry_after_seconds: afterFail.retryAfterSec,
        locked: true,
      })
    }
    const remaining = Number(afterFail.remaining || 0)
    return res.status(401).json({
      message:
        remaining > 0
          ? `Incorrect username or password. ${remaining} attempt${remaining === 1 ? '' : 's'} left for this username before a 15-minute lock.`
          : 'Incorrect username or password.',
      attempts_remaining: remaining,
    })
  }

  clearLoginFailures(req, username)

  // Single active session: block a second login unless force=true (ends the other session).
  const existingSession = await getUserSessionRow(user.uid)
  if (isSessionActive(existingSession) && !parseForceFlag(req)) {
    return res.status(409).json({
      message:
        'This user is already logged in on another tab or device. Logout there first, or use Force login.',
      code: 'SESSION_ACTIVE',
      can_force: true,
    })
  }

  // Upgrade legacy MD5 / low-cost bcrypt hashes after a successful login.
  if (await needsPasswordUpgrade(user.pass)) {
    try {
      const upgraded = await hashPassword(password)
      await pool.query('UPDATE users SET pass = ? WHERE uid = ?', [upgraded, user.uid])
    } catch (e) {
      console.error('[auth] password upgrade failed:', e.code || 'error')
    }
  }
  const session = await startUserSession(user.uid)
  const { token, role } = issueAccessToken(user, session.sessionId)
  setRefreshCookie(res, session.refreshToken)
  auditLog('auth.login.success', { uid: user.uid, username: user.username, forced: isSessionActive(existingSession) }, req)
  return res.json({
    token,
    expires_in: getJwtExpiresIn(),
    userid: user.uid,
    uid: user.uid,
    username: user.username,
    userrole: role,
    user_role: role,
    first_name: user.first_name || '',
    last_name: user.last_name || '',
  })
}

router.post('/login', loginRequestLimit, optionalAuth, async (req, res) => {
  try {
    await handleLogin(req, res)
  } catch (e) {
    console.error('[auth] login error:', e.code || e.message)
    res.status(500).json({ message: 'Login failed' })
  }
})

router.post('/login_con/check_login', loginRequestLimit, uploadNone, optionalAuth, async (req, res) => {
  try {
    await handleLogin(req, res)
  } catch (e) {
    console.error('[auth] login error:', e.code || e.message)
    res.status(500).json({ message: 'Login failed' })
  }
})

/**
 * Logout: ends the server-side session (access + refresh tokens stop working immediately)
 * and clears the refresh cookie. Works with the bearer token, the cookie, or both.
 */
router.post('/logout', optionalAuth, async (req, res) => {
  try {
    const cookieToken = readRefreshCookie(req)
    if (cookieToken && !isTrustedCookieRequest(req)) {
      auditLog('csrf.blocked', { endpoint: 'logout' }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    }
    let uid = Number(req.user?.uid || 0)
    let sid = String(req.user?.sid || '').trim()
    if (cookieToken) {
      const parsed = parseRefreshToken(cookieToken)
      if (parsed && (!uid || uid === parsed.uid)) {
        uid = parsed.uid
        // Only revoke via cookie when the cookie proves possession of the live family.
        const row = await getUserSessionRow(parsed.uid)
        const rec = parseSessionRecord(row?.session_id)
        if (rec?.v2 && rec.family === parsed.family) sid = sid || parsed.family
      }
    }
    if (uid && sid) {
      await clearUserSession(uid, sid)
      auditLog('auth.logout', { uid }, req)
    }
  } catch (e) {
    console.error('[auth] logout session clear:', e.code || e.message)
  }
  clearRefreshCookie(res)
  return res.json({ success: true })
})

const refreshTokenLimit = createFixedWindowRateLimit({
  name: 'token-refresh',
  max: 60,
  windowMs: 60 * 1000,
  keyFn: (req) => clientIp(req),
  message: 'Too many session refresh requests. Please wait a minute.',
})

function refreshResponse(res, row, token) {
  const role = normalizeAppRole(row.user_role)
  return res.json({
    token,
    expires_in: getJwtExpiresIn(),
    userid: row.uid,
    uid: row.uid,
    username: row.username,
    userrole: role,
    user_role: role,
  })
}

/**
 * Refresh: exchanges the HttpOnly refresh cookie for a new access token and a rotated cookie.
 * Re-presenting an already-rotated cookie (outside a short multi-tab grace window) is treated as
 * token theft: the whole session is revoked.
 * Sessions created before this release (no cookie) may refresh once with their still-valid bearer
 * token; that upgrades them to a cookie-bound session.
 */
router.post('/auth/refresh', refreshTokenLimit, async (req, res) => {
  try {
    const cookieToken = readRefreshCookie(req)
    if (cookieToken) {
      if (!isTrustedCookieRequest(req)) {
        auditLog('csrf.blocked', { endpoint: 'refresh' }, req, 'warn')
        return res.status(403).json({ message: 'Forbidden' })
      }
      const result = await rotateRefreshToken(cookieToken)
      if (result.status === 'reuse') {
        auditLog('auth.refresh.reuse_detected', { uid: result.uid, sessionRevoked: true }, req, 'critical')
        clearRefreshCookie(res)
        return res.status(401).json({ message: 'Session ended. Please login again.', code: 'SESSION_INVALID' })
      }
      if (result.status !== 'ok' && result.status !== 'grace') {
        clearRefreshCookie(res)
        return res.status(401).json({ message: 'Session ended. Please login again.', code: 'SESSION_INVALID' })
      }
      const row = await loadActiveDbUser(result.uid)
      if (!row) {
        await clearUserSession(result.uid)
        clearRefreshCookie(res)
        return res.status(401).json({ message: 'User inactive or not found', code: 'SESSION_INVALID' })
      }
      if (result.status === 'ok') setRefreshCookie(res, result.refreshToken)
      const { token } = issueAccessToken(row, result.sessionId)
      return refreshResponse(res, row, token)
    }

    // Legacy bearer-only session (pre-cookie release).
    return requireAuth(req, res, async () => {
      try {
        const row = await attachDbUserRole(req)
        if (!row) return res.status(401).json({ message: 'User inactive or not found' })
        const sid = String(req.user?.sid || '').trim()
        const upgraded = await upgradeLegacySession(row.uid, sid)
        if (!upgraded) {
          // Cookie-bound sessions must present the cookie — a stolen access token cannot extend itself.
          auditLog('auth.refresh.denied', { reason: 'cookie_required' }, req, 'warn')
          return res.status(401).json({ message: 'Session ended. Please login again.', code: 'SESSION_INVALID' })
        }
        setRefreshCookie(res, upgraded.refreshToken)
        const { token } = issueAccessToken(row, upgraded.sessionId)
        return refreshResponse(res, row, token)
      } catch (e) {
        console.error('[auth] refresh (legacy):', e.code || e.message)
        return res.status(500).json({ message: 'Session refresh failed' })
      }
    })
  } catch (e) {
    console.error('[auth] refresh:', e.code || e.message)
    return res.status(500).json({ message: 'Session refresh failed' })
  }
})

router.post(
  '/login_con/change_password',
  requireAuth,
  changePasswordRequestLimit,
  async (req, res) => {
    try {
      const { old_pwd: oldPwd, new_pwd: newPwd, confirm_pwd: confirmPwd } = req.body || {}
      if (typeof oldPwd !== 'string' || typeof newPwd !== 'string' || !oldPwd || !newPwd || newPwd !== confirmPwd) {
        return res.status(400).json({ message: 'Invalid password fields' })
      }
      const policy = assertPasswordPolicy(newPwd, { username: req.user?.username })
      if (!policy.ok) return res.status(400).json({ message: policy.message })
      const uid = req.user.uid
      const lock = getPasswordChangeLockStatus(req, uid)
      if (lock.locked) {
        res.setHeader('Retry-After', String(lock.retryAfterSec))
        return res.status(429).json({
          message: passwordChangeLockMessage(lock.retryAfterSec),
          retry_after_seconds: lock.retryAfterSec,
          locked: true,
        })
      }
      const [rows] = await pool.query('SELECT uid, username, user_role, pass FROM users WHERE uid = ? LIMIT 1', [uid])
      const u = rows[0]
      if (!u || !(await verifyPassword(u.pass, oldPwd))) {
        const afterFail = recordPasswordChangeFailure(req, uid)
        auditLog('auth.password_change.failure', { locked: Boolean(afterFail.locked) }, req, 'warn')
        if (afterFail.locked) {
          res.setHeader('Retry-After', String(afterFail.retryAfterSec))
          return res.status(429).json({
            message: passwordChangeLockMessage(afterFail.retryAfterSec),
            retry_after_seconds: afterFail.retryAfterSec,
            locked: true,
          })
        }
        return res.status(400).json({
          message: 'Old password is incorrect!',
          attempts_remaining: afterFail.remaining,
        })
      }
      const hashed = await hashPassword(newPwd)
      await pool.query('UPDATE users SET pass = ? WHERE uid = ?', [hashed, uid])
      clearPasswordChangeFailures(uid)
      // New session family: every other token / refresh cookie for this user stops working.
      const session = await startUserSession(uid)
      const { token } = issueAccessToken(u, session.sessionId)
      setRefreshCookie(res, session.refreshToken)
      auditLog('auth.password_change.success', { sessionsRevoked: true }, req)
      res.json({ success: true, message: 'Password changed successfully', token, expires_in: getJwtExpiresIn() })
    } catch (e) {
      console.error('[auth] change password:', e.code || e.message)
      res.status(500).json({ message: 'Could not change password' })
    }
  }
)

router.get('/states', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT state_id, state_name, state_code FROM state ORDER BY state_name')
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

const USER_SELF_WRITABLE = new Set([
  'first_name',
  'last_name',
  'email',
  'phone_number',
  'address',
  'sign',
])

const USER_ID_RE = /^\d{1,10}$/

function parseUserId(raw) {
  const s = String(raw ?? '').trim()
  return USER_ID_RE.test(s) ? Number(s) : 0
}

async function countActiveSuperAdmins() {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS c FROM users WHERE user_role = 'Super Admin' AND user_status = 'Active'`
  )
  return Number(rows[0]?.c || 0)
}

/** Self or a user administrator; returns the actor's DB row or sends 403. */
async function assertSelfOrUserAdmin(req, res, targetId) {
  const dbUser = await attachDbUserRole(req)
  if (!dbUser) {
    res.status(403).json({ message: 'Forbidden' })
    return null
  }
  if (!isUserAdminDbRole(dbUser.user_role) && targetId !== Number(dbUser.uid)) {
    auditLog('authz.denied', { action: 'user.read_other', target: targetId }, req, 'warn')
    res.status(403).json({ message: 'Forbidden' })
    return null
  }
  return dbUser
}

const USER_LIST_STATUSES = new Set(['Active', 'In-Active', 'Inactive'])

/** The users.user_status ENUM spells "inactive" differently across environments — read it once. */
let _inactiveStatusValue = null
async function inactiveUserStatus() {
  if (_inactiveStatusValue) return _inactiveStatusValue
  try {
    const [rows] = await pool.query(
      `SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'user_status' LIMIT 1`
    )
    const values = String(rows[0]?.t || '').match(/'([^']*)'/g)?.map((v) => v.slice(1, -1)) || []
    _inactiveStatusValue = values.find((v) => /^in-?active$/i.test(v)) || 'Inactive'
  } catch {
    _inactiveStatusValue = 'Inactive'
  }
  return _inactiveStatusValue
}

function isInactiveStatus(v) {
  return /^in-?active$/i.test(String(v ?? '').trim())
}

router.get('/users', requireUserAdmin, async (req, res) => {
  try {
    const page = Math.min(10_000, Math.max(1, parseInt(req.query.page, 10) || 1))
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10))
    const offset = (page - 1) * limit
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : ''
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : ''
    const params = []
    let where = '1=1'
    if (status && USER_LIST_STATUSES.has(status)) {
      where += ' AND user_status = ?'
      params.push(isInactiveStatus(status) ? await inactiveUserStatus() : status)
    }
    if (search) {
      where +=
        ' AND (username LIKE ? OR first_name LIKE ? OR last_name LIKE ? OR email LIKE ? OR phone_number LIKE ?)'
      const q = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      params.push(q, q, q, q, q)
    }
    const [countRows] = await pool.query(`SELECT COUNT(*) AS c FROM users WHERE ${where}`, params)
    const total = countRows[0].c
    const [rows] = await pool.query(
      `SELECT uid, username, first_name, last_name, email, phone_number, address, state_id, user_role, user_status, sign
       FROM users WHERE ${where} ORDER BY uid ASC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )
    res.json({
      data: rows.map(stripPassword),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    })
  } catch (e) {
    console.error('[users] list:', e.code || e.message)
    res.status(500).json({ message: 'Failed to list users' })
  }
})

router.get('/users/:userId', requireAuth, async (req, res) => {
  try {
    const targetId = parseUserId(req.params.userId)
    if (!targetId) return res.status(400).json({ message: 'Invalid user id' })
    if (!(await assertSelfOrUserAdmin(req, res, targetId))) return
    const [rows] = await pool.query(
      `SELECT uid, username, first_name, last_name, email, phone_number, address, state_id, user_role, user_status, sign
       FROM users WHERE uid = ? LIMIT 1`,
      [targetId]
    )
    if (!rows[0]) return res.status(404).json({ message: 'User not found' })
    res.json(stripPassword(rows[0]))
  } catch (e) {
    console.error('[users] get:', e.code || e.message)
    res.status(500).json({ message: 'Failed to load user' })
  }
})

router.post('/users', requireUserAdmin, async (req, res) => {
  try {
    const b = req.body || {}
    const username = typeof b.username === 'string' ? b.username.trim() : ''
    const plain = typeof (b.pass ?? b.password) === 'string' ? b.pass ?? b.password : ''
    if (!username || !plain) {
      return res.status(400).json({ message: 'username and password required' })
    }
    if (!/^[A-Za-z0-9._@ -]{3,50}$/.test(username)) {
      return res.status(400).json({ message: 'Username must be 3–50 characters (letters, numbers, space, . _ @ -)' })
    }
    const policy = assertPasswordPolicy(plain, { username })
    if (!policy.ok) return res.status(400).json({ message: policy.message })
    // Whitelist ENUM roles; "Admin" / "Site Engineer" both store as Site Engineer.
    const role = coerceDbUserRole(b.user_role, DEFAULT_DB_USER_ROLE)
    if (role === 'Super Admin' && !isSuperAdminDbRole(req.user?.user_role)) {
      auditLog('authz.denied', { action: 'user.create_super_admin' }, req, 'warn')
      return res.status(403).json({ message: 'Only a Super Admin can create Super Admin accounts' })
    }
    const email = typeof b.email === 'string' ? b.email.trim().slice(0, 100) : ''
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return res.status(400).json({ message: 'Invalid email address' })
    }
    const hashed = await hashPassword(plain)
    const status = isInactiveStatus(b.user_status || b.status) ? await inactiveUserStatus() : 'Active'
    const [r] = await pool.query(
      `INSERT INTO users (username, pass, first_name, last_name, email, phone_number, address, state_id, user_role, user_status)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        username,
        hashed,
        String(b.first_name || b.firstName || '').slice(0, 20),
        String(b.last_name || b.lastName || '').slice(0, 20),
        email,
        String(b.phone_number || b.phoneNumber || '').slice(0, 12),
        String(b.address || '').slice(0, 255),
        Number.isSafeInteger(Number(b.state_id)) ? Number(b.state_id) : null,
        role,
        status,
      ]
    )
    auditLog('admin.user.create', { target: r.insertId, role, status }, req)
    res.status(201).json({ uid: r.insertId, id: r.insertId, user_role: role })
  } catch (e) {
    console.error('[users] create:', e.code || e.message)
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'Username already exists' })
    res.status(500).json({ message: 'Failed to create user' })
  }
})

router.put('/users/:userId', requireAuth, async (req, res) => {
  try {
    const id = parseUserId(req.params.userId)
    if (!id) return res.status(400).json({ message: 'Invalid user id' })
    const selfId = Number(req.user?.uid || 0)
    // Authoritative role from MySQL, never from JWT claims.
    const dbUser = await attachDbUserRole(req)
    if (!dbUser) return res.status(403).json({ message: 'Forbidden' })
    const admin = isUserAdminDbRole(dbUser.user_role)
    const actorIsSuper = isSuperAdminDbRole(dbUser.user_role)
    if (!admin && id !== selfId) {
      auditLog('authz.denied', { action: 'user.update_other', target: id }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    }
    const [targetRows] = await pool.query(
      'SELECT uid, username, state_id, user_role, user_status FROM users WHERE uid = ? LIMIT 1',
      [id]
    )
    const target = targetRows[0]
    if (!target) return res.status(404).json({ message: 'User not found' })
    const targetIsSuper = isSuperAdminDbRole(target.user_role)

    const b = req.body || {}
    const fields = []
    const vals = []
    const nextRole = b.user_role !== undefined ? coerceDbUserRole(b.user_role) : undefined
    const rawStatus = b.user_status ?? b.status
    const nextStatus =
      rawStatus === undefined ? undefined : isInactiveStatus(rawStatus) ? await inactiveUserStatus() : 'Active'
    const map = {
      username: b.username,
      first_name: b.first_name ?? b.firstName,
      last_name: b.last_name ?? b.lastName,
      email: b.email,
      phone_number: b.phone_number ?? b.phoneNumber,
      address: b.address,
      state_id: b.state_id,
      user_role: nextRole,
      user_status: nextStatus,
      sign: b.sign,
    }
    let privilegedAttempt = false
    for (const [k, v] of Object.entries(map)) {
      if (v === undefined || !USER_WRITABLE.has(k)) continue
      if (!admin && !USER_SELF_WRITABLE.has(k)) {
        // Unchanged values echoed back by the profile form are fine; changes are not.
        if (String(v ?? '') !== String(target[k] ?? '')) privilegedAttempt = true
        continue
      }
      if (typeof v === 'object' && v !== null) return res.status(400).json({ message: `Invalid ${k}` })
      fields.push(`${k} = ?`)
      vals.push(v)
    }
    const passwordReset = b.pass || b.password
    if (passwordReset && !admin) privilegedAttempt = true
    if (privilegedAttempt && !admin) {
      auditLog('authz.denied', { action: 'user.self_escalation', target: id }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    }

    const roleChanging = nextRole !== undefined && nextRole !== target.user_role
    const statusChanging = nextStatus !== undefined && nextStatus !== target.user_status
    if (admin) {
      // Only a Super Admin may touch a Super Admin account or grant that role.
      if ((targetIsSuper || nextRole === 'Super Admin') && !actorIsSuper && (roleChanging || id !== selfId || passwordReset)) {
        auditLog('authz.denied', { action: 'user.modify_super_admin', target: id }, req, 'warn')
        return res.status(403).json({ message: 'Only a Super Admin can modify Super Admin accounts' })
      }
      if (id === selfId && (roleChanging || statusChanging)) {
        return res.status(400).json({ message: 'You cannot change your own role or status' })
      }
      if (targetIsSuper && (roleChanging || isInactiveStatus(nextStatus)) && (await countActiveSuperAdmins()) <= 1) {
        return res.status(400).json({ message: 'At least one active Super Admin must remain' })
      }
    }

    if (passwordReset) {
      const policy = assertPasswordPolicy(String(passwordReset), { username: target.username })
      if (!policy.ok) return res.status(400).json({ message: policy.message })
      fields.push('pass = ?')
      vals.push(await hashPassword(String(passwordReset)))
    }
    if (!fields.length) return res.json({ success: true })
    vals.push(id)
    await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE uid = ?`, vals)
    // Credentials / privileges changed by someone else → end that user's sessions.
    if ((passwordReset || roleChanging || statusChanging) && id !== selfId) {
      await clearUserSession(id)
    }
    if (admin && id !== selfId) {
      auditLog(
        'admin.user.update',
        {
          target: id,
          fields: fields.map((f) => f.split(' ')[0]).filter((f) => f !== 'pass'),
          resetLogin: Boolean(passwordReset),
          roleFrom: roleChanging ? target.user_role : undefined,
          roleTo: roleChanging ? nextRole : undefined,
          statusTo: statusChanging ? nextStatus : undefined,
        },
        req,
        roleChanging || passwordReset ? 'warn' : 'info'
      )
    }
    res.json({ success: true })
  } catch (e) {
    console.error('[users] update:', e.code || e.message)
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'Username already exists' })
    res.status(500).json({ message: 'Failed to update user' })
  }
})

router.delete('/users/:userId', requireUserAdmin, async (req, res) => {
  try {
    const id = parseUserId(req.params.userId)
    if (!id) return res.status(400).json({ message: 'Invalid user id' })
    if (id === Number(req.user?.uid)) {
      return res.status(400).json({ message: 'You cannot delete your own account' })
    }
    const [rows] = await pool.query('SELECT uid, user_role, user_status FROM users WHERE uid = ? LIMIT 1', [id])
    const target = rows[0]
    if (!target) return res.status(404).json({ message: 'User not found' })
    if (isSuperAdminDbRole(target.user_role)) {
      if (!isSuperAdminDbRole(req.user?.user_role)) {
        auditLog('authz.denied', { action: 'user.delete_super_admin', target: id }, req, 'warn')
        return res.status(403).json({ message: 'Only a Super Admin can delete Super Admin accounts' })
      }
      if (target.user_status === 'Active' && (await countActiveSuperAdmins()) <= 1) {
        return res.status(400).json({ message: 'At least one active Super Admin must remain' })
      }
    }
    await pool.query('DELETE FROM users WHERE uid = ?', [id])
    auditLog('admin.user.delete', { target: id, role: target.user_role }, req, 'warn')
    res.json({ success: true })
  } catch (e) {
    console.error('[users] delete:', e.code || e.message)
    res.status(500).json({ message: 'Failed to delete user' })
  }
})

router.post('/users/:userId/signature', requireAuth, upload.single('sign'), async (req, res) => {
  try {
    const targetId = parseUserId(req.params.userId)
    if (!targetId) return res.status(400).json({ message: 'Invalid user id' })
    if (!(await assertSelfOrUserAdmin(req, res, targetId))) {
      if (req.file?.path) fs.unlink(req.file.path, () => {})
      return
    }
    if (!req.file) return res.status(400).json({ message: 'No signature file uploaded' })
    await mirrorUploadRelPath(`upload/sign/${req.file.filename}`, uploadRoot)
    await pool.query('UPDATE users SET sign = ? WHERE uid = ?', [req.file.filename, targetId])
    auditLog('user.signature.update', { target: targetId }, req)
    res.json({ success: true, filename: req.file.filename })
  } catch (e) {
    console.error('[users] signature upload:', e.code || e.message)
    res.status(500).json({ message: 'Failed to upload signature' })
  }
})

router.get('/users/:userId/signature/download', requireAuth, async (req, res) => {
  try {
    const targetId = parseUserId(req.params.userId)
    if (!targetId) return res.status(400).json({ message: 'Invalid user id' })
    if (!(await assertSelfOrUserAdmin(req, res, targetId))) return
    const [rows] = await pool.query('SELECT sign FROM users WHERE uid = ? LIMIT 1', [targetId])
    const file = path.basename(String(rows[0]?.sign || ''))
    if (!file || file === '.' || file === '..') return res.status(404).json({ message: 'No signature file' })
    const filePath = path.join(uploadRoot, 'sign', file)
    if (fs.existsSync(filePath)) return res.download(filePath)
    const key = `upload/sign/${file}`
    if (isStorageEnabled() && (await objectExists(key)) && (await pipeBucketObjectToResponse(res, key))) return
    return res.status(404).json({ message: 'File not found' })
  } catch (e) {
    console.error('[users] signature download:', e.code || e.message)
    res.status(500).json({ message: 'Failed to download signature' })
  }
})

let _inspectionIdColCache = null
async function getInspectionIdColumn() {
  if (_inspectionIdColCache) return _inspectionIdColCache
  const [iIdRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'bridge_inspection_id'`)
  _inspectionIdColCache = iIdRows.length ? 'bridge_inspection_id' : 'inspection_id'
  return _inspectionIdColCache
}

function bridgeTrackingJoinsSql(inspectionIdCol) {
  const idCol = inspectionIdCol
  return `
    LEFT JOIN (
      SELECT i1.*
      FROM bridge_inspection i1
      INNER JOIN (
        SELECT
          bridge_id,
          CAST(
            SUBSTRING_INDEX(
              GROUP_CONCAT(
                CAST(\`${idCol}\` AS CHAR)
                ORDER BY
                  CASE
                    WHEN status = 'Approved' THEN 4
                    WHEN status = 'Confirmed' THEN 3
                    WHEN status = 'Pending' THEN 2
                    WHEN status = 'Closed' THEN 1
                    ELSE 0
                  END DESC,
                  \`${idCol}\` DESC
              ),
              ',',
              1
            ) AS UNSIGNED
          ) AS pick_id
        FROM bridge_inspection
        GROUP BY bridge_id
      ) pick ON pick.bridge_id = i1.bridge_id AND pick.pick_id = i1.\`${idCol}\`
    ) li ON li.bridge_id = b.bridge_id
    LEFT JOIN (
      SELECT si1.*
      FROM schedule_inspecion si1
      INNER JOIN (
        SELECT bridge_id, MAX(si_id) AS mx_si
        FROM schedule_inspecion
        GROUP BY bridge_id
      ) zr ON zr.bridge_id = si1.bridge_id AND zr.mx_si = si1.si_id
    ) sreg ON sreg.bridge_id = b.bridge_id
    LEFT JOIN (
      SELECT a1.*
      FROM schedule_adhoc_inspecion a1
      INNER JOIN (
        SELECT bridge_id, MAX(adhoc_inspecion_id) AS mx_ad
        FROM schedule_adhoc_inspecion
        GROUP BY bridge_id
      ) za ON za.bridge_id = a1.bridge_id AND za.mx_ad = a1.adhoc_inspecion_id
    ) sadh ON sadh.bridge_id = b.bridge_id`
}

function latestBridgeRejectionJoinSql() {
  return `
    LEFT JOIN (
      SELECT rc1.*
      FROM bridge_rejection_comment rc1
      INNER JOIN (
        SELECT bridge_id, MAX(rejection_id) AS mx_rejection_id
        FROM bridge_rejection_comment
        GROUP BY bridge_id
      ) rmx ON rmx.bridge_id = rc1.bridge_id AND rmx.mx_rejection_id = rc1.rejection_id
    ) brc ON brc.bridge_id = b.bridge_id`
}

function bridgeTrackingSelectSql(inspectionIdCol) {
  const idCol = inspectionIdCol
  return `
    li.\`${idCol}\` AS latest_bridge_inspection_id,
    li.status AS latest_inspection_status,
    li.bmc_inspection_status AS latest_bmc_inspection_status,
    sreg.si_id AS schedule_regular_si_id,
    sreg.status AS schedule_regular_status,
    sreg.updated_on AS schedule_regular_at,
    sadh.adhoc_inspecion_id AS schedule_adhoc_id,
    sadh.status AS schedule_adhoc_status,
    sadh.updated_on AS schedule_adhoc_at,
    li.boq_conclusion_report AS latest_boq_conclusion_report,
    li.boq_structure_layout_images AS latest_boq_structure_layout_images`
}

function enrichBridgeTrackingRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const lifecycle_stage = computeBridgeLifecycleStage(row)
    return {
      ...row,
      lifecycle_stage,
      tracking_status_hint: bridgeTrackingStatusHint(row),
    }
  })
}

router.get('/bridge-list', async (req, res) => {
  try {
    const inspectionIdCol = await getInspectionIdColumn()
    let page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(2000, Math.max(1, parseInt(req.query.limit, 10) || 10))
    const params = []
    let where = `LOWER(TRIM(IFNULL(b.status, ''))) <> 'closed'`
    if (req.query.status) {
      where += ' AND b.status = ?'
      params.push(req.query.status)
    }
    if (req.query.bmc_status) {
      where += ' AND b.bmc_status = ?'
      params.push(req.query.bmc_status)
    }
    where = appendProjectNameFilter(where, params, req.query, 'b')
    const structureType = String(
      req.query.structure_type || req.query.type_of_structure || req.query.type_of_bridge || '',
    ).trim()
    if (structureType) {
      where += ' AND b.type_of_bridge = ?'
      params.push(structureType)
    }
    if (req.query.highway_no) {
      where += ' AND b.highway_no = ?'
      params.push(req.query.highway_no)
    }
    if (req.query.search) {
      const q = `%${req.query.search.trim()}%`
      where +=
        ' AND (b.bridge_identity_no LIKE ? OR b.project_name LIKE ? OR b.bridge_no LIKE ? OR b.chainage LIKE ? OR b.highway_no LIKE ?)'
      params.push(q, q, q, q, q)
    }
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS c FROM bridge b WHERE ${where}`,
      params
    )
    const total = Number(countRows[0]?.c || 0)
    const totalPages = Math.ceil(total / limit) || 1
    if (total > 0 && page > totalPages) page = totalPages
    const offset = (page - 1) * limit
    const [rows] = await pool.query(
      `SELECT b.*, s.state_name, s.state_code,
              brc.comment AS rejection_comment, brc.comment_on AS rejection_date,
              ${bridgeTrackingSelectSql(inspectionIdCol)}
       FROM bridge b
       LEFT JOIN state s ON s.state_id = b.state_id
       ${latestBridgeRejectionJoinSql()}
       ${bridgeTrackingJoinsSql(inspectionIdCol)}
       WHERE ${where}
       ORDER BY b.bridge_id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params
    )
    res.json({
      data: enrichBridgeTrackingRows(rows),
      total,
      page,
      limit,
      totalPages,
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridges/:bridgeId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT b.*, s.state_name, s.state_code,
              COALESCE(zc.zone_name, zi.zone_name, NULLIF(TRIM(b.zone), '')) AS zone_name
       FROM bridge b
       LEFT JOIN state s ON s.state_id = b.state_id
       LEFT JOIN zone zc ON zc.zone_code = TRIM(b.zone)
       LEFT JOIN zone zi ON zi.zone_id = b.zone
       WHERE b.bridge_id = ? LIMIT 1`,
      [req.params.bridgeId]
    )
    if (!rows[0]) return res.status(404).json({ message: 'Bridge not found' })
    res.json(rows[0])
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

let spanSchemaReady = false
let spanSchemaPromise = null

/** One-shot schema check — never stack ALTER/CREATE under metadata locks (causes global API timeouts). */
async function ensureSpanArrangementSchema() {
  if (spanSchemaReady) return
  if (spanSchemaPromise) return spanSchemaPromise

  spanSchemaPromise = (async () => {
    const conn = await pool.getConnection()
    try {
      try {
        await conn.query('SET SESSION lock_wait_timeout = 5')
      } catch {
        /* ignore */
      }

      const [tables] = await conn.query(
        `SELECT TABLE_NAME AS name FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sapn_arrangment'`
      )
      if (!tables?.length) {
        await conn.query(
          `CREATE TABLE IF NOT EXISTS sapn_arrangment (
            sp_id INT NOT NULL AUTO_INCREMENT,
            bridge_id INT NOT NULL,
            span_material VARCHAR(250) NOT NULL,
            span_type VARCHAR(256) NOT NULL,
            span_length FLOAT(10,4) NOT NULL,
            created_by INT NOT NULL DEFAULT 0,
            created_on DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_by INT NULL,
            updated_on DATETIME NULL ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (sp_id),
            KEY idx_sapn_arrangment_bridge_id (bridge_id)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
        )
        spanSchemaReady = true
        return
      }

      const [cols] = await conn.query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sapn_arrangment'`
      )
      const colSet = new Set((cols || []).map((c) => String(c.name)))
      const [idxRows] = await conn.query(
        `SELECT INDEX_NAME AS name FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sapn_arrangment'`
      )
      const indexes = new Set((idxRows || []).map((r) => String(r.name)))

      const softAlter = async (sql) => {
        try {
          await conn.query(sql)
        } catch (e) {
          const msg = String(e?.message || '')
          if (/Lock wait timeout|metadata lock/i.test(msg)) {
            console.warn('[sapn_arrangment] alter deferred:', msg)
          }
        }
      }

      if (!colSet.has('updated_by')) {
        await softAlter('ALTER TABLE sapn_arrangment ADD COLUMN updated_by INT NULL')
      }
      if (!colSet.has('updated_on')) {
        await softAlter(
          'ALTER TABLE sapn_arrangment ADD COLUMN updated_on DATETIME NULL ON UPDATE CURRENT_TIMESTAMP'
        )
      }
      if (!indexes.has('idx_sapn_arrangment_bridge_id')) {
        await softAlter('ALTER TABLE sapn_arrangment ADD INDEX idx_sapn_arrangment_bridge_id (bridge_id)')
      }
      // Skip MODIFY/ADD PRIMARY KEY on every request — those are the lock storms.
      spanSchemaReady = true
    } finally {
      conn.release()
    }
  })()
    .catch((e) => {
      console.warn('[sapn_arrangment] schema ensure failed:', e?.message || e)
      spanSchemaReady = true
    })
    .finally(() => {
      spanSchemaPromise = null
    })

  return spanSchemaPromise
}

router.get('/bridges/:bridgeId/span-arrangement', async (req, res) => {
  try {
    await ensureSpanArrangementSchema()
    const bridgeId = Number(req.params.bridgeId)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0) {
      return res.status(400).json({ message: 'Invalid bridgeId' })
    }

    const [rows] = await pool.query(
      `SELECT sp_id, bridge_id, span_material, span_type, span_length
       FROM sapn_arrangment
       WHERE bridge_id = ?
       ORDER BY sp_id ASC`,
      [bridgeId]
    )
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.put('/bridges/:bridgeId/span-arrangement', optionalAuth, async (req, res) => {
  try {
    await ensureSpanArrangementSchema()
    const bridgeId = Number(req.params.bridgeId)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0) {
      return res.status(400).json({ message: 'Invalid bridgeId' })
    }

    const spans = Array.isArray(req.body?.spans) ? req.body.spans : []
    const userId = Number(req.user?.uid || 0)

    await pool.query('DELETE FROM sapn_arrangment WHERE bridge_id = ?', [bridgeId])

    for (const s of spans) {
      const material = String(s?.material || '').trim()
      const type = String(s?.type || '').trim()
      const lengthNum = Number(s?.length)
      if (!material || !type || !Number.isFinite(lengthNum) || lengthNum <= 0) continue

      await pool.query(
        `INSERT INTO sapn_arrangment
         (bridge_id, span_material, span_type, span_length, created_by, created_on, updated_by)
         VALUES (?, ?, ?, ?, ?, NOW(), ?)`,
        [bridgeId, material, type, lengthNum, userId, userId]
      )
    }

    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

// Legacy compatibility endpoints
router.get('/bridge/span_arrangment/:bridgeId', async (req, res) => {
  try {
    await ensureSpanArrangementSchema()
    const bridgeId = Number(req.params.bridgeId)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0) {
      return res.status(400).json({ message: 'Invalid bridgeId' })
    }
    const [rows] = await pool.query(
      `SELECT sp_id, bridge_id, span_material, span_type, span_length
       FROM sapn_arrangment
       WHERE bridge_id = ?
       ORDER BY sp_id ASC`,
      [bridgeId]
    )
    res.json(rows)
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridge/span_arrangment/:bridgeId', optionalAuth, async (req, res) => {
  try {
    await ensureSpanArrangementSchema()
    const bridgeId = Number(req.params.bridgeId)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0) {
      return res.status(400).json({ message: 'Invalid bridgeId' })
    }

    const spans = Array.isArray(req.body?.spans) ? req.body.spans : []
    const userId = Number(req.user?.uid || 0)

    await pool.query('DELETE FROM sapn_arrangment WHERE bridge_id = ?', [bridgeId])
    for (const s of spans) {
      const material = String(s?.material || '').trim()
      const type = String(s?.type || '').trim()
      const lengthNum = Number(s?.length)
      if (!material || !type || !Number.isFinite(lengthNum) || lengthNum <= 0) continue
      await pool.query(
        `INSERT INTO sapn_arrangment
         (bridge_id, span_material, span_type, span_length, created_by, created_on, updated_by)
         VALUES (?, ?, ?, ?, ?, NOW(), ?)`,
        [bridgeId, material, type, lengthNum, userId, userId]
      )
    }
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridges', optionalAuth, async (req, res) => {
  try {
    const b = normalizeBridgePayload(req.body || {})
    applyWorkflowFieldGuard('bridge', b, { isReviewer: isReviewerDbRole(req.user?.user_role), req })
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge'`
    )

    const normalized = {
      ...b,
      bridge_images: '',
      status: b.status || 'Pending',
      bmc_status: b.bmc_status || 'No',
      bmc_user: Number(req.user?.uid || 0),
      is_inspecion_schedule: 'No',
      created_by: Number(req.user?.uid || 0),
      updated_by: Number(req.user?.uid || 0),
      created_on: new Date(),
      updated_on: new Date(),
      date: new Date().toISOString().slice(0, 19).replace('T', ' '),
    }

    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (key === 'bridge_id') continue
      const current = normalized[key]
      if (current !== undefined && current !== null && current !== '') continue

      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (nullable || hasDefault) continue

      if (String(c.DATA_TYPE).toLowerCase() === 'enum') {
        normalized[key] = ensureEnumValue(c, current, 'No')
      } else {
        normalized[key] = fallbackValueForDataType(c.DATA_TYPE)
      }
    }

    const emptyOnCreate = [
      'direction_of_inventory_start',
      'direction_of_inventory_end',
      'latitude',
      'longitude',
      'consultant_name',
      'popular_name_of_bridge',
      'custodian',
      'engineer_designation',
      'contact_details',
      'email_id',
      'departmental_chainage',
      'departmental_bridge_number',
      'bridge_side',
      'width_of_bridge',
      'length_of_bridge',
      'height_of_bridge',
      'traffic_lane_on_bridge',
      'type_of_bridge',
      'age_of_bridge',
      'structural_form',
      'material_of_construction',
      'loading_as_per_irc',
      'hydraluic_tone_weightage',
      'pay_load',
      'bridge_crossing_feature',
      'rating_of_deck_geometry',
      'rating_for_vertical_clearance',
      'rating_of_waterway_adequacy',
      'rating_of_average_daily_traffic',
      'rating_for_social_importance',
      'rating_for_economic_growth_potential',
      'rating_alternate_route',
      'rating_environmental_impact',
    ]
    for (const key of emptyOnCreate) {
      normalized[key] = ''
    }
    if (normalized.total_no_of_span == null || normalized.total_no_of_span === '') {
      normalized.total_no_of_span = 0
    }

    const stepFlags = [
      'structure_data_bridge',
      'general_bridge',
      'approaches_bridge',
      'protection_works_bridge',
      'foundation_bridge',
      'substructure_bridge',
      'bearing_and_pedistal_bridge',
      'superstructure_bridge',
      'expansion_joint_bridge',
      'wearing_coat_bridge',
      'handrails_parapets_crash_barriers_bridge',
    ]
    for (const key of stepFlags) {
      if (normalized[key] == null || normalized[key] === '') normalized[key] = 'No'
    }
    if (normalized.form_filled == null || normalized.form_filled === '') {
      normalized.form_filled = 'No'
    }

    const use = Object.keys(normalized).filter((k) => normalized[k] !== undefined)
    const placeholders = use.map(() => '?').join(', ')
    const [r] = await pool.query(
      `INSERT INTO bridge (${use.join(', ')}) VALUES (${placeholders})`,
      use.map((c) => normalized[c])
    )
    res.status(201).json({ bridge_id: r.insertId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.put('/bridges/:bridgeId', optionalAuth, async (req, res) => {
  try {
    const raw = req.body || {}
    const b = { ...raw }
    // Map known camelCase aliases only when explicitly present in request.
    if (raw.projectName !== undefined) b.project_name = raw.projectName
    if (raw.state !== undefined) b.state_id = raw.state
    if (raw.roadType !== undefined) b.road_type = raw.roadType
    if (raw.roadHighwayNo !== undefined) b.highway_no = raw.roadHighwayNo
    if (raw.bridgeNo !== undefined) b.bridge_no = raw.bridgeNo
    if (raw.bridgeIdentityNo !== undefined) b.bridge_identity_no = raw.bridgeIdentityNo
    // Legacy schema: `bmc_status` is NOT NULL in DB. Some frontend updates send it as null.
    // Only coerce when it is explicitly present in request.
    if (Object.prototype.hasOwnProperty.call(b, 'bmc_status') && (b.bmc_status === null || b.bmc_status === '')) {
      b.bmc_status = 'No'
    }
    if (Object.prototype.hasOwnProperty.call(b, 'bmcStatus') && (b.bmcStatus === null || b.bmcStatus === '')) {
      b.bmc_status = 'No'
      delete b.bmcStatus
    }
    applyWorkflowFieldGuard('bridge', b, { isReviewer: isReviewerDbRole(req.user?.user_role), req })
    const fields = []
    const vals = []
    for (const k of Object.keys(b)) {
      if (BRIDGE_COLUMNS.has(k)) {
        fields.push(`${k} = ?`)
        vals.push(b[k])
      }
    }
    if (!fields.length) return res.json({ success: true })
    vals.push(req.params.bridgeId)
    await pool.query(`UPDATE bridge SET ${fields.join(', ')}, updated_on = NOW() WHERE bridge_id = ?`, vals)
    // Submit-to-BMC (status=Completed) or any step-flag update → refresh form_filled.
    if (
      Object.prototype.hasOwnProperty.call(b, 'status') ||
      Object.keys(b).some((k) => String(k).endsWith('_bridge'))
    ) {
      await refreshBridgeFormFilled(pool, req.params.bridgeId, req.user?.uid || 0)
    }
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.delete('/bridges/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = /^\d{1,10}$/.test(String(req.params.bridgeId)) ? Number(req.params.bridgeId) : 0
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridge id' })
    const role = req.user?.user_role
    if (!isBmsDbRole(role)) {
      auditLog('authz.denied', { action: 'bridge.delete', target: bridgeId }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    }
    const [rows] = await pool.query('SELECT bridge_id, bmc_status FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    if (!rows[0]) return res.status(404).json({ message: 'Bridge not found' })
    // Approved inventory can only be removed by a Super Admin (UI hides delete for approved bridges).
    if (String(rows[0].bmc_status || '') === 'Approved' && !isSuperAdminDbRole(role)) {
      auditLog('authz.denied', { action: 'bridge.delete_approved', target: bridgeId }, req, 'warn')
      return res.status(403).json({ message: 'Approved bridges can only be deleted by a Super Admin' })
    }
    await pool.query('DELETE FROM bridge WHERE bridge_id = ?', [bridgeId])
    auditLog('bridge.delete', { target: bridgeId }, req, 'warn')
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridges/:bridgeId/approve', requireReviewer, async (req, res) => {
  try {
    await applyBridgeBmcDecision(pool, req.params.bridgeId, 'approved', req.user?.uid || 0)
    auditLog('workflow.bridge.approve', { target: Number(req.params.bridgeId) || null }, req)
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridges/:bridgeId/reject', requireReviewer, async (req, res) => {
  try {
    const bridgeId = req.params.bridgeId
    const comment = String(req.body?.comment || '').trim().slice(0, 2000)
    await applyBridgeBmcDecision(pool, bridgeId, 'rejected', req.user?.uid || 0)
    auditLog('workflow.bridge.reject', { target: Number(bridgeId) || null }, req)
    if (comment) {
      try {
        // Ensure table has AUTO_INCREMENT on rejection_id before INSERT
        await pool.query(
          `ALTER TABLE bridge_rejection_comment MODIFY rejection_id INT NOT NULL AUTO_INCREMENT`
        )
      } catch (_) { /* ignore if already set */ }
      try {
        await pool.query(
          `INSERT INTO bridge_rejection_comment (bridge_id, comment, comment_by, comment_on) VALUES (?, ?, ?, CURDATE())`,
          [bridgeId, comment, req.user?.uid || 0]
        )
      } catch (insertErr) {
        console.error('Could not save rejection comment:', insertErr.message)
      }
    }
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

/** Explicit archive — sets bridge.status = Closed (leaves active inventory queues). */
router.post('/bridges/:bridgeId/close', requireReviewer, async (req, res) => {
  try {
    await closeBridgeInventory(pool, req.params.bridgeId, req.user?.uid || 0)
    auditLog('workflow.bridge.close', { target: Number(req.params.bridgeId) || null }, req)
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

for (const path of ['location', 'administration', 'geometric', 'classification', 'functional-rating', 'socio-economic-rating', 'structure-data', 'general-data', 'approaches-data']) {
  router.put(`/bridges/:bridgeId/${path}`, optionalAuth, async (req, res) => {
    try {
      await pool.query('UPDATE bridge SET updated_on = NOW() WHERE bridge_id = ?', [req.params.bridgeId])
      res.json({ success: true, note: 'Partial update; map fields in bridge table via full PUT /bridges/:id if needed.' })
    } catch (e) {
      res.status(500).json({ message: e.message })
    }
  })
}

router.get('/bridge/get_states', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT state_id, state_name, state_code FROM state ORDER BY state_name')
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// Same pattern as get_states: return actual table columns (no aliases).
router.get('/bridge/get_material_of_construction', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT moc_id, material_of_construction_code, material_of_construction_description
       FROM material_of_construction
       ORDER BY moc_id`
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/get_projects', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT DISTINCT project_name FROM bridge WHERE project_name IS NOT NULL AND TRIM(project_name) <> "" ORDER BY project_name'
    )
    res.json(rows.map((r) => r.project_name))
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/get_zones', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT zone_id, zone_code, zone_name FROM zone ORDER BY zone_code')
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/get_bridge_sides', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT bridge_sides FROM bridge_side ORDER BY bridge_sides')
    res.json(rows.map((r) => r.bridge_sides).filter(Boolean))
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/get_traffic_lanes', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT traffic_lane_code, traffic_lane_desc FROM traffic_lane_on_bridge ORDER BY traffic_lane_code'
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/options/:key', async (req, res) => {
  try {
    const key = String(req.params.key || '').trim()
    // Same rows as GET /bridge/get_material_of_construction (real column names, like state table).
    if (key === 'material_of_construction') {
      const [rows] = await pool.query(
        `SELECT moc_id, material_of_construction_code, material_of_construction_description
         FROM material_of_construction
         ORDER BY moc_id`
      )
      return res.json(rows)
    }
    const map = {
      type_of_bridge: { table: 'type_of_bridge', code: 'type_of_bridge_code', label: 'type_of_bridge' },
      age_of_bridge: { table: 'age_of_bridge', code: 'age_code', label: 'age_when_inspection_done_first' },
      structural_form: { table: 'structural_form', code: 'structural_form_code', label: 'structural_form_description' },
      loading_icr: { table: 'loading_icr', code: 'loading_code', label: 'allowed_loading' },
      hydraluic_tone_weightage: { table: 'hydraluic_tone_weightage', code: 'hydraluic_tone_code', label: 'hydraluic_tone_rating' },
      traffic_lane_on_bridge: {
        table: 'traffic_lane_on_bridge',
        code: 'traffic_lane_code',
        label: 'traffic_lane_desc',
        idColumn: 'traffic_lane_id',
        orderBy: 'traffic_lane_code',
      },
      structural_crossing_feature: {
        table: 'structural_crossing_feature',
        code: 'structural_crossing_feature_code',
        label: 'structural_crossing_feature_description',
      },
      rating_of_deck_geometry: {
        table: 'rating_of_deck_geometry',
        code: 'geometry_rating_code',
        label: 'geometry_rating',
      },
      rating_for_vertical_clearance: {
        table: 'rating_for_vertical_clearance',
        // Store rating code (not row id) in bridge.rating_for_vertical_clearance
        code: 'vertical_clearance_rating_code',
        label: 'vertical_clearance_rating',
        idColumn: 'vertical_clearance_id',
        orderBy: 'vertical_clearance_id',
        // EX (15–10) / MA… (9–4) / shared EX+MA… (3–0) — UI filters by bridge road_type
        extraColumns: ['road_type'],
      },
      rating_of_waterway_adequacy: {
        table: 'rating_of_waterway_adequacy',
        code: 'waterway_rating_code',
        label: 'waterway_rating',
      },
      rating_of_average_daily_traffic: {
        table: 'rating_of_average_daily_traffic',
        code: 'traffic_rating_code',
        label: 'traffic_rating',
      },
      rating_for_social_importance: {
        table: 'rating_for_social_importance',
        code: 'social_importance_code',
        label: 'social_importance_rating',
      },
      rating_for_economic_growth_potential: {
        table: 'rating_for_economic_growth_potential',
        code: 'economic_growth_potential_code',
        label: 'economic_growth_potential_rating',
      },
      rating_alternate_route: {
        table: 'rating_alternate_route',
        code: 'route_rating_code',
        label: 'route_rating',
      },
      rating_environmental_impact: {
        table: 'rating_environmental_impact',
        code: 'environmental_impact_rating_code',
        label: 'environmental_impact_rating',
      },
    }
    const cfg = map[key]
    if (!cfg) return res.status(400).json({ message: 'Invalid options key' })
    const orderBy = cfg.orderBy || cfg.code
    const extras = Array.isArray(cfg.extraColumns)
      ? cfg.extraColumns.map((col) => `\`${col}\``).join(', ')
      : ''
    const extraSql = extras ? `, ${extras}` : ''
    const sql = cfg.idColumn
      ? `SELECT \`${cfg.idColumn}\` AS id, \`${cfg.code}\` AS code, \`${cfg.label}\` AS label${extraSql} FROM \`${cfg.table}\` ORDER BY \`${orderBy}\``
      : `SELECT \`${cfg.code}\` AS code, \`${cfg.label}\` AS label${extraSql} FROM \`${cfg.table}\` ORDER BY \`${orderBy}\``
    const [rows] = await pool.query(sql)
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridge/get_zones_by_state', async (req, res) => {
  try {
    const code = (req.body?.state_code || '').toString().trim()
    if (!code) return res.status(400).json({ message: 'state_code required' })
    const [rows] = await pool.query(
      'SELECT zone_id, zone_code, zone_name FROM zone WHERE zone_code LIKE ? ORDER BY zone_code',
      [`${code}%`]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bridge/get_zones_by_state', async (req, res) => {
  try {
    const code = (req.query.state_code || '').toString().trim()
    if (!code) return res.status(400).json({ message: 'state_code required' })
    const [rows] = await pool.query(
      'SELECT zone_id, zone_code, zone_name FROM zone WHERE zone_code LIKE ? ORDER BY zone_code',
      [`${code}%`]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/bmc/bridge/index/:status', async (req, res) => {
  try {
    const s = (req.params.status || '').toLowerCase()
    let where = '1=1'
    if (s === 'pending') {
      // PHP getBMCBridge('pending'): completed inventory not yet BMC-approved.
      where = `b.status = 'Completed' AND LOWER(TRIM(COALESCE(b.bmc_status, ''))) <> 'approved'`
    } else if (s === 'approved') {
      where = `LOWER(TRIM(b.bmc_status)) = 'approved'`
    } else if (s === 'rejected') {
      where = `LOWER(TRIM(b.bmc_status)) = 'rejected' AND LOWER(TRIM(b.status)) = 'pending'`
    }
    const inspectionIdCol = await getInspectionIdColumn()
    const [rows] = await pool.query(
      `SELECT b.*, s.state_name, s.state_code,
              brc.comment AS rejection_comment, brc.comment_on AS rejection_date,
              li.\`${inspectionIdCol}\` AS latest_bridge_inspection_id,
              li.status AS latest_inspection_status,
              li.bmc_inspection_status AS latest_bmc_inspection_status,
              sreg.si_id AS schedule_regular_si_id,
              sreg.status AS schedule_regular_status,
              sreg.updated_on AS schedule_regular_at,
              sadh.adhoc_inspecion_id AS schedule_adhoc_id,
              sadh.status AS schedule_adhoc_status,
              sadh.updated_on AS schedule_adhoc_at
       FROM bridge b
       LEFT JOIN state s ON s.state_id = b.state_id
       ${latestBridgeRejectionJoinSql()}
       LEFT JOIN (
         SELECT i1.*
         FROM bridge_inspection i1
         INNER JOIN (
           SELECT bridge_id, MAX(\`${inspectionIdCol}\`) AS mx_id
           FROM bridge_inspection
           GROUP BY bridge_id
         ) imx ON imx.bridge_id = i1.bridge_id AND imx.mx_id = i1.\`${inspectionIdCol}\`
       ) li ON li.bridge_id = b.bridge_id
       LEFT JOIN (
         SELECT si1.*
         FROM schedule_inspecion si1
         INNER JOIN (
           SELECT bridge_id, MAX(si_id) AS mx_si
           FROM schedule_inspecion
           GROUP BY bridge_id
         ) zr ON zr.bridge_id = si1.bridge_id AND zr.mx_si = si1.si_id
       ) sreg ON sreg.bridge_id = b.bridge_id
       LEFT JOIN (
         SELECT a1.*
         FROM schedule_adhoc_inspecion a1
         INNER JOIN (
           SELECT bridge_id, MAX(adhoc_inspecion_id) AS mx_ad
           FROM schedule_adhoc_inspecion
           GROUP BY bridge_id
         ) za ON za.bridge_id = a1.bridge_id AND za.mx_ad = a1.adhoc_inspecion_id
       ) sadh ON sadh.bridge_id = b.bridge_id
       WHERE ${where}
       ORDER BY b.bridge_id DESC LIMIT 500`
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

async function inspectionList(req, res, mode) {
  try {
    let page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 10))
    const scope = (() => {
      const q = String(req.query.scope || '').toLowerCase()
      if (q === 'site' || q === 'bmc') return q
      const role = String(req.user?.role || req.user?.userrole || '').toLowerCase()
      if (role.includes('bmc')) return 'bmc'
      return 'site'
    })()
    const w = inspectionWhereClause(mode, scope)
    const params = []
    let where = w
    // Live DBs differ: some use bridge_inspection_id, older ones use inspection_id.
    // Resolve join columns at runtime so ongoing/approved/rejected lists do not fail.
    const [iIdRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'bridge_inspection_id'`)
    const inspectionIdCol = iIdRows.length ? 'bridge_inspection_id' : 'inspection_id'
    const [ircFkRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection_rejection_comment LIKE 'bridge_inspection_id'`)
    const rejectionCommentFkCol = ircFkRows.length ? 'bridge_inspection_id' : 'inspection_id'
    await ensureInspectionSeasonColumns()
    const [snColRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'schedule_notification_id'`)
    const [typeColRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'inspecion_type'`)
    const hasScheduleNotifFk = snColRows.length > 0
    const hasInspecionType = typeColRows.length > 0
    const typeSelect = hasScheduleNotifFk
      ? hasInspecionType
        ? `COALESCE(NULLIF(TRIM(i.inspecion_type), ''), sinn.inspecion_type, '') AS inspection_type`
        : `COALESCE(sinn.inspecion_type, '') AS inspection_type`
      : hasInspecionType
        ? `COALESCE(i.inspecion_type, '') AS inspection_type`
        : `'' AS inspection_type`
    const typeJoin = hasScheduleNotifFk
      ? `LEFT JOIN schedule_inspecion_notification sinn ON sinn.notification_id = i.schedule_notification_id`
      : ''

    where = appendProjectNameFilter(where, params, req.query, 'b')
    const structureType = String(req.query.structure_type || req.query.type_of_bridge || '').trim()
    if (structureType) {
      where += ' AND b.type_of_bridge = ?'
      params.push(structureType)
    }
    if (req.query.highway_no) {
      where += ' AND b.highway_no = ?'
      params.push(String(req.query.highway_no).trim())
    }
    if (req.query.search) {
      const q = `%${req.query.search.trim()}%`
      where += ` AND (
        CAST(i.bridge_id AS CHAR) LIKE ?
        OR CAST(i.\`${inspectionIdCol}\` AS CHAR) LIKE ?
        OR b.bridge_identity_no LIKE ?
        OR b.chainage LIKE ?
        OR b.popular_name_of_bridge LIKE ?
        OR b.highway_no LIKE ?
      )`
      params.push(q, q, q, q, q, q)
    }
    const fromSql = `
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id`
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS c ${fromSql} WHERE ${where}`,
      params
    )
    const total = Number(countRows[0].c || 0)
    const totalPages = Math.ceil(total / limit) || 1
    if (total > 0 && page > totalPages) page = totalPages
    const offset = (page - 1) * limit
    const [rows] = await pool.query(
      `SELECT i.*, i.\`${inspectionIdCol}\` AS bridge_inspection_id, b.bridge_identity_no, b.chainage, b.popular_name_of_bridge, b.bridge_side, b.zone AS bridge_zone_text, b.project_name, b.highway_no, b.type_of_bridge,
              b.direction_of_inventory_start, b.direction_of_inventory_end,
              COALESCE(s_i.state_name, s_b.state_name) AS state_name,
              COALESCE(z_i.zone_name, z_b.zone_name, NULLIF(TRIM(b.zone), '')) AS zone_name,
              irc.comment AS rejection_comment, irc.comment_on AS rejection_date,
              sreg.pre_month AS pre_monsoon,
              sreg.post_month AS post_monsoon,
              sadh.adhoc_inspecion_date AS adhoc_date,
              ${typeSelect}
       ${fromSql}
       LEFT JOIN state s_i ON s_i.state_id = i.state_id
       LEFT JOIN state s_b ON s_b.state_code = TRIM(CAST(b.state_id AS CHAR)) AND TRIM(CAST(b.state_id AS CHAR)) <> ''
       LEFT JOIN zone z_i ON z_i.zone_id = i.zone_id
       LEFT JOIN zone z_b ON z_b.zone_code = TRIM(b.zone) AND TRIM(b.zone) <> ''
       ${typeJoin}
       LEFT JOIN (
         SELECT rc1.*
         FROM bridge_inspection_rejection_comment rc1
         INNER JOIN (
           SELECT \`${rejectionCommentFkCol}\` AS inspection_fk, MAX(rejection_id) AS mx_rejection_id
           FROM bridge_inspection_rejection_comment
           GROUP BY \`${rejectionCommentFkCol}\`
         ) rmx ON rmx.inspection_fk = rc1.\`${rejectionCommentFkCol}\` AND rmx.mx_rejection_id = rc1.rejection_id
       ) irc ON irc.\`${rejectionCommentFkCol}\` = i.\`${inspectionIdCol}\`
       LEFT JOIN (
         SELECT si1.bridge_id, si1.pre_month, si1.post_month
         FROM schedule_inspecion si1
         INNER JOIN (
           SELECT bridge_id, MAX(si_id) AS mx_si
           FROM schedule_inspecion
           GROUP BY bridge_id
         ) zr ON zr.bridge_id = si1.bridge_id AND zr.mx_si = si1.si_id
       ) sreg ON sreg.bridge_id = b.bridge_id
       LEFT JOIN (
         SELECT a1.bridge_id, a1.adhoc_inspecion_date
         FROM schedule_adhoc_inspecion a1
         INNER JOIN (
           SELECT bridge_id, MAX(adhoc_inspecion_id) AS mx_ad
           FROM schedule_adhoc_inspecion
           GROUP BY bridge_id
         ) za ON za.bridge_id = a1.bridge_id AND za.mx_ad = a1.adhoc_inspecion_id
       ) sadh ON sadh.bridge_id = b.bridge_id
       WHERE ${where}
       ORDER BY i.created_on DESC, i.\`${inspectionIdCol}\` DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )
    res.json({ data: rows, total, page, limit, totalPages })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
}

// Site Schedule Inspection List — PHP Inspection::index (pending schedule_inspecion_notification rows).
router.get('/schedule-inspection-list', optionalAuth, async (req, res) => {
  try {
    let page = Math.max(1, parseInt(req.query.page, 10) || 1)
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 10))
    const { today, future } = scheduleNotificationDateRange()
    const { where, params } = await buildScheduleNotificationFilters(req)
    const fromSql = `
      FROM schedule_inspecion_notification sin
      INNER JOIN bridge b ON b.bridge_id = sin.bridge_id
      WHERE ${where}`

    const [[upcomingCountRows], [overdueCountRows]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS c ${fromSql} AND sin.reminder_date BETWEEN ? AND ?`, [
        ...params,
        today,
        future,
      ]),
      pool.query(`SELECT COUNT(*) AS c ${fromSql} AND sin.reminder_date < ?`, [...params, today]),
    ])
    const total =
      Number(upcomingCountRows[0]?.c || 0) + Number(overdueCountRows[0]?.c || 0)
    const totalPages = Math.ceil(total / limit) || 1
    if (total > 0 && page > totalPages) page = totalPages
    const offset = (page - 1) * limit

    const listSql = `
      SELECT * FROM (
        ${scheduleNotificationListSelectSql()}, 0 AS is_overdue
        ${fromSql} AND sin.reminder_date BETWEEN ? AND ?
        UNION ALL
        ${scheduleNotificationListSelectSql()}, 1 AS is_overdue
        ${fromSql} AND sin.reminder_date < ?
      ) schedule_rows
      ORDER BY is_overdue ASC, reminder_date ASC
      LIMIT ? OFFSET ?`

    const [rows] = await pool.query(listSql, [
      ...params,
      today,
      future,
      ...params,
      today,
      limit,
      offset,
    ])

    const data = rows.map((r) => ({
      ...r,
      reminder_date: formatReminderDate(r.reminder_date),
      inspection_type: r.inspecion_type || r.inspection_type || '',
      is_overdue: Boolean(Number(r.is_overdue)),
    }))

    res.json({ data, total, page, limit, totalPages })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})
router.get('/ongoing-inspection-list', (req, res) => inspectionList(req, res, 'ongoing'))
router.get('/approved-inspection-list', (req, res) => inspectionList(req, res, 'approved'))
router.get('/rejected-inspection-list', (req, res) => inspectionList(req, res, 'rejected'))
router.get('/pending-approval-inspection-list', (req, res) => inspectionList(req, res, 'pending_approval'))

router.get('/inspection/foundation/:inspectionId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const [rows] = await pool.query(
      `SELECT foundation_id, bridge_inspection_id, foundation_name, foundation_type, material,
              floating_bodies_boulders, floating_bodies_boulders_image,
              condition_of_foundation, condition_of_foundation_image,
              seepage_vehicle_impact, seepage_vehicle_impact_image,
              status, created_on, updated_on
       FROM foundation
       WHERE bridge_inspection_id = ? AND (status IS NULL OR status <> 'In-Active')
       ORDER BY foundation_id ASC`,
      [inspectionId]
    )
    if (Array.isArray(rows) && rows.length) {
      return res.json({ success: true, data: rows })
    }

    // Legacy fallback: pre-filled bridge master data may exist only in foundation_bridge.
    const [inspectionRows] = await pool.query(
      'SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1',
      [inspectionId]
    )
    const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
    if (!bridgeId) {
      return res.json({ success: true, data: [] })
    }

    const [legacyRows] = await pool.query(
      `SELECT foundation_type, material, status, updated_on
       FROM foundation_bridge
       WHERE bridge_id = ? AND (status IS NULL OR status <> 'In-Active')
       ORDER BY foundation_bridge_id DESC
       LIMIT 1`,
      [bridgeId]
    )

    if (!Array.isArray(legacyRows) || !legacyRows.length) {
      return res.json({ success: true, data: [] })
    }

    const legacy = legacyRows[0] || {}
    return res.json({
      success: true,
      data: [
        {
          foundation_id: null,
          bridge_inspection_id: inspectionId,
          foundation_name: '',
          foundation_type: legacy.foundation_type || '',
          material: legacy.material || '',
          floating_bodies_boulders: '',
          condition_of_foundation: '',
          seepage_vehicle_impact: '',
          status: legacy.status || 'Active',
          created_on: null,
          updated_on: legacy.updated_on || null,
        },
      ],
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.post('/inspection/foundation/:inspectionId', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const body = req.body || {}
    const payload = {
      foundation_name: String(body.foundation_name || '').trim(),
      foundation_type: String(body.foundation_type || '').trim(),
      material: String(body.material || '').trim(),
      floating_bodies_boulders: String(body.floating_bodies_boulders || '').trim(),
      condition_of_foundation: String(body.condition_of_foundation || '').trim(),
      seepage_vehicle_impact: String(body.seepage_vehicle_impact || '').trim(),
    }
    if (!payload.foundation_name) {
      return res.status(400).json({ success: false, message: 'Foundation name is required' })
    }
    const [result] = await pool.query(
      `INSERT INTO foundation
       (bridge_inspection_id, foundation_name, foundation_type, material, floating_bodies_boulders,
        condition_of_foundation, seepage_vehicle_impact, status, created_by, created_on, updated_by, updated_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, NOW(), ?, NOW())`,
      [
        inspectionId,
        payload.foundation_name,
        payload.foundation_type,
        payload.material,
        payload.floating_bodies_boulders,
        payload.condition_of_foundation,
        payload.seepage_vehicle_impact,
        Number(req.user?.uid || 0),
        Number(req.user?.uid || 0),
      ]
    )
    await markInspectionSectionYes(pool, inspectionId, 'foundation', req.user?.uid || 0)
    const [rows] = await pool.query('SELECT * FROM foundation WHERE foundation_id = ? LIMIT 1', [result.insertId])
    res.json({ success: true, data: rows[0] || null })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.put('/inspection/foundation/:inspectionId/:foundationId', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const foundationId = Number(req.params.foundationId || 0)
    if (!inspectionId || !foundationId) {
      return res.status(400).json({ success: false, message: 'Invalid inspection/foundation id' })
    }
    const body = req.body || {}
    const payload = {
      foundation_name: String(body.foundation_name || '').trim(),
      foundation_type: String(body.foundation_type || '').trim(),
      material: String(body.material || '').trim(),
      floating_bodies_boulders: String(body.floating_bodies_boulders || '').trim(),
      condition_of_foundation: String(body.condition_of_foundation || '').trim(),
      seepage_vehicle_impact: String(body.seepage_vehicle_impact || '').trim(),
    }
    if (!payload.foundation_name) {
      return res.status(400).json({ success: false, message: 'Foundation name is required' })
    }
    await pool.query(
      `UPDATE foundation
       SET foundation_name = ?, foundation_type = ?, material = ?, floating_bodies_boulders = ?,
           condition_of_foundation = ?, seepage_vehicle_impact = ?, updated_by = ?, updated_on = NOW()
       WHERE foundation_id = ? AND bridge_inspection_id = ?`,
      [
        payload.foundation_name,
        payload.foundation_type,
        payload.material,
        payload.floating_bodies_boulders,
        payload.condition_of_foundation,
        payload.seepage_vehicle_impact,
        Number(req.user?.uid || 0),
        foundationId,
        inspectionId,
      ]
    )
    await markInspectionSectionYes(pool, inspectionId, 'foundation', req.user?.uid || 0)
    const [rows] = await pool.query('SELECT * FROM foundation WHERE foundation_id = ? LIMIT 1', [foundationId])
    res.json({ success: true, data: rows[0] || null })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.delete('/inspection/foundation/:inspectionId/:foundationId', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const foundationId = Number(req.params.foundationId || 0)
    if (!inspectionId || !foundationId) {
      return res.status(400).json({ success: false, message: 'Invalid inspection/foundation id' })
    }
    await pool.query(
      `UPDATE foundation
       SET status = 'In-Active', updated_by = ?, updated_on = NOW()
       WHERE foundation_id = ? AND bridge_inspection_id = ?`,
      [Number(req.user?.uid || 0), foundationId, inspectionId]
    )
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspections/:inspectionId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspection id' })

    const [iIdRows] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'bridge_inspection_id'`)
    const inspectionIdCol = iIdRows.length ? 'bridge_inspection_id' : 'inspection_id'

    const [rows] = await pool.query(
      `SELECT i.*, i.\`${inspectionIdCol}\` AS bridge_inspection_id,
              b.bridge_identity_no, b.bridge_no, b.chainage, b.highway_no, b.popular_name_of_bridge, b.bridge_side, b.project_name,
              b.type_of_bridge, b.bridge_crossing_feature,
              COALESCE(s_i.state_name, s_b.state_name) AS state_name,
              COALESCE(z_i.zone_name, z_b.zone_name, NULLIF(TRIM(b.zone), '')) AS zone_name
       FROM bridge_inspection i
       LEFT JOIN bridge b ON b.bridge_id = i.bridge_id
       LEFT JOIN state s_i ON s_i.state_id = i.state_id
       LEFT JOIN state s_b ON s_b.state_code = TRIM(CAST(b.state_id AS CHAR)) AND TRIM(CAST(b.state_id AS CHAR)) <> ''
       LEFT JOIN zone z_i ON z_i.zone_id = i.zone_id
       LEFT JOIN zone z_b ON z_b.zone_code = TRIM(b.zone) AND TRIM(b.zone) <> ''
       WHERE i.\`${inspectionIdCol}\` = ? LIMIT 1`,
      [inspectionId]
    )
    if (!rows[0]) return res.status(404).json({ message: 'Not found' })
    res.json(rows[0])
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/inspection/distress/:inspectionId', async (req, res) => {
  try {
    await ensureNonStructuralDistressTable(pool)
    await ensureBridgeInspectionDistressColumns(pool)
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspection id' })
    const tableType = String(req.query?.table_type || '').trim()
    const componentName = String(req.query?.component_name || '').trim()
    const where = ['bridge_inspection_id = ?']
    const params = [inspectionId]
    const nonStructuralTableType = canonicalNonStructuralTableType(tableType)
    if (tableType) {
      const variants = nonStructuralTableTypeMatches(tableType)
      if (variants.length) {
        where.push(`table_type IN (${variants.map(() => '?').join(',')})`)
        params.push(...variants)
      } else if (isFoundationTableType(tableType)) {
        where.push('LOWER(table_type) = ?')
        params.push('foundation')
      } else {
        where.push('table_type = ?')
        params.push(tableType)
      }
    }
    if (componentName) {
      const compLower = componentName.toLowerCase()
      if (compLower === 'foundation') {
        where.push(
          `id IN (SELECT inspection_distress_id FROM inspection_cause_rating WHERE bridge_inspection_id = ? AND LOWER(component_name) = 'foundation')`
        )
        params.push(inspectionId)
      } else {
        where.push(
          'id IN (SELECT inspection_distress_id FROM inspection_cause_rating WHERE bridge_inspection_id = ? AND component_name = ?)'
        )
        params.push(inspectionId, componentName)
      }
    }
    // Soft-deleted non-structural rows use status=Inactive; treat NULL/empty as active for legacy structural rows.
    where.push(`(status IS NULL OR status = '' OR LOWER(status) = 'active')`)
    // All distress (structural + former non-structural) lives in bridge_inspection_distress.
    const [rows] = await pool.query(
      `SELECT * FROM bridge_inspection_distress WHERE ${where.join(' AND ')} ORDER BY id`,
      params
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/inspection/cause_rating/:inspectionId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspection id' })
    const componentName = String(req.query?.component_name || '').trim()
    const where = ['bridge_inspection_id = ?']
    const params = [inspectionId]
    if (componentName) {
      where.push('component_name = ?')
      params.push(componentName)
    }
    const [rows] = await pool.query(
      `SELECT * FROM inspection_cause_rating WHERE ${where.join(' AND ')} ORDER BY id`,
      params
    )
    res.json(rows || [])
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.post('/inspection/distress/upsert', requireAuth, async (req, res) => {
  const conn = await pool.getConnection()
  try {
    await ensureNonStructuralDistressTable(pool)
    await ensureBridgeInspectionDistressColumns(pool)
    const inspectionId = Number(req.body?.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const tableType = String(req.body?.tableType || '').trim() || 'approaches'
    const componentName = String(req.body?.componentName || '').trim() || 'approaches'
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : []
    const expansionScopeId = Number(req.body?.expansionId || req.body?.expansion_id || 0)
    const foundationScopeId = Number(req.body?.foundationId || req.body?.foundation_id || 0)
    const spansScopeId = Number(req.body?.spansId || req.body?.spans_id || 0)
    const userId = resolveActorUserId(req)
    const isFoundationScope = isFoundationTableType(tableType)
    const nonStructuralTableType = canonicalNonStructuralTableType(tableType)
    const persistTableType = nonStructuralTableType
      ? nonStructuralTableType
      : isFoundationScope
        ? 'Foundation'
        : tableType
    const tableTypeVariants = nonStructuralTableType
      ? nonStructuralTableTypeMatches(tableType)
      : [persistTableType]
    const tableTypeInClause = `table_type IN (${tableTypeVariants.map(() => '?').join(',')})`

    const nextId = async (table, idColumn = 'id') => {
      const [mx] = await conn.query(`SELECT COALESCE(MAX(\`${idColumn}\`), 0) AS mx FROM \`${table}\``)
      return Number(mx?.[0]?.mx || 0) + 1
    }

    await conn.beginTransaction()

    const [distressCols] = await conn.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection_distress'`
    )
    const distressColSet = new Set((distressCols || []).map((r) => String(r.COLUMN_NAME || '').toLowerCase()))
    const distressImagesCol =
      (['images', 'distress_images', 'distress_image', 'image'].find((c) => distressColSet.has(c)) || null)
    const hasDistressNosCol = distressColSet.has('distress_nos')
    const hasRepairMethodologyCol = distressColSet.has('repair_methodology')
    const hasElementTypeCol = distressColSet.has('element_type')
    const hasStatusCol = distressColSet.has('status')
    const distressNosOrNull = (v) => {
      if (v === '' || v == null || v === undefined) return null
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0) return null
      return Math.min(4294967295, Math.floor(n))
    }
    const distressRowHasMeasures = (row = {}) =>
      [
        row?.distress_length,
        row?.distress_width,
        row?.distress_depth,
        row?.distress_nos,
        row?.distance_of_distress_x,
        row?.distance_of_distress_y,
      ].some((v) => v != null && String(v).trim() !== '')

    // Keep only ids submitted for this table_type, scoped to foundation / expansion / span when provided.
    // Scope prevents one component/span save from wiping distresses belonging to another.
    const incomingIds = rows.map((r) => Number(r?.id || 0)).filter((n) => n > 0)
    const savedDistressIds = []

    if (isFoundationScope) {
      const foundationWhere = ['bridge_inspection_id = ?', "LOWER(table_type) = 'foundation'"]
      const foundationParams = [inspectionId]
      if (foundationScopeId > 0) {
        foundationWhere.push('foundation = ?')
        foundationParams.push(foundationScopeId)
      }
      if (incomingIds.length) {
        await conn.query(
          `DELETE FROM bridge_inspection_distress
           WHERE ${foundationWhere.join(' AND ')} AND id NOT IN (${incomingIds.map(() => '?').join(',')})`,
          [...foundationParams, ...incomingIds]
        )
      } else {
        await conn.query(
          `DELETE FROM bridge_inspection_distress WHERE ${foundationWhere.join(' AND ')}`,
          foundationParams
        )
      }
    } else {
      const scopeClauses = []
      const scopeParams = []
      if (expansionScopeId > 0) {
        scopeClauses.push('expansion = ?')
        scopeParams.push(expansionScopeId)
      }
      if (spansScopeId > 0) {
        scopeClauses.push('spans = ?')
        scopeParams.push(spansScopeId)
      }
      const scopeSql = scopeClauses.length ? ` AND ${scopeClauses.join(' AND ')}` : ''
      if (incomingIds.length) {
        await conn.query(
          `DELETE FROM bridge_inspection_distress
           WHERE bridge_inspection_id = ? AND ${tableTypeInClause}${scopeSql} AND id NOT IN (${incomingIds.map(() => '?').join(',')})`,
          [inspectionId, ...tableTypeVariants, ...scopeParams, ...incomingIds]
        )
      } else {
        await conn.query(
          `DELETE FROM bridge_inspection_distress WHERE bridge_inspection_id = ? AND ${tableTypeInClause}${scopeSql}`,
          [inspectionId, ...tableTypeVariants, ...scopeParams]
        )
      }
    }

    for (const row of rows) {
      const distressType = String(row?.distress_type || '').trim()
      if (!distressType && !(nonStructuralTableType && distressRowHasMeasures(row))) continue
      const persistDistressType = distressType || 'Not specified'
      const numeric = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
      const id = Number(row?.id || 0)
      const distressNosVal = hasDistressNosCol ? distressNosOrNull(row?.distress_nos) : null
      // Prefer explicit scope ids from the request when the row omitted them.
      const spansValue =
        numeric(row?.spans) ||
        (spansScopeId > 0 ? spansScopeId : 0) ||
        numeric(row?.superstructure_id)
      const foundationValue = numeric(row?.foundation) || (foundationScopeId > 0 ? foundationScopeId : 0)
      const expansionValue = numeric(row?.expansion) || (expansionScopeId > 0 ? expansionScopeId : 0)
      const baseData = [
        persistDistressType,
        String(row?.name_of_span || '').trim() || null,
        String(row?.field_type || '').trim() || null,
        numeric(row?.distress_length),
        numeric(row?.distress_width),
        numeric(row?.distress_depth),
        ...(hasDistressNosCol ? [distressNosVal] : []),
        numeric(row?.distance_of_distress_x),
        numeric(row?.distance_of_distress_y),
        numeric(row?.abutment_A1),
        numeric(row?.abutment_A2),
        numeric(row?.piers),
        spansValue,
        foundationValue,
        expansionValue,
        numeric(row?.lhs_distress),
        numeric(row?.rhs_distress),
      ]
      const distressImagesValue = Array.isArray(row?.images)
        ? row.images.filter(Boolean).map((x) => String(x).trim()).filter(Boolean).join(',')
        : String(row?.images || row?.distress_images || '').trim()
      const repairMethodologyValue = String(row?.repair_methodology || '').trim() || null
      const elementTypeValue = String(row?.element_type || row?.element || '').trim() || null

      let distressId = id > 0 ? id : 0
      if (distressId > 0) {
        const [exists] = await conn.query(
          `SELECT id FROM bridge_inspection_distress
           WHERE id = ? AND bridge_inspection_id = ?${
             isFoundationScope ? " AND LOWER(table_type) = 'foundation'" : ` AND ${tableTypeInClause}`
           } LIMIT 1`,
          isFoundationScope
            ? [distressId, inspectionId]
            : [distressId, inspectionId, ...tableTypeVariants]
        )
        if (!exists?.[0]?.id) {
          // Stale/wrong id from client — always insert a new row instead of silently no-op update.
          distressId = 0
        }
      }
      if (distressId > 0) {
        const extraSet = []
        const updateParams = [...baseData]
        if (distressImagesCol) {
          extraSet.push(`\`${distressImagesCol}\` = ?`)
          updateParams.push(distressImagesValue || null)
        }
        if (hasRepairMethodologyCol) {
          extraSet.push('repair_methodology = ?')
          updateParams.push(repairMethodologyValue)
        }
        if (hasElementTypeCol) {
          extraSet.push('element_type = ?')
          updateParams.push(elementTypeValue)
        }
        if (hasStatusCol) {
          extraSet.push("status = 'Active'")
        }
        extraSet.push('table_type = ?')
        updateParams.push(persistTableType)
        const updateSetExtra = extraSet.length ? `, ${extraSet.join(', ')}` : ''
        await conn.query(
          `UPDATE bridge_inspection_distress
           SET distress_type = ?, name_of_span = ?, field_type = ?,
               distress_length = ?, distress_width = ?, distress_depth = ?,
               ${hasDistressNosCol ? 'distress_nos = ?, ' : ''}
               distance_of_distress_x = ?, distance_of_distress_y = ?,
               abutment_A1 = ?, abutment_A2 = ?, piers = ?, spans = ?,
               foundation = ?, expansion = ?, lhs_distress = ?, rhs_distress = ?${updateSetExtra}
           WHERE id = ? AND bridge_inspection_id = ?${
             isFoundationScope ? " AND LOWER(table_type) = 'foundation'" : ` AND ${tableTypeInClause}`
           }`,
          [
            ...updateParams,
            distressId,
            inspectionId,
            ...(isFoundationScope ? [] : tableTypeVariants),
          ]
        )
      } else {
        distressId = await nextId('bridge_inspection_distress', 'id')
        const measureCols = hasDistressNosCol
          ? [
              'distress_length',
              'distress_width',
              'distress_depth',
              'distress_nos',
              'distance_of_distress_x',
              'distance_of_distress_y',
            ]
          : ['distress_length', 'distress_width', 'distress_depth', 'distance_of_distress_x', 'distance_of_distress_y']
        const insertCols = [
          'id',
          'bridge_inspection_id',
          'table_type',
          'distress_type',
          'name_of_span',
          'field_type',
          ...measureCols,
          'abutment_A1',
          'abutment_A2',
          'piers',
          'spans',
          'foundation',
          'expansion',
          'lhs_distress',
          'rhs_distress',
        ]
        const insertVals = [distressId, inspectionId, persistTableType, ...baseData]
        if (distressImagesCol) {
          insertCols.push(distressImagesCol)
          insertVals.push(distressImagesValue || null)
        }
        if (hasRepairMethodologyCol) {
          insertCols.push('repair_methodology')
          insertVals.push(repairMethodologyValue)
        }
        if (hasElementTypeCol) {
          insertCols.push('element_type')
          insertVals.push(elementTypeValue)
        }
        if (hasStatusCol) {
          insertCols.push('status')
          insertVals.push('Active')
        }
        insertCols.push('created_by', 'created_on')
        insertVals.push(userId)
        await conn.query(
          `INSERT INTO bridge_inspection_distress
           (${insertCols.map((c) => `\`${c}\``).join(', ')})
           VALUES (${insertCols.map((c) => (c === 'created_on' ? 'CURDATE()' : '?')).join(', ')})`,
          insertVals
        )
      }

      if (distressId > 0) savedDistressIds.push(distressId)

      const ratings = row?.ratings && typeof row.ratings === 'object' ? row.ratings : {}
      const [existingCR] = await conn.query(
        'SELECT id FROM inspection_cause_rating WHERE inspection_distress_id = ? LIMIT 1',
        [distressId]
      )
      const causeData = [
        inspectionId,
        componentName,
        numeric(ratings.foundation),
        numeric(ratings.wearing_coat),
        numeric(ratings.expansion_joint),
        numeric(ratings.superstructure),
        persistDistressType,
        numeric(ratings.impact),
        numeric(ratings.abrasion),
        numeric(ratings.erosion),
        numeric(ratings.overload),
        numeric(ratings.fatigue),
        numeric(ratings.temprature),
        numeric(ratings.shrinkage),
        numeric(ratings.settlement),
        numeric(ratings.carbon_dioxide),
        numeric(ratings.sulphates),
        numeric(ratings.carbonation),
        numeric(ratings.alkali),
      ]
      if (existingCR[0]?.id) {
        await conn.query(
          `UPDATE inspection_cause_rating
           SET bridge_inspection_id = ?, component_name = ?, foundation = ?, wearing_coat = ?, expansion_joint = ?, superstructure = ?,
               distress_type = ?, impact = ?, abrasion = ?, erosion = ?, overload = ?, fatigue = ?, temprature = ?, shrinkage = ?,
               settlement = ?, carbon_dioxide = ?, sulphates = ?, carbonation = ?, alkali = ?, updated_by = ?, updated_on = CURDATE()
           WHERE id = ?`,
          [...causeData, userId, existingCR[0].id]
        )
      } else {
        const causeId = await nextId('inspection_cause_rating', 'id')
        await conn.query(
          `INSERT INTO inspection_cause_rating
           (id, inspection_distress_id, bridge_inspection_id, component_name, foundation, wearing_coat, expansion_joint, superstructure,
            distress_type, impact, abrasion, erosion, overload, fatigue, temprature, shrinkage, settlement, carbon_dioxide, sulphates,
            carbonation, alkali, updated_by, updated_on)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE())`,
          [causeId, distressId, ...causeData, userId]
        )
      }
    }

    await conn.commit()
    return res.json({ success: true, ids: savedDistressIds, count: savedDistressIds.length })
  } catch (e) {
    await conn.rollback().catch(() => {})
    return res.status(500).json({ success: false, message: e.message })
  } finally {
    conn.release()
  }
})

router.get('/inspection/last_approved/:bridgeId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM bridge_inspection
       WHERE bridge_id = ?
         AND status = 'Approved'
         AND bmc_inspection_status = 'Approved'
       ORDER BY created_on DESC LIMIT 1`,
      [req.params.bridgeId]
    )
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// BOQ: same rule as the PHP BMC module (Inspection_model::getLastApprovedInspection):
// status = 'Approved', newest bmc_inspection_status_date first.
router.get('/boq/last_approved/:bridgeId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM bridge_inspection
       WHERE bridge_id = ?
         AND status = 'Approved'
       ORDER BY bmc_inspection_status_date DESC, created_on DESC, bridge_inspection_id DESC LIMIT 1`,
      [req.params.bridgeId]
    )
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/boq/distress/:inspectionId', async (req, res) => {
  try {
    await ensureBridgeInspectionDistressColumns(pool)
    const [rows] = await pool.query(
      `SELECT * FROM bridge_inspection_distress
       WHERE bridge_inspection_id = ?
         AND (status IS NULL OR status = '' OR LOWER(status) = 'active')`,
      [req.params.inspectionId]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/boq/distress-data/:inspectionId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspection id' })

    await ensureBridgeInspectionDistressColumns(pool)
    const [allDistress] = await pool.query(
      `SELECT * FROM bridge_inspection_distress
       WHERE bridge_inspection_id = ?
         AND (status IS NULL OR status = '' OR LOWER(status) = 'active')
       ORDER BY id ASC`,
      [inspectionId]
    )
    const nonStructural = (allDistress || []).filter((r) => isBoqNonStructuralTableType(r?.table_type))
    const structural = (allDistress || []).filter((r) => !isBoqNonStructuralTableType(r?.table_type))

    let manual = []
    try {
      const [m] = await pool.query(
        `SELECT * FROM manual_distress
         WHERE bridge_inspection_id = ?
         ORDER BY id ASC`,
        [inspectionId]
      )
      manual = m || []
    } catch {
      manual = []
    }

    let bearings = []
    try {
      // PHP parity (getInspectionDistresSpan): only BEARING ratings (all ratings 1-5), not every component rating.
      const [b] = await pool.query(
        // bearing_condition = the observation lines ticked on the Observation Table (bearing_rating_details).
        `SELECT icr.*, brd.bearing_condition AS bearing_condition
         FROM inspection_component_rating icr
         LEFT JOIN bearing_rating_details brd
           ON brd.bridge_inspection_id = icr.bridge_inspection_id
          AND LOWER(brd.component_type) = 'bearing'
          AND brd.form_no = icr.form_no
         WHERE icr.bridge_inspection_id = ?
           AND LOWER(icr.component_type) = 'bearing'
           AND (icr.status IS NULL OR LOWER(icr.status) <> 'inactive')
         ORDER BY icr.id ASC`,
        [inspectionId]
      )
      bearings = (b || []).map((row) => ({
        ...row,
        table_type: 'Bearing Name',
        distress_type: row.bearing_type || row.component_name || 'Bearing',
        name_of_span: row.bearing_and_pedestal_name || '',
        distress_length: 0,
        distress_width: 0,
        distress_depth: 0,
      }))
    } catch {
      bearings = []
    }

    let pedestals = []
    try {
      const [p] = await pool.query(
        `SELECT BAPC.*
         FROM bearing_and_pedistal_condition AS BAPC
         JOIN bearing_and_pedistal AS BAP ON BAP.bearing_and_pedistal_id = BAPC.bearing_and_pedistal_id
         WHERE BAPC.bridge_inspection_id = ?
         ORDER BY BAPC.bpc_id ASC`,
        [inspectionId]
      )
      // PHP parity: pedestal rows carry their own condition, span name, L/W/D and X/Y distances.
      pedestals = (p || []).map((row) => ({
        ...row,
        id: row.bpc_id,
        table_type: 'Pedestal Name',
        distress_type: row.pedestal_condition || 'Pedestal',
        name_of_span: row.name_of_span || '',
        distress_length: Number(row.pedestal_condition_length) || 0,
        distress_width: Number(row.pedestal_condition_width) || 0,
        distress_depth: Number(row.pedestal_condition_depth) || 0,
        distance_of_distress_x: row.pedestal_condition_distance_x ?? '',
        distance_of_distress_y: row.pedestal_condition_distance_y ?? '',
      }))
    } catch {
      pedestals = []
    }

    let nseTable = []
    try {
      const [nse] = await pool.query(
        `SELECT * FROM non_structural_elements
         WHERE bridge_inspection_id = ?
         ORDER BY non_structural_element_id ASC`,
        [inspectionId]
      )
      nseTable = nse || []
    } catch {
      nseTable = []
    }

    // Saved repair methodology for superstructure girder rows (keyed by span + girder name).
    const girderRepairMethodology = {}
    try {
      const [g] = await pool.query(
        `SELECT distress_key, repair_methodology FROM inspection_repair_methodology_map
         WHERE bridge_inspection_id = ? AND category = 'structural' AND distress_key LIKE 'g:%'`,
        [inspectionId]
      )
      for (const row of g || []) girderRepairMethodology[row.distress_key] = row.repair_methodology
    } catch {
      /* table missing — girders just fall back to suggestions */
    }

    res.json({
      structural: [...structural, ...bearings, ...pedestals],
      nonStructural,
      manual,
      nseTable,
      girderRepairMethodology,
    })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/inspection/draft_report/:inspectionId', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const [rows] = await pool.query(
      `SELECT bridge_inspection_id, bridge_id,
              boq_structure_layout_images, boq_conclusion_report, boq_causes_of_distress,
              boq_remedial_measures, boq_repair_methodology
       FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
      [id]
    )
    const row = rows[0]
    if (!row) return res.status(404).json({ success: false, message: 'Not found' })
    let imgs = []
    try {
      imgs = row.boq_structure_layout_images ? JSON.parse(row.boq_structure_layout_images) : []
    } catch {
      imgs = []
    }
    res.json({
      success: true,
      data: {
        bridge_inspection_id: row.bridge_inspection_id,
        bridge_id: row.bridge_id,
        boq_structure_layout_images: imgs,
        boq_conclusion_report: row.boq_conclusion_report || '',
        boq_causes_of_distress: row.boq_causes_of_distress || '',
        boq_remedial_measures: row.boq_remedial_measures || '',
        boq_repair_methodology: row.boq_repair_methodology || '',
      },
    })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.post(
  '/inspection/draft_report/save',
  requireAuth,
  upload.array('structure_layout_image', 10),
  async (req, res) => {
    try {
      const id = Number(req.body?.bridge_inspection_id || 0)
      if (!id) return res.status(400).json({ success: false, message: 'bridge_inspection_id required' })

      const conclusion = req.body?.conclusion_report ?? ''
      const causes = req.body?.causes_of_distress ?? ''
      const remedial = req.body?.remedial_measures ?? ''
      const repair = req.body?.repair_methodology ?? ''

      let removed = []
      try {
        removed = req.body?.removed_images ? JSON.parse(req.body.removed_images) : []
      } catch {
        removed = []
      }

      const [rows] = await pool.query(
        `SELECT boq_structure_layout_images FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
        [id]
      )
      let existing = []
      try {
        existing = rows[0]?.boq_structure_layout_images ? JSON.parse(rows[0].boq_structure_layout_images) : []
      } catch {
        existing = []
      }

      const kept = (existing || []).filter((p) => !removed.includes(p))
      const uploaded = (req.files || []).map((f) => `upload/structure_layout/${f.filename}`)
      const merged = [...kept, ...uploaded]
      await mirrorUploadRelPaths(uploaded, uploadRoot)

      await pool.query(
        `UPDATE bridge_inspection
         SET boq_structure_layout_images = ?,
             boq_conclusion_report = ?,
             boq_causes_of_distress = ?,
             boq_remedial_measures = ?,
             boq_repair_methodology = ?,
             updated_by = ?,
             upadted_on = NOW()
         WHERE bridge_inspection_id = ?`,
        [JSON.stringify(merged), conclusion, causes, remedial, repair, req.user?.uid || 0, id]
      )

      // delete removed files (best effort)
      for (const rel of removed || []) {
        if (!String(rel).includes('upload/structure_layout/')) continue
        const name = String(rel).split('/').pop()
        const p = path.join(uploadRoot, 'structure_layout', name)
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p)
        } catch {
          // ignore
        }
      }

      res.json({ success: true, data: { boq_structure_layout_images: merged } })
    } catch (e) {
      res.status(500).json({ success: false, message: e.message })
    }
  }
)

router.get('/inspection/download_pdf/:inspectionId', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ message: 'Invalid inspection id' })

    const [iRows] = await pool.query(
      `SELECT i.*, b.bridge_identity_no, b.chainage, b.popular_name_of_bridge, b.project_name
       FROM bridge_inspection i
       LEFT JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE i.bridge_inspection_id = ? LIMIT 1`,
      [id]
    )
    const i = iRows[0]
    if (!i) return res.status(404).json({ message: 'Not found' })

    // load component tables we migrated
    const keys = [
      'general',
      'approaches',
      'protection_works',
      'waterway',
      'foundation',
      'substructure',
      'bearing_and_pedestal',
      'superstructure',
      'expansion_joint',
      'wearing_coat',
      'drainage_spouts_and_vest_holes',
      'handrails',
      'footpaths',
      'utilities',
    ]
    const components = {}
    for (const k of keys) {
      try {
        const cfg = INSPECTION_COMPONENTS[k]
        if (!cfg) continue
        const resolvedPk = await resolveInspectionComponentPk(cfg)
        const [rows] = await pool.query(
          `SELECT * FROM \`${cfg.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${resolvedPk}\` DESC LIMIT 1`,
          [id]
        )
        components[k] = rows[0] || null
      } catch {
        components[k] = null
      }
    }

    let dRows = []
    try {
      const [rows] = await pool.query(
        `SELECT * FROM bridge_inspection_distress WHERE bridge_inspection_id = ? ORDER BY id`,
        [id]
      )
      dRows = rows || []
    } catch {
      try {
        const [rows] = await pool.query(
          `SELECT * FROM bridge_inspection_distress WHERE bridge_inspection_id = ? ORDER BY bridge_inspection_distress_id`,
          [id]
        )
        dRows = rows || []
      } catch {
        dRows = []
      }
    }

    const nsRows = (dRows || []).filter((r) =>
      Boolean(canonicalNonStructuralTableType(r?.table_type))
    )
    const structuralRows = (dRows || []).filter(
      (r) => !canonicalNonStructuralTableType(r?.table_type)
    )

    return pipePdf(
      res,
      `inspection-${id}.pdf`,
      (doc) => {
        buildInspectionPdf(doc, {
          inspection: i,
          components,
          distressRows: structuralRows,
          nonStructuralRows: nsRows,
        })
      },
      {
        size: INSPECTION_PDF_PAGE.size,
        margin: INSPECTION_PDF_PAGE.margin,
        bufferPages: true,
        info: {
          Title: `Bridge Inspection Report #${id}`,
          Author: 'NHIT BMS',
          Creator: 'NHIT BMS',
        },
      }
    )
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// bmc/Boq::save_repair_methodology — each row is saved into the table it came from.
// Client sends `source` per row: distress | bearing | pedestal | nse | manual | girder
// (ids are only unique per table, so guessing the table from the id can hit the wrong row).
// Without `source` (older clients) the legacy id-guessing order is used.
router.post('/index.php/bmc/boq/save_repair_methodology', requireAuth, async (req, res) => {
  try {
    const bridgeInspectionId = Number(req.body?.bridge_inspection_id || req.body?.bridgeInspectionId || 0)
    const repairMethodologies = Array.isArray(req.body?.repair_methodologies)
      ? req.body.repair_methodologies
      : Array.isArray(req.body?.repairMethodologies)
        ? req.body.repairMethodologies
        : []

    if (!bridgeInspectionId) {
      return res.status(400).json({ status: 'error', message: 'Bridge Inspection ID is required' })
    }

    const normalizeRm = (rm) => {
      if (Array.isArray(rm)) return rm.join(', ')
      return String(rm ?? '').trim()
    }

    let savedCount = 0
    const errors = []
    const uid = req.user?.uid || 0

    // Detect bridge_inspection_distress id column
    const [distCols] = await pool.query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection_distress'`
    )
    const distColNames = new Set(distCols.map((r) => r.COLUMN_NAME))
    const distressIdCol = distColNames.has('bridge_inspection_distress_id')
      ? 'bridge_inspection_distress_id'
      : distColNames.has('distress_id')
        ? 'distress_id'
        : distColNames.has('id')
          ? 'id'
          : 'id'

    // Each saver returns true (saved), false (no such row) — and throws on SQL errors.
    const saveDistress = async (id, rm) => {
      const [rows] = await pool.query(
        `SELECT 1 FROM bridge_inspection_distress WHERE \`${distressIdCol}\` = ? AND bridge_inspection_id = ? LIMIT 1`,
        [id, bridgeInspectionId]
      )
      if (!rows[0]) return false
      await pool.query(
        `UPDATE bridge_inspection_distress SET repair_methodology = ?
         WHERE \`${distressIdCol}\` = ? AND bridge_inspection_id = ?`,
        [rm, id, bridgeInspectionId]
      )
      return true
    }
    const saveBearing = async (id, rm) => {
      const [rows] = await pool.query(
        `SELECT repair_methodology FROM inspection_component_rating WHERE id = ? AND bridge_inspection_id = ? LIMIT 1`,
        [id, bridgeInspectionId]
      )
      if (!rows[0]) return false
      // Never overwrite the "not applicable" marker used by the bearing rating form.
      if (String(rows[0].repair_methodology ?? '').trim().toUpperCase() === COMPONENT_NOT_APPLICABLE_MARKER) {
        return true
      }
      await pool.query(
        `UPDATE inspection_component_rating SET repair_methodology = ?, updated_by = ?, updated_on = NOW()
         WHERE id = ? AND bridge_inspection_id = ?`,
        [rm, uid, id, bridgeInspectionId]
      )
      return true
    }
    const savePedestal = async (id, rm) => {
      const [rows] = await pool.query(
        `SELECT 1 FROM bearing_and_pedistal_condition WHERE bpc_id = ? AND bridge_inspection_id = ? LIMIT 1`,
        [id, bridgeInspectionId]
      )
      if (!rows[0]) return false
      await pool.query(
        `UPDATE bearing_and_pedistal_condition SET repair_methodology = ?
         WHERE bpc_id = ? AND bridge_inspection_id = ?`,
        [rm, id, bridgeInspectionId]
      )
      return true
    }
    const saveNse = async (id, rm) => {
      const [rows] = await pool.query(
        `SELECT 1 FROM non_structural_elements WHERE non_structural_element_id = ? AND bridge_inspection_id = ? LIMIT 1`,
        [id, bridgeInspectionId]
      )
      if (!rows[0]) return false
      await pool.query(
        `UPDATE non_structural_elements SET repair_methodology = ?, updated_by = ?, updated_on = NOW()
         WHERE non_structural_element_id = ? AND bridge_inspection_id = ?`,
        [rm, uid, id, bridgeInspectionId]
      )
      return true
    }
    const saveManual = async (id, rm) => {
      const [rows] = await pool.query(
        `SELECT 1 FROM manual_distress WHERE id = ? AND bridge_inspection_id = ? LIMIT 1`,
        [id, bridgeInspectionId]
      )
      if (!rows[0]) return false
      await pool.query(
        `UPDATE manual_distress SET repair_methodology = ?, updated_on = NOW()
         WHERE id = ? AND bridge_inspection_id = ?`,
        [rm, id, bridgeInspectionId]
      )
      return true
    }
    // Girder rows are re-created whenever girders are saved (new sg_id), so their
    // methodology is keyed by span + girder name in inspection_repair_methodology_map.
    const saveGirder = async (key, rm) => {
      const k = String(key || '').trim()
      if (!k.startsWith('g:') || k.length > 64) return false
      const [rows] = await pool.query(
        `SELECT id FROM inspection_repair_methodology_map
         WHERE bridge_inspection_id = ? AND category = 'structural' AND distress_key = ? LIMIT 1`,
        [bridgeInspectionId, k]
      )
      if (rows[0]) {
        await pool.query(`UPDATE inspection_repair_methodology_map SET repair_methodology = ? WHERE id = ?`, [
          rm,
          rows[0].id,
        ])
      } else {
        await pool.query(
          `INSERT INTO inspection_repair_methodology_map (bridge_inspection_id, category, distress_key, repair_methodology)
           VALUES (?, 'structural', ?, ?)`,
          [bridgeInspectionId, k, rm]
        )
      }
      return true
    }

    for (const item of repairMethodologies) {
      const rawId = item?.id ?? item?.distress_id ?? ''
      const id = Number(String(rawId).trim())
      const source = String(item?.source || '').trim().toLowerCase()
      const tableType = String(item?.table_type || item?.tableType || '')
      const newRm = normalizeRm(item?.repair_methodology ?? item?.repairMethodology ?? '')
      const label = source === 'girder' ? String(item?.distress_key || '') : `id=${id}`

      try {
        let ok = false
        switch (source) {
          case 'girder':
            ok = await saveGirder(item?.distress_key, newRm)
            break
          case 'distress':
            ok = id ? await saveDistress(id, newRm) : false
            break
          case 'bearing':
            ok = id ? await saveBearing(id, newRm) : false
            break
          case 'pedestal':
            ok = id ? await savePedestal(id, newRm) : false
            break
          case 'nse':
            ok = id ? await saveNse(id, newRm) : false
            break
          case 'manual':
            ok = id ? await saveManual(id, newRm) : false
            break
          default: {
            // Legacy clients: guess the table from table_type, then fall back to id lookups.
            if (!id) break
            if (/bearing/i.test(tableType)) ok = await saveBearing(id, newRm)
            else if (/pedestal/i.test(tableType)) ok = await savePedestal(id, newRm)
            if (!ok) ok = await saveDistress(id, newRm)
            if (!ok) ok = await saveNse(id, newRm)
            break
          }
        }
        if (ok) savedCount += 1
        else errors.push(`No matching ${source || 'record'} found for ${label}`)
      } catch (e) {
        errors.push(`Could not save ${source || 'record'} ${label}: ${e.message}`)
      }
    }

    return res.json({
      status: 'success',
      saved_count: savedCount,
      failed_count: errors.length,
      message: errors.length ? 'Repair methodology saved with some errors' : 'Repair methodology saved',
      errors,
    })
  } catch (e) {
    return res.status(500).json({ status: 'error', message: e.message })
  }
})

router.post('/inspections/:inspectionId/approve', requireReviewer, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    // PHP parity: bmc/Inspection::confirm_by_bmc() (Approved path)
    // - status = Approved
    // - bmc_inspection_status = Approved
    // - bmc_user = session userid
    // - bmc_inspection_status_date = Y-m-d
    await pool.query(
      `UPDATE bridge_inspection
       SET status = 'Approved',
           bmc_inspection_status = 'Approved',
           bmc_user = ?,
           bmc_inspection_status_date = CURDATE(),
           upadted_on = NOW()
       WHERE bridge_inspection_id = ?`,
      [req.user?.uid || 0, id]
    )
    try {
      const [bridgeRows] = await pool.query(
        'SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1',
        [id],
      )
      const bridgeId = Number(bridgeRows[0]?.bridge_id || 0)
      if (bridgeId) await deactivateActiveSchedulesForBridge(bridgeId, req.user?.uid || 0)
    } catch (schedErr) {
      console.warn('[approve] schedule deactivate failed:', schedErr?.message || schedErr)
    }
    auditLog('workflow.inspection.approve', { target: id }, req)
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// Site Engineer confirms inspection and sends it to BMC pending-approval queue
router.post('/inspections/:inspectionId/send_for_approval', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    await pool.query(
      `UPDATE bridge_inspection
       SET status = 'Confirmed',
           bmc_inspection_status = 'No',
           bmc_user = ?,
           bmc_inspection_status_date = NULL,
           upadted_on = NOW()
       WHERE bridge_inspection_id = ?`,
      [req.user?.uid || 0, id]
    )

    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.post('/bmc/inspection/reject/:inspectionId', requireReviewer, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const comment = String(req.body?.comment || '').trim()

    // PHP parity: bmc/Inspection::confirm_by_bmc() (Rejected path)
    await pool.query(
      `UPDATE bridge_inspection
       SET status = 'Pending',
           bmc_inspection_status = 'Rejected',
           bmc_user = ?,
           bmc_inspection_status_date = CURDATE(),
           upadted_on = NOW()
       WHERE bridge_inspection_id = ?`,
      [req.user?.uid || 0, id]
    )

    // Save rejection comment (if table exists)
    try {
      await pool.query(
        `INSERT INTO bridge_inspection_rejection_comment (bridge_inspection_id, comment, comment_by, comment_on)
         VALUES (?,?,?,CURDATE())`,
        [id, comment, req.user?.uid || 0]
      )
    } catch {
      // ignore if table/columns missing
    }

    // Mark overall bridge rating as rejected (if table exists)
    try {
      await pool.query(
        `UPDATE overall_bridge_rating
         SET bmc_rejected = 'Yes', updated_by = ?, updated_on = CURDATE()
         WHERE bridge_inspection_id = ?`,
        [req.user?.uid || 0, id]
      )
    } catch {
      // ignore if table/columns missing
    }
    auditLog('workflow.inspection.reject', { target: id }, req)
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// Legacy PHP route compatibility: bmc/Inspection::confirm_by_bmc
router.post('/bmc/inspection/confirm_by_bmc', requireReviewer, async (req, res) => {
  try {
    const id = Number(req.body?.bridge_inspection_id || 0)
    const status = String(req.body?.bmc_inspection_status || '').trim()
    const comment = String(req.body?.comment || '').trim()
    if (!id || !status) return res.status(400).json({ success: false, message: 'Invalid parameters' })
    if (status === 'Approved') {
      await pool.query(
        `UPDATE bridge_inspection
         SET status = 'Approved',
             bmc_inspection_status = 'Approved',
             bmc_user = ?,
             bmc_inspection_status_date = CURDATE(),
             upadted_on = NOW()
         WHERE bridge_inspection_id = ?`,
        [req.user?.uid || 0, id]
      )
      try {
        const [bridgeRows] = await pool.query(
          'SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1',
          [id],
        )
        const bridgeId = Number(bridgeRows[0]?.bridge_id || 0)
        if (bridgeId) await deactivateActiveSchedulesForBridge(bridgeId, req.user?.uid || 0)
      } catch (schedErr) {
        console.warn('[confirm_by_bmc] schedule deactivate failed:', schedErr?.message || schedErr)
      }
      return res.json({ success: true })
    }
    // treat anything else as rejected
    await pool.query(
      `UPDATE bridge_inspection
       SET status = 'Pending',
           bmc_inspection_status = 'Rejected',
           bmc_user = ?,
           bmc_inspection_status_date = CURDATE(),
           upadted_on = NOW()
       WHERE bridge_inspection_id = ?`,
      [req.user?.uid || 0, id]
    )
    try {
      await pool.query(
        `INSERT INTO bridge_inspection_rejection_comment (bridge_inspection_id, comment, comment_by, comment_on)
         VALUES (?,?,?,CURDATE())`,
        [id, comment, req.user?.uid || 0]
      )
    } catch {
      // ignore
    }
    try {
      await pool.query(
        `UPDATE overall_bridge_rating
         SET bmc_rejected = 'Yes', updated_by = ?, updated_on = CURDATE()
         WHERE bridge_inspection_id = ?`,
        [req.user?.uid || 0, id]
      )
    } catch {
      // ignore
    }
    return res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::deleteDistress (also deletes inspection_cause_rating rows)
router.post('/inspection/deleteDistress', requireAuth, async (req, res) => {
  try {
    const id = Number(req.body?.id || 0)
    if (!id) return res.status(400).json({ status: 'error', message: 'Invalid id' })
    await pool.query('DELETE FROM inspection_cause_rating WHERE inspection_distress_id = ?', [id]).catch(() => {})
    let [r] = await pool.query('DELETE FROM bridge_inspection_distress WHERE id = ? LIMIT 1', [id])
    if (!(r.affectedRows || 0)) {
      ;[r] = await pool.query('DELETE FROM non_structural_distress WHERE id = ? LIMIT 1', [id])
    }
    const ok = (r.affectedRows || 0) > 0
    return res.json({ status: ok ? 'success' : 'error' })
  } catch (e) {
    return res.status(500).json({ status: 'error', message: e.message })
  }
})

// PHP parity: Inspection::deletePedestalList (deletes bearing_and_pedistal_condition row)
router.post('/inspection/deletePedestalList', requireAuth, async (req, res) => {
  try {
    const bpcId = Number(req.body?.bpc_id || 0)
    if (!bpcId) return res.status(400).json({ status: 'error', message: 'Invalid bpc_id' })
    const [r] = await pool.query('DELETE FROM bearing_and_pedistal_condition WHERE bpc_id = ? LIMIT 1', [bpcId])
    const ok = (r.affectedRows || 0) > 0
    return res.json({ status: ok ? 'success' : 'error' })
  } catch (e) {
    return res.status(500).json({ status: 'error', message: e.message })
  }
})

// Pedestal condition list (needed for delete UI parity)
let pedestalConditionNameColumnReady = false
async function ensurePedestalConditionNameColumn() {
  if (pedestalConditionNameColumnReady) return
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'bearing_and_pedistal_condition'
         AND COLUMN_NAME = 'pedestal_name'
       LIMIT 1`,
    )
    if (!cols?.length) {
      await pool.query(
        `ALTER TABLE bearing_and_pedistal_condition
         ADD COLUMN pedestal_name VARCHAR(255) NULL AFTER name_of_span`,
      )
    }
    pedestalConditionNameColumnReady = true
  } catch (e) {
    console.error('[db] bearing_and_pedistal_condition.pedestal_name ensure:', e.message)
  }
}

let pedestalConditionImagesColumnReady = false
async function ensurePedestalConditionImagesColumn() {
  if (pedestalConditionImagesColumnReady) return
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'bearing_and_pedistal_condition'
         AND COLUMN_NAME = 'images'
       LIMIT 1`,
    )
    if (!cols?.length) {
      await pool.query(
        `ALTER TABLE bearing_and_pedistal_condition
         ADD COLUMN images TEXT NULL AFTER pedestal_name`,
      )
    }
    pedestalConditionImagesColumnReady = true
  } catch (e) {
    console.error('[db] bearing_and_pedistal_condition.images ensure:', e.message)
  }
}

router.get('/inspection/pedestal_conditions/:inspectionId', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ message: 'Invalid inspection id' })
    await ensurePedestalConditionNameColumn()
    await ensurePedestalConditionImagesColumn()
    const [rows] = await pool.query(
      'SELECT * FROM bearing_and_pedistal_condition WHERE bridge_inspection_id = ? ORDER BY bpc_id ASC',
      [id]
    )
    res.json(rows || [])
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

// Upsert pedestal condition rows (bearing_and_pedistal_condition)
router.post('/inspection/pedestal_conditions/upsert', requireAuth, async (req, res) => {
  const conn = await pool.getConnection()
  try {
    const inspectionId = Number(req.body?.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : []
    const persistedRows = rows.filter((row) => String(row?.pedestal_condition || '').trim())
    const userId = Number(req.user?.uid || 0)

    if (!persistedRows.length) {
      return res.json({ success: true, skipped: true })
    }

    await ensurePedestalConditionNameColumn()
    await ensurePedestalConditionImagesColumn()
    await conn.beginTransaction()

    const [bRows] = await conn.query(
      `SELECT bearing_and_pedistal_id
       FROM bearing_and_pedistal
       WHERE bridge_inspection_id = ?
       ORDER BY bearing_and_pedistal_id DESC
       LIMIT 1`,
      [inspectionId]
    )
    const bearingAndPedistalId =
      Number(req.body?.bearingAndPedistalId || 0) || Number(bRows?.[0]?.bearing_and_pedistal_id || 0)

    if (!bearingAndPedistalId) {
      await conn.rollback()
      return res.status(400).json({ success: false, message: 'Save bearing & pedestal first.' })
    }

    const incomingIds = persistedRows.map((r) => Number(r?.bpc_id || 0)).filter((n) => n > 0)
    if (incomingIds.length) {
      await conn.query(
        `DELETE FROM bearing_and_pedistal_condition
         WHERE bridge_inspection_id = ? AND bpc_id NOT IN (${incomingIds.map(() => '?').join(',')})`,
        [inspectionId, ...incomingIds]
      )
    } else {
      await conn.query('DELETE FROM bearing_and_pedistal_condition WHERE bridge_inspection_id = ?', [inspectionId])
    }

    const nextId = async () => {
      const [mx] = await conn.query('SELECT COALESCE(MAX(bpc_id), 0) AS mx FROM bearing_and_pedistal_condition')
      return Number(mx?.[0]?.mx || 0) + 1
    }
    const numeric = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)

    for (const row of persistedRows) {
      const pedestalCondition = String(row?.pedestal_condition || '').trim()
      const conditionValues = [
        pedestalCondition,
        numeric(row?.pedestal_condition_length),
        numeric(row?.pedestal_condition_width),
        numeric(row?.pedestal_condition_depth),
        numeric(row?.pedestal_condition_distance_x),
        numeric(row?.pedestal_condition_distance_y),
      ]
      const nameOfSpan = String(row?.name_of_span || '').trim() || null
      const pedestalName = String(row?.pedestal_name || row?.bearing_and_pedestal_name || '').trim() || null
      const images = String(row?.images || row?.distress_images || '').trim() || null
      const bpcId = Number(row?.bpc_id || 0)
      if (bpcId > 0) {
        await conn.query(
          `UPDATE bearing_and_pedistal_condition
           SET pedestal_condition = ?, pedestal_condition_length = ?, pedestal_condition_width = ?,
               pedestal_condition_depth = ?, pedestal_condition_distance_x = ?, pedestal_condition_distance_y = ?,
               name_of_span = ?, pedestal_name = ?, images = ?
           WHERE bpc_id = ? AND bridge_inspection_id = ?`,
          [...conditionValues, nameOfSpan, pedestalName, images, bpcId, inspectionId]
        )
      } else {
        const id = await nextId()
        await conn.query(
          `INSERT INTO bearing_and_pedistal_condition
           (bpc_id, bridge_inspection_id, bearing_and_pedistal_id, pedestal_condition,
            pedestal_condition_length, pedestal_condition_width, pedestal_condition_depth,
            pedestal_condition_distance_x, pedestal_condition_distance_y, created_by, created_on, name_of_span, pedestal_name, images)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE(), ?, ?, ?)`,
          [id, inspectionId, bearingAndPedistalId, ...conditionValues, userId, nameOfSpan, pedestalName, images]
        )
      }
    }

    await conn.commit()
    return res.json({ success: true })
  } catch (e) {
    await conn.rollback().catch(() => {})
    return res.status(500).json({ success: false, message: e.message })
  } finally {
    conn.release()
  }
})

// Substructure pilers list (best-effort; returns [] if table not present)
router.get('/inspection/substructure_pilers/:inspectionId', async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ message: 'Invalid inspection id' })
    const [rows] = await pool.query(
      'SELECT * FROM substructure_pilers WHERE bridge_inspection_id = ? ORDER BY p_id ASC',
      [id]
    )
    return res.json(rows || [])
  } catch {
    return res.json([])
  }
})

// Upsert substructure piler row (create/update)
router.post('/inspection/substructure_piler/upsert', optionalAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.body?.inspectionId || req.body?.bridge_inspection_id || 0)
    const pId = Number(req.body?.p_id || 0)
    const dataObj = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body || {}
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const table = await detectFirstExistingTable(['substructure_pilers'])
    if (!table) return res.status(404).json({ success: false, message: 'Substructure piler table not found' })

    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table]
    )
    const allowed = new Set((metaRows || []).map((r) => r.COLUMN_NAME))
    const patch = {}
    for (const [k, v] of Object.entries(dataObj || {})) {
      if (k === 'p_id') continue
      if (!allowed.has(k)) continue
      patch[k] = v
    }

    patch.bridge_inspection_id = inspectionId
    if (allowed.has('status') && (patch.status == null || patch.status === '')) patch.status = 'Active'
    if (allowed.has('updated_by') && patch.updated_by == null) patch.updated_by = req.user?.uid || 0
    if (allowed.has('updated_on') && patch.updated_on == null) patch.updated_on = new Date()
    if (!pId) {
      if (allowed.has('created_by') && patch.created_by == null) patch.created_by = req.user?.uid || 0
      if (allowed.has('created_on') && patch.created_on == null) patch.created_on = new Date()
    }

    for (const c of metaRows || []) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === 'p_id') continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          patch[key] = first || 'Pending'
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(patch).filter((k) => k !== 'p_id' && patch[k] !== undefined)
    if (!cols.length) return res.status(400).json({ success: false, message: 'No fields to save' })

    if (pId) {
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      const setSql = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
      const vals = setKeys.map((k) => patch[k])
      const [r] = await pool.query(
        `UPDATE \`${table}\` SET ${setSql} WHERE p_id = ? AND bridge_inspection_id = ?`,
        [...vals, pId, inspectionId]
      )
      return res.json({ success: true, data: { p_id: pId }, updated: (r.affectedRows || 0) > 0 })
    }

    const qCols = cols.map((c) => `\`${c}\``)
    const vals = cols.map((k) => patch[k])
    const [ins] = await pool.query(
      `INSERT INTO \`${table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    return res.json({ success: true, data: { p_id: Number(ins?.insertId || 0) } })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Soft-close substructure piler row
router.post('/inspection/substructure_piler/close', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.body?.p_id || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid p_id' })
    const table = await detectFirstExistingTable(['substructure_pilers'])
    if (!table) return res.status(404).json({ success: false, message: 'Substructure piler table not found' })
    const [r] = await pool.query(`UPDATE \`${table}\` SET status = 'In-Active' WHERE p_id = ?`, [id])
    return res.json({ success: (r.affectedRows || 0) > 0 })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Superstructure spans list (best-effort)
router.get('/inspection/superstructure_spans/:inspectionId', async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ message: 'Invalid inspection id' })
    const [rows] = await pool.query(
      `SELECT * FROM superstructure
       WHERE bridge_inspection_id = ? AND (status IS NULL OR status = 'Active')
       ORDER BY superstructure_id ASC`,
      [id]
    )
    return res.json(rows || [])
  } catch {
    return res.json([])
  }
})

// Upsert superstructure span row (supports multiple spans per inspection)
router.post('/inspection/superstructure_span/upsert', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.body?.inspectionId || 0)
    const superstructureId = Number(req.body?.superstructureId || 0)
    const dataObj = { ...(req.body?.data || {}) }
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    // Legacy PHP column names (form UI uses longer keys)
    if (dataObj.check_excessive_loss_of_camber_and_excessive_deflection != null) {
      dataObj.check_excessive_loss_of_camber = dataObj.check_excessive_loss_of_camber_and_excessive_deflection
      delete dataObj.check_excessive_loss_of_camber_and_excessive_deflection
    }
    if (dataObj.check_spalling_disintegration_or_honey_combing_images != null) {
      dataObj.check_spalling_images = dataObj.check_spalling_disintegration_or_honey_combing_images
      delete dataObj.check_spalling_disintegration_or_honey_combing_images
    }
    if (dataObj.check_excessive_loss_of_camber_and_excessive_deflection_images != null) {
      dataObj.check_excessive_loss_of_camber_images = dataObj.check_excessive_loss_of_camber_and_excessive_deflection_images
      delete dataObj.check_excessive_loss_of_camber_and_excessive_deflection_images
    }
    if (!dataObj.superstructure_name && dataObj.name_of_span) {
      dataObj.superstructure_name = dataObj.name_of_span
    }

    const cfg = INSPECTION_COMPONENTS.superstructure
    await ensureSuperstructureGirderMaterialsColumn(cfg.table)
    if (Array.isArray(dataObj.girder_materials)) {
      dataObj.girder_materials = JSON.stringify(dataObj.girder_materials.map((m) => String(m ?? '').trim()))
    }
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [cfg.table]
    )
    const resolvedPk = await resolveInspectionComponentPk(cfg, metaRows)
    const allowed = new Set(metaRows.map((r) => r.COLUMN_NAME))
    const patch = Object.fromEntries(Object.entries(dataObj).filter(([k]) => allowed.has(k)))

    patch.bridge_inspection_id = inspectionId
    if (allowed.has('status') && (patch.status == null || patch.status === '')) {
      patch.status = 'Active'
    }
    if (allowed.has('created_by') && !superstructureId) patch.created_by = Number(req.user?.uid || 0)
    if (allowed.has('created_on') && !superstructureId) patch.created_on = new Date()
    if (allowed.has('updated_by')) patch.updated_by = Number(req.user?.uid || 0)
    if (allowed.has('updated_on')) patch.updated_on = new Date()

    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === resolvedPk) continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          patch[key] = first || 'Pending'
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(patch).filter((k) => k !== resolvedPk && patch[k] !== undefined)
    const qCols = cols.map((c) => `\`${c}\``)
    const vals = cols.map((k) => patch[k])

    if (superstructureId) {
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      const setClause = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
      await pool.query(
        `UPDATE \`${cfg.table}\` SET ${setClause} WHERE \`${resolvedPk}\` = ? AND bridge_inspection_id = ?`,
        [...setKeys.map((k) => patch[k]), superstructureId, inspectionId]
      )
      await markInspectionSectionYes(pool, inspectionId, cfg.flag, req.user?.uid || 0)
      return res.json({ success: true, data: { superstructure_id: superstructureId } })
    }

    const [ins] = await pool.query(
      `INSERT INTO \`${cfg.table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    const insertedId = Number(ins?.insertId || 0)

    await markInspectionSectionYes(pool, inspectionId, cfg.flag, req.user?.uid || 0)

    return res.json({ success: true, data: { superstructure_id: insertedId } })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, message: e.message })
  }
})

let superstructureGirderMaterialsColumnReady = false
async function ensureSuperstructureGirderMaterialsColumn(table) {
  if (superstructureGirderMaterialsColumnReady) return true
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = ?
         AND COLUMN_NAME = 'girder_materials'
       LIMIT 1`,
      [table],
    )
    if (!cols?.length) {
      await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN girder_materials TEXT NULL`)
    }
    superstructureGirderMaterialsColumnReady = true
    return true
  } catch (e) {
    console.error('[db] superstructure.girder_materials ensure:', e.message)
    return false
  }
}

let girderNameOfSpanColumnReady = false
async function ensureGirderNameOfSpanColumn() {
  if (girderNameOfSpanColumnReady) return true
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'superstructure_no_of_girders'
         AND COLUMN_NAME = 'name_of_span'
       LIMIT 1`,
    )
    if (!cols?.length) {
      await pool.query(
        `ALTER TABLE superstructure_no_of_girders
         ADD COLUMN name_of_span VARCHAR(255) NULL AFTER superstructure_id`,
      )
    }
    girderNameOfSpanColumnReady = true
    return true
  } catch (e) {
    console.error('[db] superstructure_no_of_girders.name_of_span ensure:', e.message)
    return false
  }
}

// Superstructure girders per span (best-effort)
router.get('/inspection/superstructure_girders/:inspectionId/:superstructureId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const superstructureId = Number(req.params.superstructureId || 0)
    if (!inspectionId || !superstructureId) return res.status(400).json({ message: 'Invalid parameters' })
    const [rows] = await pool.query(
      'SELECT * FROM superstructure_no_of_girders WHERE bridge_inspection_id = ? AND superstructure_id = ? ORDER BY sg_id ASC',
      [inspectionId, superstructureId]
    )
    return res.json(rows || [])
  } catch {
    return res.json([])
  }
})

router.post('/inspection/superstructure_girders/upsert', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.body?.inspectionId || 0)
    const superstructureId = Number(req.body?.superstructureId || 0)
    const girders = Array.isArray(req.body?.girders) ? req.body.girders : []
    if (!inspectionId || !superstructureId) {
      return res.status(400).json({ success: false, message: 'Invalid inspectionId or superstructureId' })
    }

    const hasSpanCol = await ensureGirderNameOfSpanColumn()

    await pool.query(
      'DELETE FROM superstructure_no_of_girders WHERE bridge_inspection_id = ? AND superstructure_id = ?',
      [inspectionId, superstructureId]
    )

    const uid = Number(req.user?.uid || 0)
    const today = new Date().toISOString().slice(0, 10)
    const numeric = (v) => {
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }

    for (const g of girders) {
      const girderName = String(g.girder_name || g.name || '').trim()
      const condition = String(g.condition_of_girder || g.condition || '').trim()
      const nameOfSpan = String(g.name_of_span || g.span_name || '').trim()
      if (!girderName && !condition && !nameOfSpan) continue
      if (hasSpanCol) {
        await pool.query(
          `INSERT INTO superstructure_no_of_girders
           (bridge_inspection_id, superstructure_id, name_of_span, girder_name, condition_of_girder,
            girder_length, girder_width, girder_depth, girder_distance_x, girder_distance_y, created_by, created_on)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            inspectionId,
            superstructureId,
            nameOfSpan || null,
            girderName || 'Girder',
            condition || '',
            numeric(g.girder_length),
            numeric(g.girder_width),
            numeric(g.girder_depth),
            numeric(g.girder_distance_x),
            numeric(g.girder_distance_y),
            uid,
            today,
          ]
        )
      } else {
        await pool.query(
          `INSERT INTO superstructure_no_of_girders
           (bridge_inspection_id, superstructure_id, girder_name, condition_of_girder,
            girder_length, girder_width, girder_depth, girder_distance_x, girder_distance_y, created_by, created_on)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [
            inspectionId,
            superstructureId,
            girderName || 'Girder',
            condition || '',
            numeric(g.girder_length),
            numeric(g.girder_width),
            numeric(g.girder_depth),
            numeric(g.girder_distance_x),
            numeric(g.girder_distance_y),
            uid,
            today,
          ]
        )
      }
    }

    return res.json({ success: true })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

async function trySelectFirstOk(pool, queries) {
  for (const q of queries) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const [rows] = await pool.query(q.sql, q.params || [])
      return rows || []
    } catch {
      // keep trying
    }
  }
  return []
}

async function getTableColumns(schemaName, tableName) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [schemaName, tableName]
  )
  return new Set((rows || []).map((r) => r.COLUMN_NAME))
}

async function detectFirstExistingTable(tables) {
  for (const t of tables) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await pool.query(`SELECT 1 FROM \`${t}\` LIMIT 1`)
      return t
    } catch {
      // continue
    }
  }
  return null
}

async function detectExpansionPilerTableAndRow(expansionPilersId) {
  const candidates = ['expansion_joints_pilers', 'expansion_joint_pilers', 'expansion_pilers']
  for (const table of candidates) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const [rows] = await pool.query(
        `SELECT * FROM \`${table}\` WHERE expansion_pilers_id = ? LIMIT 1`,
        [expansionPilersId]
      )
      if (rows?.[0]) return { table, row: rows[0] }
    } catch {
      // ignore
    }
  }
  // fallback: if a table exists but row not found, still return the first existing table
  const t = await detectFirstExistingTable(candidates)
  return { table: t, row: null }
}

async function detectWearingCoatTableAndRow(wearingCoatId) {
  const candidates = ['wearing_coat']
  for (const table of candidates) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const [rows] = await pool.query(
        `SELECT * FROM \`${table}\` WHERE wearing_coat_id = ? LIMIT 1`,
        [wearingCoatId]
      )
      if (rows?.[0]) return { table, row: rows[0] }
    } catch {
      // ignore
    }
  }
  const t = await detectFirstExistingTable(candidates)
  return { table: t, row: null }
}

// Expansion joint inspection rows (PHP parity: Inspection_model::getExpansionList)
router.get('/inspection/expansion_joints/:inspectionId', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const [rows] = await pool.query(
      `SELECT * FROM expansion_joint
       WHERE bridge_inspection_id = ?
         AND (status IS NULL OR status <> 'Deleted')
       ORDER BY expansion_joint_id ASC`,
      [id]
    )
    return res.json(rows || [])
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/expansion_joint/:inspectionId/:expansionJointId', optionalAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const expansionJointId = Number(req.params.expansionJointId || 0)
    if (!inspectionId || !expansionJointId) {
      return res.status(400).json({ success: false, message: 'Invalid inspection or expansion joint id' })
    }
    const [rows] = await pool.query(
      `SELECT * FROM expansion_joint
       WHERE bridge_inspection_id = ? AND expansion_joint_id = ?
       LIMIT 1`,
      [inspectionId, expansionJointId]
    )
    return res.json({ success: true, data: rows[0] || null })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

router.post('/inspection/expansion_joint/upsert', optionalAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.body?.inspectionId || req.body?.bridge_inspection_id || 0)
    const expansionJointId = Number(req.body?.expansion_joint_id || 0)
    const dataObj = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body || {}
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    await ensureExpansionJointBridgeLinkColumn(pool)

    const table = 'expansion_joint'
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table]
    )
    const allowed = new Set((metaRows || []).map((r) => r.COLUMN_NAME))
    const patch = {}
    for (const [k, v] of Object.entries(dataObj || {})) {
      if (k === 'expansion_joint_id') continue
      if (k === 'expansion_joint_name' && allowed.has('expansion_name')) {
        patch.expansion_name = v
        continue
      }
      if (!allowed.has(k)) continue
      patch[k] = v
    }

    patch.bridge_inspection_id = inspectionId
    if (allowed.has('status') && (patch.status == null || patch.status === '')) patch.status = 'Pending'
    if (allowed.has('updated_by') && patch.updated_by == null) patch.updated_by = req.user?.uid || 0
    if (allowed.has('updated_on') && patch.updated_on == null) patch.updated_on = new Date()
    if (!expansionJointId) {
      if (allowed.has('created_by') && patch.created_by == null) patch.created_by = req.user?.uid || 0
      if (allowed.has('created_on') && patch.created_on == null) patch.created_on = new Date()
    }

    for (const c of metaRows || []) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === 'expansion_joint_id') continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          patch[key] = first || 'Pending'
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(patch).filter((k) => k !== 'expansion_joint_id' && patch[k] !== undefined)
    if (!cols.length) return res.status(400).json({ success: false, message: 'No fields to save' })

    if (expansionJointId) {
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      const setSql = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
      const vals = setKeys.map((k) => patch[k])
      const [r] = await pool.query(
        `UPDATE \`${table}\` SET ${setSql} WHERE expansion_joint_id = ? AND bridge_inspection_id = ?`,
        [...vals, expansionJointId, inspectionId]
      )
      await markInspectionSectionYes(pool, inspectionId, 'expansion_joint', req.user?.uid || 0)
      return res.json({
        success: true,
        data: { expansion_joint_id: expansionJointId },
        updated: (r.affectedRows || 0) > 0,
      })
    }

    const qCols = cols.map((c) => `\`${c}\``)
    const vals = cols.map((k) => patch[k])
    const [ins] = await pool.query(
      `INSERT INTO \`${table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    const newId = Number(ins?.insertId || 0)
    await markInspectionSectionYes(pool, inspectionId, 'expansion_joint', req.user?.uid || 0)
    return res.json({ success: true, data: { expansion_joint_id: newId } })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Expansion joint pilers list (PHP parity: Inspection::add_expansion_joints_pilers)
router.get('/inspection/expansion_pilers/:inspectionId', async (req, res) => {
  const id = Number(req.params.inspectionId || 0)
  if (!id) return res.status(400).json({ message: 'Invalid inspection id' })
  const rows = await trySelectFirstOk(pool, [
    { sql: 'SELECT * FROM expansion_joints_pilers WHERE bridge_inspection_id = ? ORDER BY expansion_pilers_id ASC', params: [id] },
    { sql: 'SELECT * FROM expansion_joint_pilers WHERE bridge_inspection_id = ? ORDER BY expansion_pilers_id ASC', params: [id] },
    { sql: 'SELECT * FROM expansion_pilers WHERE bridge_inspection_id = ? ORDER BY expansion_pilers_id ASC', params: [id] },
  ])
  return res.json(rows)
})

// Expansion distress list for a given piler (PHP parity: Inspection::add_expansion_joints_distress)
router.get('/inspection/expansion_distress/:inspectionId/:expansionPilersId', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const expansionPilersId = Number(req.params.expansionPilersId || 0)
    if (!inspectionId || !expansionPilersId) return res.status(400).json({ message: 'Invalid parameters' })
    const [rows] = await pool.query(
      `SELECT * FROM bridge_inspection_distress
       WHERE bridge_inspection_id = ? AND (expansion = ? OR piers = ?)
       ORDER BY id ASC`,
      [inspectionId, expansionPilersId, expansionPilersId]
    )
    return res.json(rows || [])
  } catch (e) {
    return res.status(500).json({ message: e.message })
  }
})

// Wearing coat rows list for inspection
router.get('/inspection/wearing_coat_rows/:inspectionId', async (req, res) => {
  try {
    await ensureWearingCoatInspectionColumns(pool)
    const id = Number(req.params.inspectionId || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const rows = await trySelectFirstOk(pool, [
      { sql: 'SELECT * FROM wearing_coat WHERE bridge_inspection_id = ? ORDER BY wearing_coat_id ASC', params: [id] },
    ])
    return res.json(rows || [])
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Wearing coat upsert (create/update)
router.post('/inspection/wearing_coat/upsert', optionalAuth, async (req, res) => {
  try {
    await ensureWearingCoatInspectionColumns(pool)
    const inspectionId = Number(req.body?.inspectionId || req.body?.bridge_inspection_id || 0)
    const wearingCoatId = Number(req.body?.wearing_coat_id || 0)
    const dataObj = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body || {}
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const { table: detectedTable } = wearingCoatId
      ? await detectWearingCoatTableAndRow(wearingCoatId)
      : { table: await detectFirstExistingTable(['wearing_coat']) }
    const table = detectedTable || 'wearing_coat'

    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table]
    )
    const allowed = new Set((metaRows || []).map((r) => r.COLUMN_NAME))
    const patch = {}
    for (const [k, v] of Object.entries(dataObj || {})) {
      if (k === 'wearing_coat_id') continue
      if (k === 'details_of_water_proofing_system_if_any' && allowed.has('details_of_water_proofing_system')) {
        patch.details_of_water_proofing_system = v
        continue
      }
      if (!allowed.has(k)) continue
      patch[k] = v
    }

    patch.bridge_inspection_id = inspectionId
    if (allowed.has('status') && (patch.status == null || patch.status === '')) patch.status = 'Active'
    if (allowed.has('updated_by') && patch.updated_by == null) patch.updated_by = req.user?.uid || 0
    if (allowed.has('updated_on') && patch.updated_on == null) patch.updated_on = new Date()
    if (!wearingCoatId) {
      if (allowed.has('created_by') && patch.created_by == null) patch.created_by = req.user?.uid || 0
      if (allowed.has('created_on') && patch.created_on == null) patch.created_on = new Date()
    }

    for (const c of metaRows || []) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === 'wearing_coat_id') continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          patch[key] = first || 'Pending'
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(patch).filter((k) => k !== 'wearing_coat_id' && patch[k] !== undefined)
    if (!cols.length) return res.status(400).json({ success: false, message: 'No fields to save' })

    if (wearingCoatId) {
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      const setSql = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
      const vals = setKeys.map((k) => patch[k])
      const [r] = await pool.query(
        `UPDATE \`${table}\` SET ${setSql} WHERE wearing_coat_id = ? AND bridge_inspection_id = ?`,
        [...vals, wearingCoatId, inspectionId]
      )
      return res.json({ success: true, data: { wearing_coat_id: wearingCoatId }, updated: (r.affectedRows || 0) > 0 })
    }

    const qCols = cols.map((c) => `\`${c}\``)
    const vals = cols.map((k) => patch[k])
    const [ins] = await pool.query(
      `INSERT INTO \`${table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    return res.json({ success: true, data: { wearing_coat_id: Number(ins?.insertId || 0) } })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Wearing coat soft-close
router.post('/inspection/close_wearing_coat', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.body?.wearing_coat_id || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid wearing_coat_id' })
    const { table } = await detectWearingCoatTableAndRow(id)
    if (!table) return res.status(404).json({ success: false, message: 'Wearing coat table not found' })
    const [r] = await pool.query(`UPDATE \`${table}\` SET status = 'In-Active' WHERE wearing_coat_id = ?`, [id])
    return res.json({ success: (r.affectedRows || 0) > 0 })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::get_expansion_piler_details (expects POST expansion_pilers_id)
router.post('/inspection/get_expansion_piler_details', async (req, res) => {
  try {
    const expansionPilersId = Number(req.body?.expansion_pilers_id || 0)
    if (!expansionPilersId) return res.status(400).json({ success: false, message: 'Invalid expansion_pilers_id' })
    const { row } = await detectExpansionPilerTableAndRow(expansionPilersId)
    return res.json({ success: true, data: row || null })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// Upsert expansion piler row (create from template or update existing row)
router.post('/inspection/expansion_piler/upsert', optionalAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.body?.inspectionId || req.body?.bridge_inspection_id || 0)
    const expansionPilersId = Number(req.body?.expansion_pilers_id || 0)
    const dataObj = req.body?.data && typeof req.body.data === 'object' ? req.body.data : req.body || {}
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const table = await detectFirstExistingTable(['expansion_joints_pilers', 'expansion_joint_pilers', 'expansion_pilers'])
    if (!table) return res.status(404).json({ success: false, message: 'Expansion piler table not found' })

    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table]
    )
    const allowed = new Set((metaRows || []).map((r) => r.COLUMN_NAME))

    const patch = {}
    for (const [k, v] of Object.entries(dataObj || {})) {
      if (k === 'expansion_pilers_id') continue
      if (!allowed.has(k)) continue
      patch[k] = v
    }

    patch.bridge_inspection_id = inspectionId
    if (allowed.has('status') && (patch.status == null || patch.status === '')) patch.status = 'Active'
    if (allowed.has('updated_by') && patch.updated_by == null) patch.updated_by = req.user?.uid || 0
    if (allowed.has('updated_on') && patch.updated_on == null) patch.updated_on = new Date()
    if (!expansionPilersId) {
      if (allowed.has('created_by') && patch.created_by == null) patch.created_by = req.user?.uid || 0
      if (allowed.has('created_on') && patch.created_on == null) patch.created_on = new Date()
    }

    for (const c of metaRows || []) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === 'expansion_pilers_id') continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          patch[key] = first || 'Pending'
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(patch).filter((k) => k !== 'expansion_pilers_id' && patch[k] !== undefined)
    if (!cols.length) return res.status(400).json({ success: false, message: 'No fields to save' })

    if (expansionPilersId) {
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      const setSql = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
      const vals = setKeys.map((k) => patch[k])
      const [r] = await pool.query(
        `UPDATE \`${table}\` SET ${setSql} WHERE expansion_pilers_id = ? AND bridge_inspection_id = ?`,
        [...vals, expansionPilersId, inspectionId]
      )
      return res.json({ success: true, data: { expansion_pilers_id: expansionPilersId }, updated: (r.affectedRows || 0) > 0 })
    }

    const qCols = cols.map((c) => `\`${c}\``)
    const vals = cols.map((k) => patch[k])
    const [ins] = await pool.query(
      `INSERT INTO \`${table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    return res.json({ success: true, data: { expansion_pilers_id: Number(ins?.insertId || 0) } })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::update_expansion_piler (expects POST expansion_pilers_id + fields)
router.post('/inspection/update_expansion_piler', optionalAuth, async (req, res) => {
  try {
    const expansionPilersId = Number(req.body?.expansion_pilers_id || 0)
    if (!expansionPilersId) return res.status(400).json({ success: false, message: 'Invalid expansion_pilers_id' })

    const { table } = await detectExpansionPilerTableAndRow(expansionPilersId)
    if (!table) return res.status(404).json({ success: false, message: 'Expansion piler table not found' })

    const dbName = process.env.DB_NAME || process.env.MYSQL_DATABASE || process.env.DATABASE || ''
    if (!dbName) return res.status(500).json({ success: false, message: 'DB_NAME not configured in backend env' })

    const allowedCols = await getTableColumns(dbName, table)
    const body = req.body || {}
    const patch = {}
    for (const [k, v] of Object.entries(body)) {
      if (k === 'expansion_pilers_id') continue
      if (!allowedCols.has(k)) continue
      patch[k] = v
    }
    if (allowedCols.has('updated_by') && patch.updated_by == null) patch.updated_by = req.user?.uid || 0
    if (allowedCols.has('updated_on') && patch.updated_on == null) patch.updated_on = new Date()

    const cols = Object.keys(patch)
    if (!cols.length) return res.json({ success: true, updated: false, message: 'No fields to update' })

    const setSql = cols.map((c) => `\`${c}\` = ?`).join(', ')
    const vals = cols.map((c) => patch[c])
    const [r] = await pool.query(
      `UPDATE \`${table}\` SET ${setSql} WHERE expansion_pilers_id = ?`,
      [...vals, expansionPilersId]
    )
    return res.json({ success: true, updated: (r.affectedRows || 0) > 0 })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::inspection_close (soft-delete by setting status=Closed)
router.post('/inspection/inspection_close', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.body?.bridge_inspection_id || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid bridge_inspection_id' })
    await pool.query(`UPDATE bridge_inspection SET status = 'Closed', upadted_on = NOW() WHERE bridge_inspection_id = ?`, [
      id,
    ])
    return res.json({ success: true })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::close_distress (marks superstructure span inactive)
router.post('/inspection/close_distress', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.body?.id || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid id' })
    // Best effort: try common table name & pk from legacy schema
    const [r] = await pool
      .query(`UPDATE superstructure SET status = 'In-Active' WHERE superstructure_id = ?`, [id])
      .catch(() => [null])
    if (r && (r.affectedRows || 0) > 0) return res.json({ success: true })
    // Fallback: some schemas use spans table
    const [r2] = await pool
      .query(`UPDATE superstructure_spans SET status = 'In-Active' WHERE superstructure_id = ?`, [id])
      .catch(() => [null])
    return res.json({ success: !!(r2 && (r2.affectedRows || 0) > 0) })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::expansion_joint_close_pilers (mark piler inactive)
router.post('/inspection/expansion_joint_close_pilers', optionalAuth, async (req, res) => {
  try {
    const id = Number(req.body?.expansion_pilers_id || 0)
    if (!id) return res.status(400).json({ success: false, message: 'Invalid expansion_pilers_id' })
    const { table } = await detectExpansionPilerTableAndRow(id)
    if (!table) return res.status(404).json({ success: false, message: 'Expansion piler table not found' })
    const [r] = await pool.query(`UPDATE \`${table}\` SET status = 'In-Active' WHERE expansion_pilers_id = ?`, [id])
    return res.json({ success: (r.affectedRows || 0) > 0 })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

// PHP parity: Inspection::download_all_images (zip download of images list)
router.get('/inspection/download_all_images', async (req, res) => {
  try {
    const imagesString = String(req.query.images || '').trim()
    const fieldName = String(req.query.field || 'images').trim() || 'images'
    const uploadPath = String(req.query.path || '').trim()
    if (!imagesString || !uploadPath) return res.status(400).json({ message: 'Missing parameters' })

    // uploadPath from PHP is like "upload/substructure/".
    // We serve from backend `uploadRoot` (backend/upload).
    const safeRel = uploadPath.replace(/^[/\\]+/, '').replace(/\\/g, '/')
    const baseDir = path.join(uploadRoot, safeRel.replace(/^upload\//i, ''))
    const names = imagesString
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)

    // Minimal zip writer (store-only) is complex; use tar.gz instead with correct content-disposition.
    // This still matches "download all images" user goal and works in browsers.
    res.setHeader('Content-Type', 'application/gzip')
    res.setHeader('Content-Disposition', `attachment; filename="${fieldName}_images_${Date.now()}.tar.gz"`)

    const gzip = createGzip()
    gzip.pipe(res)

    // Very small tar builder (ustar) for regular files
    const pad = (n, len) => String(n).padStart(len, '0')
    const writeTarHeader = (name, size) => {
      const buf = Buffer.alloc(512, 0)
      buf.write(name.slice(0, 100), 0, 100, 'utf8')
      buf.write('0000777\0', 100, 8, 'ascii') // mode
      buf.write('0000000\0', 108, 8, 'ascii') // uid
      buf.write('0000000\0', 116, 8, 'ascii') // gid
      buf.write(`${pad(size.toString(8), 11)}\0`, 124, 12, 'ascii')
      buf.write(`${pad(Math.floor(Date.now() / 1000).toString(8), 11)}\0`, 136, 12, 'ascii')
      buf.write('        ', 148, 8, 'ascii') // checksum placeholder
      buf.write('0', 156, 1, 'ascii') // typeflag
      buf.write('ustar\0', 257, 6, 'ascii')
      buf.write('00', 263, 2, 'ascii')
      // checksum
      let sum = 0
      for (let i = 0; i < 512; i++) sum += buf[i]
      buf.write(`${pad(sum.toString(8), 6)}\0 `, 148, 8, 'ascii')
      return buf
    }

    for (const name of names) {
      const filePath = path.join(baseDir, name)
      if (!fs.existsSync(filePath)) continue
      const stat = fs.statSync(filePath)
      if (!stat.isFile()) continue
      const content = fs.readFileSync(filePath)
      gzip.write(writeTarHeader(name, content.length))
      gzip.write(content)
      const padLen = (512 - (content.length % 512)) % 512
      if (padLen) gzip.write(Buffer.alloc(padLen, 0))
    }
    // End of archive: two 512 blocks of zeros
    gzip.end(Buffer.alloc(1024, 0))
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/dashboard/scheduled_count', optionalAuth, async (req, res) => {
  try {
    const count = await countScheduleNotificationList(req)
    res.json({ count })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.get('/dashboard/ongoing_count', async (_req, res) => {
  const [r] = await pool.query(
    `SELECT COUNT(*) AS c
     FROM bridge_inspection
     WHERE LOWER(TRIM(status)) IN ('pending', 'confirmed')
       AND LOWER(TRIM(COALESCE(bmc_inspection_status, 'no'))) NOT IN ('approved')`,
  )
  res.json({ count: r[0].c })
})
router.get('/dashboard/approved_count', async (_req, res) => {
  const [r] = await pool.query(`SELECT COUNT(*) AS c FROM bridge_inspection WHERE status = 'Approved'`)
  res.json({ count: r[0].c })
})
router.get('/dashboard/rejected_count', async (_req, res) => {
  const [r] = await pool.query(`SELECT COUNT(*) AS c FROM bridge_inspection WHERE bmc_inspection_status = 'Rejected'`)
  res.json({ count: r[0].c })
})
router.get('/dashboard/pending_bridges', async (_req, res) => {
  const [r] = await pool.query(
    `SELECT COUNT(*) AS c FROM bridge b WHERE (b.bmc_status IS NULL OR b.bmc_status NOT IN ('Approved','Rejected')) AND b.status IN ('Completed','Pending')`
  )
  res.json({ count: r[0].c })
})
router.get('/dashboard/approved_bridges', async (_req, res) => {
  const [r] = await pool.query(`SELECT COUNT(*) AS c FROM bridge WHERE bmc_status = 'Approved'`)
  res.json({ count: r[0].c })
})
router.get('/dashboard/rejected_bridges', async (_req, res) => {
  const [r] = await pool.query(`SELECT COUNT(*) AS c FROM bridge WHERE bmc_status = 'Rejected'`)
  res.json({ count: r[0].c })
})

const DASHBOARD_COUNTS_TTL_MS = 10_000
let dashboardCountsCache = {
  ts: 0,
  data: null,
}

function clearDashboardCountsCache() {
  dashboardCountsCache = { ts: 0, data: null }
}

async function fetchDashboardCounts(req = {}) {
  const now = Date.now()
  const scopedProject = await resolveSiteEngineerProjectName(req)
  const useCache = !scopedProject
  if (useCache && dashboardCountsCache.data && now - dashboardCountsCache.ts < DASHBOARD_COUNTS_TTL_MS) {
    return dashboardCountsCache.data
  }

  const scheduledCountPromise = countScheduleNotificationList(req)

  const [
    scheduledCount,
    ongoingRows,
    approvedRows,
    rejectedRows,
    pendingApprovalRows,
    approvedForBmcRows,
    pendingBridgeRows,
    approvedBridgeRows,
    rejectedBridgeRows,
    totalBridgeRows,
  ] = await Promise.all([
    scheduledCountPromise,
    pool.query(
      `SELECT COUNT(*) AS c
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE LOWER(TRIM(i.status)) IN ('pending', 'confirmed')
         AND LOWER(TRIM(i.status)) <> 'closed'`,
    ),
    pool.query(
      `SELECT COUNT(*) AS c
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE LOWER(TRIM(i.status)) = 'approved'
         AND LOWER(TRIM(i.bmc_inspection_status)) = 'approved'`,
    ),
    pool.query(
      `SELECT COUNT(*) AS c
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE LOWER(TRIM(i.status)) = 'pending'
         AND LOWER(TRIM(i.bmc_inspection_status)) = 'rejected'`,
    ),
    pool.query(
      `SELECT COUNT(*) AS c
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE LOWER(TRIM(i.status)) = 'confirmed'
         AND LOWER(TRIM(COALESCE(i.bmc_inspection_status, 'no'))) IN ('no', 'rejected')`,
    ),
    pool.query(
      `SELECT COUNT(*) AS c
       FROM bridge_inspection i
       INNER JOIN bridge b ON b.bridge_id = i.bridge_id
       WHERE LOWER(TRIM(i.status)) = 'approved'
         AND LOWER(TRIM(i.bmc_inspection_status)) = 'approved'`,
    ),
    pool.query(
      `SELECT COUNT(*) AS c FROM bridge b
       WHERE b.status = 'Completed'
         AND LOWER(TRIM(COALESCE(b.bmc_status, ''))) <> 'approved'`,
    ),
    pool.query(`SELECT COUNT(*) AS c FROM bridge WHERE bmc_status = 'Approved'`),
    pool.query(`SELECT COUNT(*) AS c FROM bridge WHERE bmc_status = 'Rejected'`),
    pool.query(`SELECT COUNT(*) AS c FROM bridge`),
  ])

  const data = {
    scheduled: Number(scheduledCount || 0),
    ongoing: Number(ongoingRows?.[0]?.[0]?.c || 0),
    approved: Number(approvedRows?.[0]?.[0]?.c || 0),
    rejected: Number(rejectedRows?.[0]?.[0]?.c || 0),
    pendingInspections: Number(pendingApprovalRows?.[0]?.[0]?.c || 0),
    approvedInspections: Number(approvedForBmcRows?.[0]?.[0]?.c || 0),
    rejectedInspections: Number(rejectedRows?.[0]?.[0]?.c || 0),
    pendingBridges: Number(pendingBridgeRows?.[0]?.[0]?.c || 0),
    approvedBridges: Number(approvedBridgeRows?.[0]?.[0]?.c || 0),
    rejectedBridges: Number(rejectedBridgeRows?.[0]?.[0]?.c || 0),
    totalBridges: Number(totalBridgeRows?.[0]?.[0]?.c || 0),
  }

  dashboardCountsCache = useCache ? { ts: now, data } : dashboardCountsCache
  return data
}

router.get('/dashboard/counts', optionalAuth, async (req, res) => {
  try {
    const data = await fetchDashboardCounts(req)
    res.json(data)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/dashboard/statistics', async (_req, res) => {
  res.json({ bridges: 0, inspections: 0, message: 'Summary placeholder' })
})

router.get('/dashboard/projects', optionalAuth, async (_req, res) => {
  try {
    const meta = await fetchDashboardProjectsMeta(pool)
    res.json({ success: true, data: meta })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/dashboard/project_cards', optionalAuth, async (_req, res) => {
  try {
    const data = await fetchDashboardProjectCards(pool, { listPotreeModels })
    res.json({ success: true, data })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/dashboard/chainage_wise', optionalAuth, async (req, res) => {
  try {
    const rows = await fetchDashboardProjectRows(pool, req.query || {})
    res.json({ success: true, data: rows, summary: summarizeDashboardProjectRows(rows) })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/dashboard/location_data', optionalAuth, async (req, res) => {
  try {
    const rows = await fetchDashboardProjectRows(pool, req.query || {})
    res.json({ success: true, data: rows, summary: summarizeDashboardProjectRows(rows) })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/:inspectionId/ratings', async (req, res) => {
  try {
    await ensureBearingRatingDetailsNameOfSpanColumn()
    const [rows] = await pool.query(
      `SELECT icr.*,
              brd.bearing_condition AS bearing_condition,
              brd.bearing_name AS bearing_detail_name,
              brd.name_of_span AS name_of_span
       FROM inspection_component_rating icr
       LEFT JOIN bearing_rating_details brd
         ON brd.bridge_inspection_id = icr.bridge_inspection_id
        AND LOWER(brd.component_type) = LOWER(icr.component_type)
        AND brd.form_no = icr.form_no
       WHERE icr.bridge_inspection_id = ?
       ORDER BY icr.id ASC`,
      [req.params.inspectionId]
    )
    res.json(rows)
  } catch (e) {
    res.json([])
  }
})

router.get('/inspection/:inspectionId/rating/:componentType', async (req, res) => {
  try {
    const { inspectionId, componentType } = req.params
    const componentId = Number(req.query.component_id || 0)
    const normalizedType = String(componentType || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_')
    const params = [inspectionId, componentType]
    let sql =
      'SELECT * FROM inspection_component_rating WHERE bridge_inspection_id = ? AND component_type = ? AND status = "Active"'
    if (componentId > 0) {
      if (normalizedType === 'foundation') {
        sql += ' AND foundation_id = ?'
        params.push(componentId)
      } else if (normalizedType === 'superstructure') {
        sql += ' AND superstructure_id = ?'
        params.push(componentId)
      } else if (normalizedType === 'expansion' || normalizedType === 'expansion_joint') {
        sql += ' AND expansion_joint_id = ?'
        params.push(componentId)
      } else if (normalizedType === 'wearing_coat') {
        // Wearing-coat row id is stored in form_no (no dedicated wearing_coat_id column).
        // Prefer exact form_no match; fall back to legacy form_no=0 rows.
        sql += ' AND (form_no = ? OR form_no = 0)'
        params.push(componentId)
        sql += ' ORDER BY CASE WHEN form_no = ? THEN 0 ELSE 1 END, id DESC LIMIT 1'
        params.push(componentId)
        const [rows] = await pool.query(sql, params)
        return res.json(rows[0] || null)
      }
      // approaches / subways / others: component_id is not used for lookup
    }
    sql += ' ORDER BY id DESC LIMIT 1'
    const [rows] = await pool.query(sql, params)
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/inspection/:inspectionId/bearing_pedestal_totals', async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) {
      return res.status(400).json({ success: false, message: 'inspectionId is required' })
    }
    const [rows] = await pool.query(
      `SELECT (bearing_total + pier_bearing_total) AS total_bearing,
              (pedestal_total + pier_pedestal_total) AS total_pedestal
       FROM bearing_and_pedistal
       WHERE bridge_inspection_id = ?
       ORDER BY bearing_and_pedistal_id DESC
       LIMIT 1`,
      [inspectionId]
    )
    const row = rows[0] || {}
    return res.json({
      success: true,
      total_bearing: Number(row.total_bearing || 0),
      total_pedestal: Number(row.total_pedestal || 0),
    })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, message: e.message })
  }
})

const upsertBearingPedestalComponentRating = async ({
  bridgeInspectionId,
  componentType,
  formNo,
  ratingId,
  bearingAndPedestalName,
  bearingType = '',
  userId = 0,
}) => {
  const [existing] = await pool.query(
    `SELECT id FROM inspection_component_rating
     WHERE bridge_inspection_id = ? AND component_type = ? AND form_no = ?
     ORDER BY id DESC LIMIT 1`,
    [bridgeInspectionId, componentType, formNo]
  )

  if (existing[0]) {
    await pool.query(
      `UPDATE inspection_component_rating
       SET rating_id = ?, bearing_and_pedestal_name = ?, bearing_type = ?, status = 'Active',
           updated_by = ?, updated_on = NOW()
       WHERE id = ?`,
      [ratingId, bearingAndPedestalName, bearingType, Number(userId || 0), existing[0].id]
    )
    return { id: existing[0].id, updated: true }
  }

  const actorId = Number(userId || 0)
  const [r] = await pool.query(
    `INSERT INTO inspection_component_rating
     (bridge_inspection_id, rating_id, component_type, bearing_and_pedestal_name, bearing_type, component_name,
      foundation_id, superstructure_id, expansion_joint_id, form_no, status, created_by, created_on, updated_by, updated_on, repair_methodology)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,NOW(),?)`,
    [
      bridgeInspectionId,
      ratingId,
      componentType,
      bearingAndPedestalName,
      bearingType,
      '',
      0,
      0,
      0,
      formNo,
      'Active',
      actorId,
      actorId,
      '',
    ]
  )
  return { id: r.insertId, created: true }
}

let bearingRatingDetailsSpanColumnReady = false
async function ensureBearingRatingDetailsNameOfSpanColumn() {
  if (bearingRatingDetailsSpanColumnReady) return
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'bearing_rating_details'
         AND COLUMN_NAME = 'name_of_span'
       LIMIT 1`,
    )
    if (!cols?.length) {
      await pool.query(
        `ALTER TABLE bearing_rating_details
         ADD COLUMN name_of_span VARCHAR(255) NULL AFTER form_no`,
      )
    }
    bearingRatingDetailsSpanColumnReady = true
  } catch (e) {
    console.error('[db] bearing_rating_details.name_of_span ensure:', e.message)
  }
}

let bearingRatingDetailsImagesColumnReady = false
async function ensureBearingRatingDetailsImagesColumn() {
  if (bearingRatingDetailsImagesColumnReady) return
  try {
    const [cols] = await pool.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'bearing_rating_details'
         AND COLUMN_NAME = 'images'
       LIMIT 1`,
    )
    if (!cols?.length) {
      await pool.query(
        `ALTER TABLE bearing_rating_details
         ADD COLUMN images TEXT NULL AFTER bearing_condition`,
      )
    }
    bearingRatingDetailsImagesColumnReady = true
  } catch (e) {
    console.error('[db] bearing_rating_details.images ensure:', e.message)
  }
}

const upsertBearingRatingDetails = async ({
  bridgeInspectionId,
  componentType,
  formNo,
  bearingName,
  bearingType,
  bearingCondition,
  nameOfSpan = '',
  images = '',
  userId = 0,
}) => {
  await ensureBearingRatingDetailsNameOfSpanColumn()
  await ensureBearingRatingDetailsImagesColumn()
  const span = String(nameOfSpan || '').trim() || null
  const imagesValue = String(images || '').trim() || null
  const [existing] = await pool.query(
    `SELECT id FROM bearing_rating_details
     WHERE bridge_inspection_id = ? AND component_type = ? AND form_no = ?
     ORDER BY id DESC LIMIT 1`,
    [bridgeInspectionId, componentType, formNo]
  )

  if (existing[0]) {
    await pool.query(
      `UPDATE bearing_rating_details
       SET bearing_name = ?, bearing_type = ?, bearing_condition = ?, name_of_span = ?, images = ?,
           updated_by = ?, updated_on = NOW()
       WHERE id = ?`,
      [bearingName, bearingType, bearingCondition, span, imagesValue, userId, existing[0].id]
    )
    return existing[0].id
  }

  const [r] = await pool.query(
    `INSERT INTO bearing_rating_details
     (bridge_inspection_id, component_type, form_no, name_of_span, bearing_name, bearing_type, bearing_condition, images, created_by, created_on, updated_by, updated_on)
     VALUES (?,?,?,?,?,?,?,?,?,NOW(),?,NOW())`,
    [
      bridgeInspectionId,
      componentType,
      formNo,
      span,
      bearingName,
      bearingType,
      bearingCondition,
      imagesValue,
      Number(userId || 0),
      Number(userId || 0),
    ]
  )
  return r.insertId
}

router.post('/inspection/save_pedestal_rating', optionalAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const bridgeInspectionId = Number(body.bridge_inspection_id || body.inspection_id || 0)
    const componentType = String(body.component_type || 'Pedestal').trim()
    const formNo = Number(body.form_no || 0)
    const ratingId = Number(body.rating ?? body.rating_id ?? 0)
    const bearingAndPedestalName = String(body.bearing_and_pedestal_name || '').trim()
    if (!bridgeInspectionId || !formNo || !ratingId || !bearingAndPedestalName) {
      return res.status(400).json({
        success: false,
        status: 'error',
        message: 'bridge_inspection_id, form_no, rating, and bearing_and_pedestal_name are required',
      })
    }

    const result = await upsertBearingPedestalComponentRating({
      bridgeInspectionId,
      componentType,
      formNo,
      ratingId,
      bearingAndPedestalName,
      userId: req.user?.uid || 0,
    })

    return res.json({
      success: true,
      status: 'success',
      message: result.updated ? 'Pedestal Rating updated successfully' : 'Pedestal Rating added successfully',
      id: result.id,
      updated: Boolean(result.updated),
      created: Boolean(result.created),
    })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, status: 'error', message: e.message })
  }
})

router.get('/inspection/:inspectionId/bearing_rating_details', optionalAuth, async (req, res) => {
  try {
    await ensureBearingRatingDetailsNameOfSpanColumn()
    await ensureBearingRatingDetailsImagesColumn()
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) {
      return res.status(400).json({ success: false, message: 'inspectionId is required' })
    }
    const [rows] = await pool.query(
      `SELECT id, bridge_inspection_id, component_type, form_no, name_of_span,
              bearing_name, bearing_type, bearing_condition, images, created_on, updated_on
       FROM bearing_rating_details
       WHERE bridge_inspection_id = ?
         AND LOWER(component_type) = 'bearing'
       ORDER BY form_no ASC, id ASC`,
      [inspectionId],
    )
    return res.json({ success: true, data: rows })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, message: e.message })
  }
})

/** Observation Table: save span/name/type/condition without rating. */
router.post('/inspection/save_bearing_details', optionalAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const bridgeInspectionId = Number(body.bridge_inspection_id || body.inspection_id || 0)
    const componentType = String(body.component_type || 'bearing').trim() || 'bearing'
    const formNo = Number(body.form_no || 0)
    const bearingAndPedestalName = String(
      body.bearing_and_pedestal_name || body.bearing_name || '',
    ).trim()
    const bearingType = String(body.bearing_type || '').trim()
    const bearingCondition = String(body.bearing_condition || '').trim()
    const nameOfSpan = String(body.name_of_span || '').trim()
    const images = Array.isArray(body.images)
      ? body.images.filter(Boolean).map((x) => String(x).trim()).filter(Boolean).join(',')
      : String(body.images || body.distress_images || '').trim()
    if (!bridgeInspectionId || !formNo || !bearingAndPedestalName || !bearingType) {
      return res.status(400).json({
        success: false,
        status: 'error',
        message: 'bridge_inspection_id, form_no, bearing_and_pedestal_name, and bearing_type are required',
      })
    }

    const id = await upsertBearingRatingDetails({
      bridgeInspectionId,
      componentType,
      formNo,
      bearingName: bearingAndPedestalName,
      bearingType,
      bearingCondition,
      nameOfSpan,
      images,
      userId: req.user?.uid || 0,
    })

    return res.json({
      success: true,
      status: 'success',
      message: 'Bearing details saved successfully',
      id,
      name_of_span: nameOfSpan,
      bearing_condition: bearingCondition,
      images,
    })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, status: 'error', message: e.message })
  }
})

router.post('/inspection/save_bearing_rating', optionalAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const bridgeInspectionId = Number(body.bridge_inspection_id || body.inspection_id || 0)
    const componentType = String(body.component_type || 'bearing').trim()
    const formNo = Number(body.form_no || 0)
    const ratingId = Number(body.rating ?? body.rating_id ?? 0)
    const bearingAndPedestalName = String(body.bearing_and_pedestal_name || '').trim()
    const bearingType = String(body.bearing_type || '').trim()
    const bearingCondition = String(body.bearing_condition || '').trim()
    const nameOfSpan = String(body.name_of_span || '').trim()
    const images = Array.isArray(body.images)
      ? body.images.filter(Boolean).map((x) => String(x).trim()).filter(Boolean).join(',')
      : String(body.images || body.distress_images || '').trim()
    if (!bridgeInspectionId || !formNo || !ratingId || !bearingAndPedestalName || !bearingType) {
      return res.status(400).json({
        success: false,
        status: 'error',
        message: 'bridge_inspection_id, form_no, rating, bearing_and_pedestal_name, and bearing_type are required',
      })
    }

    const result = await upsertBearingPedestalComponentRating({
      bridgeInspectionId,
      componentType,
      formNo,
      ratingId,
      bearingAndPedestalName,
      bearingType,
      userId: req.user?.uid || 0,
    })

    await upsertBearingRatingDetails({
      bridgeInspectionId,
      componentType,
      formNo,
      bearingName: bearingAndPedestalName,
      bearingType,
      bearingCondition,
      nameOfSpan,
      images,
      userId: req.user?.uid || 0,
    })

    return res.json({
      success: true,
      status: 'success',
      message: result.updated ? 'Bearing Rating updated successfully' : 'Bearing Rating added successfully',
      id: result.id,
      updated: Boolean(result.updated),
      created: Boolean(result.created),
      bearing_condition: bearingCondition,
      name_of_span: nameOfSpan,
      images,
    })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, status: 'error', message: e.message })
  }
})

router.post('/inspection/save_substructure_rating', optionalAuth, async (req, res) => {
  try {
    const body = req.body || {}
    const bridgeInspectionId = Number(body.bridge_inspection_id || body.inspection_id || 0)
    const componentType = String(body.component_type || 'substructure').trim()
    const componentName = String(body.component_name || '').trim()
    const ratingId = Number(body.rating ?? body.rating_id ?? 0)
    if (!bridgeInspectionId || !componentName || !ratingId) {
      return res.status(400).json({ success: false, status: 'error', message: 'bridge_inspection_id, component_name, and rating are required' })
    }

    const [existing] = await pool.query(
      `SELECT id FROM inspection_component_rating
       WHERE bridge_inspection_id = ? AND component_type = ? AND component_name = ?
       ORDER BY id DESC LIMIT 1`,
      [bridgeInspectionId, componentType, componentName]
    )

    if (existing[0]) {
      await pool.query(
        `UPDATE inspection_component_rating
         SET rating_id = ?, status = 'Active', updated_by = ?, updated_on = NOW()
         WHERE id = ?`,
        [ratingId, req.user?.uid || 0, existing[0].id]
      )
      return res.json({
        success: true,
        status: 'success',
        message: 'Substructure Rating updated successfully',
        id: existing[0].id,
        updated: true,
      })
    }

    const [r] = await pool.query(
      `INSERT INTO inspection_component_rating
       (bridge_inspection_id, rating_id, component_type, bearing_and_pedestal_name, bearing_type, component_name,
        foundation_id, superstructure_id, expansion_joint_id, form_no, status, created_by, created_on, updated_by, updated_on, repair_methodology)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?,?)`,
      [
        bridgeInspectionId,
        ratingId,
        componentType,
        '',
        '',
        componentName,
        0,
        0,
        0,
        0,
        'Active',
        req.user?.uid || 0,
        req.user?.uid || 0,
        new Date(),
        '',
      ]
    )
    return res.json({
      success: true,
      status: 'success',
      message: 'Substructure Rating added successfully',
      id: r.insertId,
      created: true,
    })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, status: 'error', message: e.message })
  }
})

router.post('/inspection/:inspectionId/rating', optionalAuth, async (req, res) => {
  try {
    const { inspectionId } = req.params
    const body = req.body || {}
    const componentType = String(body.component_type || '').trim()
    const notApplicable =
      body.not_applicable === true ||
      String(body.not_applicable || '').trim().toLowerCase() === 'true' ||
      String(body.repair_methodology || '').trim().toUpperCase() === COMPONENT_NOT_APPLICABLE_MARKER
    const ratingId = notApplicable ? 0 : Number(body.rating_id || 0)
    if (!componentType || (!notApplicable && !ratingId)) {
      return res.status(400).json({ message: 'rating_id and component_type are required' })
    }
    if (notApplicable) {
      body.repair_methodology = COMPONENT_NOT_APPLICABLE_MARKER
    }
    const normalizedType = componentType.toLowerCase().replace(/\s+/g, '_')
    const foundationId = Number(body.foundation_id || 0)
    const superstructureId = Number(body.superstructure_id || 0)
    const expansionJointId = Number(body.expansion_joint_id || 0)
    const wearingCoatId = Number(body.wearing_coat_id || body.component_id || 0)
    const formNo =
      normalizedType === 'wearing_coat'
        ? Number(body.form_no || wearingCoatId || 0)
        : Number(body.form_no || 0)
    let scopedWhere = ''
    const scopedParams = []
    if (normalizedType === 'foundation' && foundationId > 0) {
      scopedWhere = ' AND foundation_id = ?'
      scopedParams.push(foundationId)
    } else if (normalizedType === 'superstructure' && superstructureId > 0) {
      scopedWhere = ' AND superstructure_id = ?'
      scopedParams.push(superstructureId)
    } else if ((normalizedType === 'expansion' || normalizedType === 'expansion_joint') && expansionJointId > 0) {
      scopedWhere = ' AND expansion_joint_id = ?'
      scopedParams.push(expansionJointId)
    } else if (normalizedType === 'wearing_coat' && formNo > 0) {
      scopedWhere = ' AND (form_no = ? OR form_no = 0)'
      scopedParams.push(formNo)
    }
    const preferFormNo = normalizedType === 'wearing_coat' && formNo > 0
    const [existing] = await pool.query(
      `SELECT id, form_no FROM inspection_component_rating
       WHERE bridge_inspection_id = ? AND component_type = ? AND status = 'Active'
       ${scopedWhere}
       ${preferFormNo ? 'ORDER BY CASE WHEN form_no = ? THEN 0 ELSE 1 END, id DESC' : 'ORDER BY id DESC'}
       LIMIT 1`,
      preferFormNo
        ? [inspectionId, componentType, ...scopedParams, formNo]
        : [inspectionId, componentType, ...scopedParams]
    )
    if (existing[0]) {
      await pool.query(
        `UPDATE inspection_component_rating
         SET rating_id = ?, form_no = ?, repair_methodology = ?, status = 'Active', updated_by = ?, updated_on = NOW()
         WHERE id = ?`,
        [
          ratingId,
          normalizedType === 'wearing_coat' && formNo > 0 ? formNo : Number(existing[0].form_no || formNo || 0),
          body.repair_methodology || '',
          req.user?.uid || 0,
          existing[0].id,
        ]
      )
      return res.json({ success: true, id: existing[0].id, updated: true, not_applicable: notApplicable })
    }
    const [r] = await pool.query(
      `INSERT INTO inspection_component_rating
       (bridge_inspection_id, rating_id, component_type, bearing_and_pedestal_name, bearing_type, component_name,
        foundation_id, superstructure_id, expansion_joint_id, form_no, status, created_by, created_on, updated_by, updated_on, repair_methodology)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?,?)`,
      [
        inspectionId,
        ratingId,
        componentType,
        body.bearing_and_pedestal_name || '',
        body.bearing_type || '',
        body.component_name || componentType,
        foundationId,
        superstructureId,
        expansionJointId,
        formNo,
        'Active',
        req.user?.uid || 0,
        req.user?.uid || 0,
        new Date(),
        body.repair_methodology || '',
      ]
    )
    res.json({ success: true, id: r.insertId, created: true, not_applicable: notApplicable })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

/** Mark a whole inspection component as Not Applicable (skip form fields + numeric rating). */
router.post('/inspection/:inspectionId/component_not_applicable', optionalAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.inspectionId || 0)
    const componentType = String(req.body?.component_type || '').trim().toLowerCase()
    const notApplicable =
      req.body?.not_applicable === true ||
      String(req.body?.not_applicable || '').trim().toLowerCase() === 'true'
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    if (componentType !== 'subways') {
      return res.status(400).json({ success: false, message: 'Only subways Not Applicable is supported' })
    }

    const userId = req.user?.uid || 0
    if (notApplicable) {
      const naPayload = {
        pier_condition: 'Not Applicable',
        large_excavations_done: 'Not Applicable',
        damages_to_protective_measures: 'Not Applicable',
        damages_to_protective_coating_or_paint: 'Not Applicable',
        pier_condition_image: '',
        large_excavations_done_image: '',
        damages_to_protective_measures_image: '',
        damages_to_protective_coating_or_paint_image: '',
        status: 'Completed',
      }
      // Reuse component upsert by posting through the same mapping helpers.
      const cfg = INSPECTION_COMPONENTS.subways
      const dataObj = toDbComponentPayload('subways', naPayload)
      const [metaRows] = await pool.query(
        `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [cfg.table],
      )
      const resolvedPk = await resolveInspectionComponentPk(cfg, metaRows)
      const allowed = new Set(metaRows.map((r) => r.COLUMN_NAME))
      const patch = Object.fromEntries(Object.entries(dataObj).filter(([k]) => allowed.has(k)))
      patch.bridge_inspection_id = inspectionId
      if (allowed.has('status')) {
        const statusMeta = metaRows.find((r) => r.COLUMN_NAME === 'status')
        patch.status = ensureEnumValue(statusMeta, patch.status || 'Completed')
      }
      if (allowed.has('created_by')) patch.created_by = Number(userId)
      if (allowed.has('created_on')) patch.created_on = new Date()
      if (allowed.has('updated_by')) patch.updated_by = Number(userId)
      if (allowed.has('updated_on')) patch.updated_on = new Date()
      for (const c of metaRows) {
        const col = c.COLUMN_NAME
        if (!allowed.has(col) || col === resolvedPk) continue
        if (patch[col] !== undefined && patch[col] !== null) continue
        const nullable = c.IS_NULLABLE === 'YES'
        const hasDefault = c.COLUMN_DEFAULT !== null
        if (!nullable && !hasDefault) {
          if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
            patch[col] = ensureEnumValue(c, patch[col])
          } else {
            patch[col] = fallbackValueForDataType(c.DATA_TYPE)
          }
        }
      }
      const [existingComp] = await pool.query(
        `SELECT \`${resolvedPk}\` AS id FROM \`${cfg.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${resolvedPk}\` DESC LIMIT 1`,
        [inspectionId],
      )
      const existingCompId = Number(existingComp[0]?.id || 0)
      const cols = Object.keys(patch).filter((k) => k !== resolvedPk && patch[k] !== undefined)
      if (existingCompId) {
        const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
        const setClause = setKeys.map((c) => `\`${c}\` = ?`).join(', ')
        await pool.query(`UPDATE \`${cfg.table}\` SET ${setClause} WHERE \`${resolvedPk}\` = ?`, [
          ...setKeys.map((k) => patch[k]),
          existingCompId,
        ])
      } else {
        await pool.query(
          `INSERT INTO \`${cfg.table}\` (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
          cols.map((k) => patch[k]),
        )
      }

      const [existingRating] = await pool.query(
        `SELECT id FROM inspection_component_rating
         WHERE bridge_inspection_id = ? AND component_type = ? AND status = 'Active'
         ORDER BY id DESC LIMIT 1`,
        [inspectionId, 'subways'],
      )
      if (existingRating[0]) {
        await pool.query(
          `UPDATE inspection_component_rating
           SET rating_id = 0, repair_methodology = ?, status = 'Active', updated_by = ?, updated_on = NOW()
           WHERE id = ?`,
          [COMPONENT_NOT_APPLICABLE_MARKER, userId, existingRating[0].id],
        )
      } else {
        await pool.query(
          `INSERT INTO inspection_component_rating
           (bridge_inspection_id, rating_id, component_type, bearing_and_pedestal_name, bearing_type, component_name,
            foundation_id, superstructure_id, expansion_joint_id, form_no, status, created_by, created_on, updated_by, updated_on, repair_methodology)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?,?)`,
          [
            inspectionId,
            0,
            'subways',
            '',
            '',
            'subways',
            0,
            0,
            0,
            0,
            'Active',
            userId,
            userId,
            new Date(),
            COMPONENT_NOT_APPLICABLE_MARKER,
          ],
        )
      }
      await markInspectionSectionYes(pool, inspectionId, INSPECTION_COMPONENT_FLAGS.subways, userId)
      return res.json({ success: true, not_applicable: true })
    }

    await pool.query(
      `UPDATE inspection_component_rating
       SET status = 'Inactive', repair_methodology = '', updated_by = ?, updated_on = NOW()
       WHERE bridge_inspection_id = ?
         AND component_type = 'subways'
         AND status = 'Active'
         AND (rating_id = 0 OR UPPER(COALESCE(repair_methodology, '')) = ?)`,
      [userId, inspectionId, COMPONENT_NOT_APPLICABLE_MARKER],
    )
    await markInspectionSectionNo(pool, inspectionId, INSPECTION_COMPONENT_FLAGS.subways, userId)
    return res.json({ success: true, not_applicable: false })
  } catch (e) {
    console.error(e)
    return res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/:inspectionId/overall_rating', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM overall_bridge_rating
       WHERE bridge_inspection_id = ? AND status = 'Active'
       ORDER BY id DESC LIMIT 1`,
      [req.params.inspectionId]
    )
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.post('/inspection/:inspectionId/overall_rating', optionalAuth, async (req, res) => {
  try {
    const ratingId = Number(req.body?.rating_id || 0)
    if (!ratingId) return res.status(400).json({ message: 'rating_id is required' })
    const inspectionId = req.params.inspectionId
    const [existing] = await pool.query(
      `SELECT id FROM overall_bridge_rating
       WHERE bridge_inspection_id = ? AND status = 'Active'
       ORDER BY id DESC LIMIT 1`,
      [inspectionId]
    )
    if (existing[0]) {
      await pool.query(
        `UPDATE overall_bridge_rating SET rating_id = ?, updated_by = ?, updated_on = NOW() WHERE id = ?`,
        [ratingId, req.user?.uid || 0, existing[0].id]
      )
      return res.json({ success: true, id: existing[0].id, updated: true })
    }
    const [r] = await pool.query(
      `INSERT INTO overall_bridge_rating (bridge_inspection_id, rating_id, bmc_rejected, status, created_by, created_on, updated_by, updated_on)
       VALUES (?,?,?,?,?,NOW(),?,NOW())`,
      [inspectionId, ratingId, 'No', 'Active', req.user?.uid || 0, req.user?.uid || 0]
    )
    res.json({ success: true, id: r.insertId, created: true })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/inspection/rating_descriptions/:ratingType', async (req, res) => {
  const ratingType = String(req.params?.ratingType || '').trim().toLowerCase()
  if (ratingType === 'overall_bridge_rating') {
    return res.json(OVERALL_BRIDGE_RATING_DESCRIPTIONS)
  }
  if (ratingType === 'approaches_rating' || ratingType === 'subways_rating') {
    return res.json(APPROACHES_RATING_DESCRIPTIONS)
  }
  if (ratingType === 'foundation_rating') {
    return res.json(FOUNDATION_RATING_DESCRIPTIONS)
  }
  if (ratingType === 'bearing_rating') {
    return res.json(bearingRatingDesc)
  }
  if (componentRatingDesc[ratingType]) {
    return res.json(componentRatingDesc[ratingType])
  }
  return res.json(RATING_DESCRIPTION_DEFAULT)
})

for (const sub of [
  'scheduled', 'ongoing', 'approved', 'rejected',
]) {
  router.get(`/inspection/${sub}`, (req, res) => {
    const mode = sub === 'scheduled' ? 'scheduled' : sub === 'ongoing' ? 'ongoing' : sub === 'approved' ? 'approved' : 'rejected'
    return inspectionList(req, res, mode)
  })
}

router.post('/inspection/save_non_structural', requireAuth, async (req, res) => {
  try {
    await ensureBridgeInspectionDistressColumns(pool)
    const b = req.body || {}
    const rawTableType = String(
      b.table_type ||
      b.tableType ||
      b.element_type ||
      b.component_name ||
      b.componentName ||
      'NON-STRUCTURAL ELEMENTS'
    ).trim()
    const tableType = canonicalNonStructuralTableType(rawTableType)
    if (!tableType) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid table_type. Allowed values: approaches, WEARING COAT, DRAINAGE SPOUTS AND VEST HOLES, HANDRAILS, PARAPETS, CRASH BARRIERS, FOOTPATHS, UTILITIES, NON-STRUCTURAL ELEMENTS',
      })
    }
    const numeric = (v) => {
      if (v === '' || v == null) return 0
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }
    // Prefer distress_nos; do not treat missing nos_value alias as "empty".
    const nos = (() => {
      const raw = b.distress_nos !== undefined ? b.distress_nos : b.nos_value
      if (raw === '' || raw == null) return null
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0) return null
      return Math.min(4294967295, Math.floor(n))
    })()
    const [[mx]] = await pool.query(
      'SELECT COALESCE(MAX(id), 0) AS mx FROM bridge_inspection_distress'
    )
    const nextId = Number(mx?.mx || 0) + 1
    await pool.query(
      `INSERT INTO bridge_inspection_distress
       (id, bridge_inspection_id, table_type, element_type, element_description, distress_type, field_type, name_of_span,
        distress_length, distress_width, distress_depth, distress_nos, distance_of_distress_x, distance_of_distress_y,
        abutment_A1, abutment_A2, piers, spans, foundation, expansion, lhs_distress, rhs_distress,
        condition_rating, material, maintenance_required, priority_level, inspection_notes, images, status,
        created_by, created_on, repair_methodology)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURDATE(),?)`,
      [
        nextId,
        b.bridge_inspection_id || b.inspection_id || null,
        tableType,
        b.element_type || '',
        b.element_description || '',
        b.distress_type ?? '',
        b.field_type ?? null,
        b.name_of_span ?? null,
        numeric(b.distress_length ?? b.l_value),
        numeric(b.distress_width ?? b.w_value),
        numeric(b.distress_depth ?? b.d_value),
        nos,
        numeric(b.distance_of_distress_x),
        numeric(b.distance_of_distress_y),
        numeric(b.abutment_A1),
        numeric(b.abutment_A2),
        numeric(b.piers),
        numeric(b.spans),
        numeric(b.foundation),
        numeric(b.expansion),
        numeric(b.lhs_distress),
        numeric(b.rhs_distress),
        b.condition_rating ?? null,
        b.material ?? '',
        b.maintenance_required ?? '',
        b.priority_level ?? '',
        b.inspection_notes ?? '',
        Array.isArray(b.images) ? b.images.filter(Boolean).map((x) => String(x).trim()).join(',') : (b.images || null),
        'Active',
        req.user?.uid || null,
        b.repair_methodology ?? '',
      ]
    )
    res.json({ success: true, id: nextId })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.get('/inspection/non_structural/:id', async (req, res) => {
  try {
    await ensureBridgeInspectionDistressColumns(pool)
    const variants = listNonStructuralTableTypeVariants()
    const [rows] = await pool.query(
      `SELECT id, bridge_inspection_id, table_type, element_type, element_description, distress_type, field_type, name_of_span,
              distress_length, distress_width, distress_depth, distress_nos, distance_of_distress_x, distance_of_distress_y,
              abutment_A1, abutment_A2, piers, spans, foundation, expansion, lhs_distress, rhs_distress,
              condition_rating, material, maintenance_required, priority_level, inspection_notes, images, status,
              created_by, created_on, updated_by, updated_on, repair_methodology
       FROM bridge_inspection_distress
       WHERE bridge_inspection_id = ?
         AND table_type IN (${variants.map(() => '?').join(',')})
         AND (status IS NULL OR status = '' OR LOWER(status) = 'active')
       ORDER BY id DESC`,
      [req.params.id, ...variants]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.put('/inspection/non_structural/:id', requireAuth, async (req, res) => {
  try {
    await ensureBridgeInspectionDistressColumns(pool)
    const b = req.body || {}
    const rawTableType = String(
      b.table_type || b.tableType || b.element_type || b.component_name || b.componentName || 'NON-STRUCTURAL ELEMENTS'
    ).trim()
    const tableType = canonicalNonStructuralTableType(rawTableType)
    if (!tableType) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid table_type. Allowed values: approaches, WEARING COAT, DRAINAGE SPOUTS AND VEST HOLES, HANDRAILS, PARAPETS, CRASH BARRIERS, FOOTPATHS, UTILITIES, NON-STRUCTURAL ELEMENTS',
      })
    }
    const numeric = (v) => {
      if (v === '' || v == null) return 0
      const n = Number(v)
      return Number.isFinite(n) ? n : 0
    }
    // Prefer distress_nos; do not treat missing nos_value alias as "empty".
    const nos = (() => {
      const raw = b.distress_nos !== undefined ? b.distress_nos : b.nos_value
      if (raw === '' || raw == null) return null
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0) return null
      return Math.min(4294967295, Math.floor(n))
    })()
    const imagesPayload = Array.isArray(b.images)
      ? b.images.filter(Boolean).map((x) => String(x).trim()).join(',')
      : b.images ?? null
    await pool.query(
      `UPDATE bridge_inspection_distress
       SET table_type = ?, element_type = ?, element_description = ?, distress_type = ?, field_type = ?, name_of_span = ?,
           distress_length = ?, distress_width = ?, distress_depth = ?, distress_nos = ?,
           distance_of_distress_x = ?, distance_of_distress_y = ?,
           abutment_A1 = ?, abutment_A2 = ?, piers = ?, spans = ?, foundation = ?, expansion = ?, lhs_distress = ?, rhs_distress = ?,
           condition_rating = ?, material = ?, maintenance_required = ?, priority_level = ?, inspection_notes = ?, images = ?,
           repair_methodology = ?, status = 'Active', updated_by = ?, updated_on = NOW()
       WHERE id = ?`,
      [
        tableType,
        b.element_type || '',
        b.element_description || '',
        b.distress_type || '',
        b.field_type ?? null,
        b.name_of_span ?? null,
        numeric(b.distress_length ?? b.l_value),
        numeric(b.distress_width ?? b.w_value),
        numeric(b.distress_depth ?? b.d_value),
        nos,
        numeric(b.distance_of_distress_x),
        numeric(b.distance_of_distress_y),
        numeric(b.abutment_A1),
        numeric(b.abutment_A2),
        numeric(b.piers),
        numeric(b.spans),
        numeric(b.foundation),
        numeric(b.expansion),
        numeric(b.lhs_distress),
        numeric(b.rhs_distress),
        b.condition_rating ?? null,
        b.material ?? '',
        b.maintenance_required ?? '',
        b.priority_level ?? '',
        b.inspection_notes ?? '',
        imagesPayload,
        b.repair_methodology ?? '',
        req.user?.uid || null,
        req.params.id,
      ]
    )
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.delete('/inspection/non_structural/:id', requireAuth, async (req, res) => {
  try {
    await ensureBridgeInspectionDistressColumns(pool)
    const [r] = await pool.query(
      `UPDATE bridge_inspection_distress
       SET status = 'Inactive', updated_by = ?, updated_on = NOW()
       WHERE id = ?`,
      [req.user?.uid || null, req.params.id]
    )
    if (!(r.affectedRows || 0)) {
      await pool.query('DELETE FROM bridge_inspection_distress WHERE id = ? LIMIT 1', [req.params.id])
    }
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.post('/inspection/non_structural/upload_images', optionalAuth, upload.array('images', 10), async (req, res) => {
  try {
    const uploaded = req.files || []
    const files = uploaded.map((f) => f.filename)
    if (!files.length) return res.status(400).json({ status: 'error', message: 'No files selected' })
    const subfolder = normalizeUploadSubfolder(req.query?.folder, 'non_structural_elements')
    const relPaths = uploaded.map((f) => `upload/${subfolder}/${f.filename}`)
    const mirror = await mirrorUploadRelPaths(relPaths, uploadRoot)
    if (isStorageEnabled() && mirror.ok === 0 && relPaths.length > 0) {
      console.error('[upload] S3 mirror failed for all files in', subfolder)
      return res.status(503).json({
        status: 'error',
        success: false,
        message:
          'Image could not be saved to cloud storage. Verify AWS bucket credentials on the server, then try again.',
        files,
      })
    }
    if (isStorageEnabled() && mirror.failed > 0) {
      console.warn('[upload] partial S3 mirror failure', subfolder, mirror)
    }
    res.json({
      status: 'success',
      success: true,
      files,
      message: 'Images uploaded successfully',
      storage: isStorageEnabled()
        ? { mirrored: mirror.ok, failed: mirror.failed }
        : { mirrored: 0, localOnly: true },
    })
  } catch (e) {
    console.error('upload_images error:', e)
    res.status(500).json({ status: 'error', success: false, message: e.message || 'Upload failed' })
  }
})
router.get('/inspection/3d-assets/:inspectionId', optionalAuth, async (req, res) => {
  try {
    await ensureInspection3DAssetsTable()
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspectionId' })

    const [rows] = await pool.query(
      `SELECT *
       FROM bridge_inspection_3d_assets
       WHERE bridge_inspection_id = ?
       ORDER BY FIELD(asset_type, 'glb', 'panorama', 'distress_icon'), id ASC`,
      [inspectionId]
    )
    res.json({ status: 'success', data: await enrichRowsWithUrls(rows) })
  } catch (e) {
    console.error('3D assets list error:', e)
    res.status(500).json({ message: 'Failed to fetch 3D assets' })
  }
})
router.get('/bridges/:bridgeId/3d-assets', optionalAuth, async (req, res) => {
  try {
    await ensureInspection3DAssetsTable()
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })

    const [rows] = await pool.query(
      `SELECT *
       FROM bridge_inspection_3d_assets
       WHERE bridge_id = ?
       ORDER BY FIELD(asset_type, 'glb', 'panorama', 'distress_icon'), id ASC`,
      [bridgeId]
    )
    res.json({ status: 'success', data: await enrichRowsWithUrls(rows) })
  } catch (e) {
    console.error('Bridge 3D assets list error:', e)
    res.status(500).json({ message: 'Failed to fetch bridge 3D assets' })
  }
})
router.post('/inspection/3d-assets/upload/:inspectionId', optionalAuth, upload3d.array('files', 20), async (req, res) => {
  try {
    await ensureInspection3DAssetsTable()
    const inspectionId = Number(req.params.inspectionId || 0)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspectionId' })

    const assetType = String(req.body?.assetType || '').trim().toLowerCase()
    const validAssetTypes = new Set(['glb', 'panorama', 'distress_icon'])
    if (!validAssetTypes.has(assetType)) {
      return res.status(400).json({ message: 'assetType must be glb, panorama, or distress_icon' })
    }

    const validPanoFaces = new Set(['right', 'left', 'top', 'bottom', 'front', 'back'])
    const panoFaceRaw = String(req.body?.panoFace || '').trim().toLowerCase()
    const panoFace = validPanoFaces.has(panoFaceRaw) ? panoFaceRaw : null

    const files = Array.isArray(req.files) ? req.files : []
    if (!files.length) return res.status(400).json({ message: 'No files uploaded' })

    try {
      assertValid3dUploadFiles(files, assetType)
    } catch (validationErr) {
      return res.status(validationErr.status || 400).json({ message: validationErr.message })
    }

    const bridgeId = await getBridgeIdByInspection(inspectionId)
    if (!bridgeId) return res.status(400).json({ message: 'Inspection is not linked with a valid bridge' })
    const userId = Number(req.user?.uid || req.user?.id || req.user?.userid || 0) || null
    const title = String(req.body?.title || '').trim() || null
    const distressType = String(req.body?.distressType || '').trim() || null
    const distressNote = String(req.body?.distressNote || '').trim() || null
    const distressX = req.body?.distressX === '' || req.body?.distressX == null ? null : Number(req.body?.distressX)
    const distressY = req.body?.distressY === '' || req.body?.distressY == null ? null : Number(req.body?.distressY)
    const distressZ = req.body?.distressZ === '' || req.body?.distressZ == null ? null : Number(req.body?.distressZ)

    const inserted = []
    for (const f of files) {
      const relPath = `upload/inspection_3d_assets/${safeInspectionFolderSegment(inspectionId)}/${f.filename}`
      const [result] = await pool.query(
        `INSERT INTO bridge_inspection_3d_assets
         (bridge_inspection_id, bridge_id, asset_type, pano_face, title, distress_type, distress_note, distress_x, distress_y, distress_z,
          file_name, file_path, original_name, mime_type, size_bytes, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          inspectionId, bridgeId, assetType, panoFace, title, distressType, distressNote, distressX, distressY, distressZ,
          f.filename, relPath, f.originalname || null, f.mimetype || null, f.size || null, userId,
        ]
      )
      await mirrorUploadRelPath(relPath, uploadRoot)
      inserted.push({
        id: result.insertId,
        file_name: f.filename,
        file_path: relPath,
        asset_type: assetType,
        pano_face: panoFace,
      })
    }

    res.json({ status: 'success', data: await enrichRowsWithUrls(inserted), message: '3D assets uploaded successfully' })
  } catch (e) {
    console.error('3D assets upload error:', e)
    res.status(500).json({ message: 'Failed to upload 3D assets' })
  }
})
router.post('/bridges/:bridgeId/3d-assets/upload', optionalAuth, upload3d.array('files', 20), async (req, res) => {
  try {
    await ensureInspection3DAssetsTable()
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })

    const inspectionId = Number(req.body?.inspectionId || 0) || null
    const assetType = String(req.body?.assetType || '').trim().toLowerCase()
    const validAssetTypes = new Set(['glb', 'panorama', 'distress_icon'])
    if (!validAssetTypes.has(assetType)) {
      return res.status(400).json({ message: 'assetType must be glb, panorama, or distress_icon' })
    }
    const validPanoFaces = new Set(['right', 'left', 'top', 'bottom', 'front', 'back'])
    const panoFaceRaw = String(req.body?.panoFace || '').trim().toLowerCase()
    const panoFace = validPanoFaces.has(panoFaceRaw) ? panoFaceRaw : null
    const files = Array.isArray(req.files) ? req.files : []
    if (!files.length) return res.status(400).json({ message: 'No files uploaded' })

    try {
      assertValid3dUploadFiles(files, assetType)
    } catch (validationErr) {
      return res.status(validationErr.status || 400).json({ message: validationErr.message })
    }

    const userId = Number(req.user?.uid || req.user?.id || req.user?.userid || 0) || null
    const title = String(req.body?.title || '').trim() || null
    const distressType = String(req.body?.distressType || '').trim() || null
    const distressNote = String(req.body?.distressNote || '').trim() || null
    const distressX = req.body?.distressX === '' || req.body?.distressX == null ? null : Number(req.body?.distressX)
    const distressY = req.body?.distressY === '' || req.body?.distressY == null ? null : Number(req.body?.distressY)
    const distressZ = req.body?.distressZ === '' || req.body?.distressZ == null ? null : Number(req.body?.distressZ)

    const inserted = []
    for (const f of files) {
      const relPath = `upload/inspection_3d_assets/${safeInspectionFolderSegment(inspectionId || bridgeId)}/${f.filename}`
      const [result] = await pool.query(
        `INSERT INTO bridge_inspection_3d_assets
         (bridge_inspection_id, bridge_id, asset_type, pano_face, title, distress_type, distress_note, distress_x, distress_y, distress_z,
          file_name, file_path, original_name, mime_type, size_bytes, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          inspectionId, bridgeId, assetType, panoFace, title, distressType, distressNote, distressX, distressY, distressZ,
          f.filename, relPath, f.originalname || null, f.mimetype || null, f.size || null, userId,
        ]
      )
      await mirrorUploadRelPath(relPath, uploadRoot)
      inserted.push({ id: result.insertId, file_name: f.filename, file_path: relPath, asset_type: assetType, pano_face: panoFace })
    }
    res.json({ status: 'success', data: await enrichRowsWithUrls(inserted), message: 'Bridge 3D assets uploaded successfully' })
  } catch (e) {
    console.error('Bridge 3D assets upload error:', e)
    res.status(500).json({ message: 'Failed to upload bridge 3D assets' })
  }
})
/** Persist Potree measurements/annotations into MySQL `point_cloud_data` for a bridge. */
router.get('/bridges/:bridgeId/point-cloud-data', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const bridgeId = Number(req.params.bridgeId || 0)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim() || null
    // Default OFF — base64 images + schema ALTERs under load cause 25s API timeouts.
    const includeImages = String(req.query.includeImages || req.query.include_images || '0') === '1'
    const rows = await listPointCloudData(pool, { bridgeId, pointCloudId, includeImages })
    const imageAnnotations = includeImages ? rowsToImageAnnotations(rows) : []
    const imageCount = includeImages
      ? imageAnnotations.length
      : await countPointCloudImages(pool, { bridgeId, pointCloudId })
    const loaded = pointCloudId
      ? await loadPointCloudView(pool, { bridgeId, pointCloudId, rows })
      : { project: rowsToPotreeProject(rows), version: 0 }
    res.json({
      status: 'success',
      // Omit base64 blobs from `data` — they live only in imageAnnotations (half the payload).
      data: rowsForApiList(rows),
      project: loaded.project,
      version: loaded.version,
      imageAnnotations,
      bridgeId,
      pointCloudId,
      imageCount,
    })
  } catch (e) {
    console.error('point-cloud-data list error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to fetch point cloud data' })
  }
})

router.get('/bridges/:bridgeId/point-cloud-data/images', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const bridgeId = Number(req.params.bridgeId || 0)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim()
    if (!bridgeId || !pointCloudId) {
      return res.status(400).json({ status: 'error', message: 'bridgeId and pointCloudId are required' })
    }
    const images = await listPointCloudImageMeta(pool, { bridgeId, pointCloudId })
    res.json({ status: 'success', images, imageCount: images.length, bridgeId, pointCloudId })
  } catch (e) {
    console.error('point-cloud-data image list error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to list photos' })
  }
})

router.get('/bridges/:bridgeId/point-cloud-data/images/:imageId', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const bridgeId = Number(req.params.bridgeId || 0)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim()
    const imageId = decodeURIComponent(String(req.params.imageId || '').trim())
    if (!bridgeId || !pointCloudId || !imageId) {
      return res.status(400).json({ status: 'error', message: 'bridgeId, pointCloudId and imageId are required' })
    }
    const image = await getPointCloudImage(pool, { bridgeId, pointCloudId, imageId })
    if (!image) return res.status(404).json({ status: 'error', message: 'Photo not found' })
    res.json({ status: 'success', image, imageAnnotations: [image] })
  } catch (e) {
    console.error('point-cloud-data image get error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to load photo' })
  }
})

router.put('/bridges/:bridgeId/point-cloud-data', requireAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const bridgeId = Number(req.params.bridgeId || 0)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const pointCloudId = String(body.pointCloudId || body.point_cloud_id || '').trim()
    const bridgeInspectionId =
      body.bridgeInspectionId ?? body.bridge_inspection_id ?? body.inspectionId ?? null
    const project = body.project && typeof body.project === 'object' ? body.project : null
    const imageAnnotations = Array.isArray(body.imageAnnotations) ? body.imageAnnotations : []
    const preserveExistingImages = body.preserveExistingImages === true || body.preserve_existing_images === true
    const allowEmptyOverwrite =
      body.allowEmptyOverwrite === true ||
      body.allow_empty_overwrite === true ||
      body.clearMarkings === true
    if (!project && !imageAnnotations.length) {
      return res.status(400).json({ status: 'error', message: 'project or imageAnnotations is required' })
    }
    const result = await replacePointCloudData(pool, {
      bridgeId,
      bridgeInspectionId,
      pointCloudId,
      project: project || { type: 'Potree', version: 1.7 },
      imageAnnotations,
      preserveExistingImages,
      allowEmptyOverwrite,
    })
    res.json({
      status: 'success',
      message: 'Point cloud data saved',
      data: {
        bridgeId: result.bridgeId,
        pointCloudId: result.pointCloudId,
        bridgeInspectionId: result.bridgeInspectionId,
        rowCount: result.rowCount,
        imageCount: result.imageCount ?? imageAnnotations.length,
      },
    })
  } catch (e) {
    console.error('point-cloud-data save error:', e)
    const msg = e.sqlMessage || e.message || 'Failed to save point cloud data'
    res.status(e.status || 500).json({ status: 'error', message: msg, code: e.code || undefined })
  }
})

function pointCloudSaveError(res, e, logLabel) {
  console.error(logLabel, e)
  const status = e.status || (e.type === 'entity.too.large' ? 413 : 500)
  const code = e.code || (status === 413 ? 'POINT_CLOUD_PAYLOAD_TOO_LARGE' : 'POINT_CLOUD_SAVE_FAILED')
  const message = status === 500
    ? 'Failed to save point-cloud changes'
    : (e.message || 'Failed to save point-cloud changes')
  res.status(status).json({ success: false, status: 'error', message, code })
}

async function handlePointCloudPatch(req, res, pointCloudIdFromPath) {
  try {
    await ensurePointCloudDataSchema(pool)
    const bridgeId = Number(req.params.bridgeId || req.body?.bridgeId || 0)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const pointCloudId = String(
      pointCloudIdFromPath || body.pointCloudId || body.point_cloud_id || ''
    ).trim()
    if (!bridgeId || !pointCloudId || pointCloudId === 'images') {
      return res.status(400).json({
        success: false,
        status: 'error',
        message: 'bridgeId and pointCloudId are required',
        code: 'POINT_CLOUD_SAVE_INVALID',
      })
    }
    const result = await applyPointCloudChanges(pool, {
      bridgeId,
      pointCloudId,
      bridgeInspectionId: body.bridgeInspectionId ?? body.bridge_inspection_id ?? body.inspectionId ?? null,
      upserts: Array.isArray(body.upserts) ? body.upserts : [],
      deletes: Array.isArray(body.deletes) ? body.deletes : [],
      projectPatch: body.projectPatch || body.project_json || null,
      version: body.version,
    })
    res.json({
      success: true,
      status: 'success',
      message: 'Point cloud changes saved',
      data: result,
      version: result.version,
    })
  } catch (e) {
    pointCloudSaveError(res, e, 'point-cloud-data patch error:')
  }
}

router.patch('/bridges/:bridgeId/point-cloud-data', requireAuth, (req, res) => handlePointCloudPatch(req, res))
router.patch('/bridges/:bridgeId/point-cloud-data/:pointCloudId', requireAuth, (req, res) => {
  handlePointCloudPatch(req, res, req.params.pointCloudId)
})

/**
 * Dual-store access: load / save MySQL `point_cloud_data` by pointCloudId alone.
 * GET works from standalone viewer; PUT resolves bridge_id from existing rows or body.bridgeId.
 */
router.get('/point-cloud-data', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim()
    if (!pointCloudId) {
      return res.status(400).json({ status: 'error', message: 'pointCloudId is required' })
    }
    // Default OFF — base64 images + schema ALTERs under load cause 25s API timeouts.
    const includeImages = String(req.query.includeImages || req.query.include_images || '0') === '1'
    const rows = await listPointCloudDataByCloudId(pool, pointCloudId, { includeImages })
    const bridgeId = rows.length ? Number(rows[0].bridge_id) || null : null
    const imageAnnotations = includeImages ? rowsToImageAnnotations(rows) : []
    const imageCount = includeImages
      ? imageAnnotations.length
      : await countPointCloudImages(pool, { bridgeId, pointCloudId })
    const loaded = await loadPointCloudView(pool, { bridgeId, pointCloudId, rows })
    res.json({
      status: 'success',
      data: rowsForApiList(rows),
      project: loaded.project,
      version: loaded.version,
      imageAnnotations,
      bridgeId,
      pointCloudId,
      imageCount,
    })
  } catch (e) {
    console.error('point-cloud-data by cloud list error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to fetch point cloud data' })
  }
})

router.get('/point-cloud-data/images', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim()
    if (!pointCloudId) {
      return res.status(400).json({ status: 'error', message: 'pointCloudId is required' })
    }
    const images = await listPointCloudImageMeta(pool, { pointCloudId })
    res.json({ status: 'success', images, imageCount: images.length, pointCloudId })
  } catch (e) {
    console.error('point-cloud-data by-cloud image list error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to list photos' })
  }
})

router.get('/point-cloud-data/images/:imageId', optionalAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const pointCloudId = String(req.query.pointCloudId || req.query.point_cloud_id || '').trim()
    const imageId = decodeURIComponent(String(req.params.imageId || '').trim())
    if (!pointCloudId || !imageId) {
      return res.status(400).json({ status: 'error', message: 'pointCloudId and imageId are required' })
    }
    const image = await getPointCloudImage(pool, { pointCloudId, imageId })
    if (!image) return res.status(404).json({ status: 'error', message: 'Photo not found' })
    res.json({ status: 'success', image, imageAnnotations: [image] })
  } catch (e) {
    console.error('point-cloud-data by-cloud image get error:', e)
    res.status(e.status || 500).json({ status: 'error', message: e.message || 'Failed to load photo' })
  }
})

router.put('/point-cloud-data', requireAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const pointCloudId = String(body.pointCloudId || body.point_cloud_id || '').trim()
    if (!pointCloudId) {
      return res.status(400).json({ status: 'error', message: 'pointCloudId is required' })
    }
    let bridgeId = Number(body.bridgeId || body.bridge_id || 0) || 0
    if (!bridgeId) {
      bridgeId = (await resolveBridgeIdForPointCloud(pool, pointCloudId)) || 0
    }
    if (!bridgeId) {
      return res.status(400).json({
        status: 'error',
        message: 'bridgeId is required for first MySQL save of this point cloud',
        code: 'BRIDGE_ID_REQUIRED',
      })
    }
    const bridgeInspectionId =
      body.bridgeInspectionId ?? body.bridge_inspection_id ?? body.inspectionId ?? null
    const project = body.project && typeof body.project === 'object' ? body.project : null
    const imageAnnotations = Array.isArray(body.imageAnnotations) ? body.imageAnnotations : []
    const preserveExistingImages = body.preserveExistingImages === true || body.preserve_existing_images === true
    if (!project && !imageAnnotations.length) {
      return res.status(400).json({ status: 'error', message: 'project or imageAnnotations is required' })
    }
    const allowEmptyOverwrite =
      body.allowEmptyOverwrite === true ||
      body.allow_empty_overwrite === true ||
      body.clearMarkings === true
    const result = await replacePointCloudData(pool, {
      bridgeId,
      bridgeInspectionId,
      pointCloudId,
      project: project || { type: 'Potree', version: 1.7 },
      imageAnnotations,
      preserveExistingImages,
      allowEmptyOverwrite,
    })
    res.json({
      status: 'success',
      message: 'Point cloud data saved',
      data: {
        bridgeId: result.bridgeId,
        pointCloudId: result.pointCloudId,
        bridgeInspectionId: result.bridgeInspectionId,
        rowCount: result.rowCount,
        imageCount: result.imageCount ?? imageAnnotations.length,
      },
    })
  } catch (e) {
    console.error('point-cloud-data by cloud save error:', e)
    const msg = e.sqlMessage || e.message || 'Failed to save point cloud data'
    res.status(e.status || 500).json({ status: 'error', message: msg, code: e.code || undefined })
  }
})

router.patch('/point-cloud-data', requireAuth, async (req, res) => {
  try {
    await ensurePointCloudDataSchema(pool)
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const pointCloudId = String(body.pointCloudId || body.point_cloud_id || '').trim()
    if (!pointCloudId) {
      return res.status(400).json({ status: 'error', message: 'pointCloudId is required' })
    }
    let bridgeId = Number(body.bridgeId || body.bridge_id || 0) || 0
    if (!bridgeId) {
      bridgeId = (await resolveBridgeIdForPointCloud(pool, pointCloudId)) || 0
    }
    if (!bridgeId) {
      return res.status(400).json({
        status: 'error',
        message: 'bridgeId is required for first MySQL save of this point cloud',
        code: 'BRIDGE_ID_REQUIRED',
      })
    }
    const bridgeInspectionId =
      body.bridgeInspectionId ?? body.bridge_inspection_id ?? body.inspectionId ?? null
    const result = await applyPointCloudChanges(pool, {
      bridgeId,
      bridgeInspectionId,
      pointCloudId,
      upserts: Array.isArray(body.upserts) ? body.upserts : [],
      deletes: Array.isArray(body.deletes) ? body.deletes : [],
      projectPatch: body.projectPatch && typeof body.projectPatch === 'object' ? body.projectPatch : null,
      version: body.version,
    })
    res.json({
      success: true,
      status: 'success',
      message: 'Point cloud changes saved',
      version: result.version,
      data: result,
    })
  } catch (e) {
    console.error('point-cloud-data by cloud patch error:', e)
    const status = e.status || (e.type === 'entity.too.large' ? 413 : 500)
    const code = e.code || (status === 413 ? 'POINT_CLOUD_PAYLOAD_TOO_LARGE' : 'POINT_CLOUD_SAVE_FAILED')
    const message =
      status === 500 ? 'Failed to save point-cloud changes' : e.message || 'Failed to save point-cloud changes'
    res.status(status).json({ success: false, status: 'error', message, code })
  }
})

router.get('/inspection/bridge_details/:bridgeId', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ?', [req.params.bridgeId])
  res.json(rows[0] || {})
})

// Legacy 3D viewer API (threedm / hosted viewer compatibility)
router.get('/bridge-details/:bridgeId', async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ?', [req.params.bridgeId])
  res.json(rows[0] || {})
})

// upload/model_3d/ holds project LAS sources for Potree conversion (no GLB catalog).
ensureDir(path.join(uploadRoot, 'model_3d'))

/** InSAR / SHM SAR PDFs from s3://nhitbucket/upload/download/SAR/ */
router.get('/sar-reports', optionalAuth, async (req, res) => {
  try {
    const chainage = String(req.query.chainage || '').trim()
    const project = String(req.query.project || req.query.projectName || '').trim()
    const structureType = String(
      req.query.structureType || req.query.structure_type || req.query.type || '',
    ).trim()
    const keysOnly = ['1', 'true', 'yes'].includes(String(req.query.keys || '').trim().toLowerCase())
    const fileOnly = ['1', 'true', 'yes'].includes(
      String(req.query.fileOnly || req.query.meta || '').trim().toLowerCase()
    )
    if (chainage) {
      // Skip PDF text extract for download / presence lookups.
      if (fileOnly) {
        const file = await findSarReportByChainage(chainage, project, structureType)
        return res.json({ status: 'success', data: file ? { ...file, points: [] } : null })
      }
      const report = await extractSarReportByChainage(chainage, project, structureType)
      if (!report) {
        const file = await findSarReportByChainage(chainage, project, structureType)
        return res.json({ status: 'success', data: file ? { ...file, points: [] } : null })
      }
      return res.json({ status: 'success', data: report })
    }
    const files = await listSarReportFiles()
    if (keysOnly) {
      const keys = [...new Set(files.map((f) => f.chainageKey).filter(Boolean))]
      return res.json({ status: 'success', keys, count: keys.length })
    }
    res.json({ status: 'success', data: files, count: files.length })
  } catch (e) {
    console.error('sar-reports list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list SAR reports' })
  }
})

router.get('/sar-reports/file', optionalAuth, async (req, res) => {
  try {
    const name = String(req.query.name || '').trim()
    if (!name) return res.status(400).json({ message: 'Missing name' })
    const ok = await streamSarPdf(res, name)
    if (!ok) return res.status(404).json({ message: 'SAR PDF not found' })
  } catch (e) {
    console.error('sar-reports file error:', e)
    if (!res.headersSent) res.status(500).json({ message: e.message || 'Failed to serve SAR PDF' })
  }
})

function canAccessSarRowdata(req) {
  const role = normalizeAppRole(req.user?.role || req.user?.user_role || req.user?.userrole)
  return role === 'bmcuser' || role === 'superadmin'
}

/** Zip archives from s3://nhitbucket/upload/download/SAR Rowdata/{project}/ */
router.get('/sar-rowdata', requireAuth, async (req, res) => {
  try {
    if (!canAccessSarRowdata(req)) return res.status(403).json({ message: 'Forbidden' })
    const catalog = await listSarRowdataCatalog()
    res.json({
      status: 'success',
      data: catalog.files,
      projects: catalog.projects,
      prefix: catalog.prefix,
      count: catalog.files.length,
    })
  } catch (e) {
    console.error('sar-rowdata list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list SAR raw data' })
  }
})

router.get('/sar-rowdata/file-url', requireAuth, async (req, res) => {
  try {
    if (!canAccessSarRowdata(req)) return res.status(403).json({ message: 'Forbidden' })
    const name = String(req.query.name || '').trim()
    if (!name) return res.status(400).json({ message: 'Missing name' })
    const data = await getSarRowdataDownloadUrl(name)
    if (!data) return res.status(404).json({ message: 'File not found' })
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('sar-rowdata url error:', e)
    res.status(500).json({ message: e.message || 'Failed to create download URL' })
  }
})

router.get('/sar-rowdata/file', requireAuth, async (req, res) => {
  try {
    if (!canAccessSarRowdata(req)) return res.status(403).json({ message: 'Forbidden' })
    const name = String(req.query.name || '').trim()
    if (!name) return res.status(400).json({ message: 'Missing name' })
    const ok = await streamSarRowdataFile(res, name)
    if (!ok) return res.status(404).json({ message: 'File not found' })
  } catch (e) {
    console.error('sar-rowdata file error:', e)
    if (!res.headersSent) res.status(500).json({ message: e.message || 'Failed to download file' })
  }
})

/** LIDAR PDFs from s3://nhitbucket/upload/download/LIDAR/ */
router.get('/lidar-reports', optionalAuth, async (req, res) => {
  try {
    const chainage = String(req.query.chainage || '').trim()
    const keysOnly = ['1', 'true', 'yes'].includes(String(req.query.keys || '').trim().toLowerCase())
    if (chainage) {
      const file = await findLidarReportByChainage(chainage)
      return res.json({ status: 'success', data: file, count: file ? 1 : 0 })
    }
    const files = await listLidarReportFiles()
    if (keysOnly) {
      const keys = [...new Set(files.map((f) => f.chainageKey).filter(Boolean))]
      return res.json({ status: 'success', keys, count: keys.length })
    }
    res.json({ status: 'success', data: files, count: files.length })
  } catch (e) {
    console.error('lidar-reports list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list LIDAR reports' })
  }
})

router.get('/lidar-reports/file', optionalAuth, async (req, res) => {
  try {
    const name = String(req.query.name || '').trim()
    if (!name) return res.status(400).json({ message: 'Missing name' })
    const ok = await streamLidarPdf(res, name)
    if (!ok) return res.status(404).json({ message: 'LIDAR PDF not found' })
  } catch (e) {
    console.error('lidar-reports file error:', e)
    if (!res.headersSent) res.status(500).json({ message: e.message || 'Failed to serve LIDAR PDF' })
  }
})

/** Potree 2.x point clouds from s3://nhitbucket/upload/potree/ */
router.get('/potree-convert/health', optionalAuth, async (_req, res) => {
  try {
    const viewer = await getPointcloudViewerHealth()
    res.json({ status: 'success', data: viewer })
  } catch (e) {
    res.json({ status: 'success', data: { online: false, error: e.message } })
  }
})

router.get('/potree-convert/las', optionalAuth, async (req, res) => {
  try {
    const prefix = String(req.query.prefix || 'upload/model_3d/').trim()
    const data = await listLasSources(prefix)
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('potree-convert/las error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to list LAS sources' })
  }
})

router.get('/potree-convert/status', optionalAuth, async (_req, res) => {
  try {
    const data = await getBulkConvertStatus()
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('potree-convert/status error:', e)
    res.status(500).json({ message: e.message || 'Failed to read conversion status' })
  }
})

router.post('/potree-convert/start', optionalAuth, async (req, res) => {
  try {
    const chainage = String(req.body?.chainage || req.query.chainage || '').trim()
    const keys = Array.isArray(req.body?.keys) ? req.body.keys : []
    const prefix = String(req.body?.prefix || 'upload/model_3d/').trim()

    let data
    if (chainage) {
      data = await startLasConversionForChainage(chainage, { prefix })
    } else if (keys.length) {
      data = await startLasConversion({ keys, prefix })
    } else {
      return res.status(400).json({ message: 'Provide chainage or keys[]' })
    }
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('potree-convert/start error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to start LAS conversion' })
  }
})

router.post('/potree-convert/upload', optionalAuth, uploadLasTemp.single('file'), async (req, res) => {
  const tmpPath = req.file?.path
  try {
    if (!req.file) return res.status(400).json({ message: 'file is required (.las or .laz)' })
    const chainage = String(req.body?.chainage || req.query.chainage || '').trim()
    const data = await uploadLasToPointcloudViewer({
      filePath: tmpPath,
      originalName: req.file.originalname,
      chainageKey: chainage,
    })
    invalidatePotreeCatalogCache()
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('potree-convert/upload error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to upload LAS for conversion' })
  } finally {
    if (tmpPath) {
      try {
        fs.unlinkSync(tmpPath)
      } catch {
        /* ignore */
      }
    }
  }
})

router.get('/potree-convert/local-status', optionalAuth, async (req, res) => {
  try {
    const jobId = String(req.query.jobId || req.query.id || '').trim()
    if (!jobId) return res.status(400).json({ message: 'jobId is required' })
    const data = await getLocalConvertJobStatus(jobId)
    if (data.phase === 'done') invalidatePotreeCatalogCache()
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('potree-convert/local-status error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to read conversion status' })
  }
})

router.get('/potree-models', optionalAuth, async (req, res) => {
  try {
    if (String(req.query.refresh || '') === '1') {
      invalidatePotreeCatalogCache()
    }
    const chainage = String(req.query.chainage || '').trim()
    if (chainage) {
      const model = await findPotreeModelByChainage(chainage)
      return res.json({ status: 'success', data: model, count: model ? 1 : 0 })
    }
    const models = await listPotreeModels()
    res.json({ status: 'success', data: models, count: models.length })
  } catch (e) {
    console.error('potree-models list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list Potree models' })
  }
})

router.get('/potree-models/:folder/:file', optionalAuth, async (req, res) => {
  try {
    // Nested project/model paths arrive as one segment with %2F (encodeURIComponent).
    let folder = String(req.params.folder || '').trim()
    try {
      folder = decodeURIComponent(folder)
    } catch {
      /* keep raw */
    }
    const file = sanitizePotreeFile(req.params.file)
    if (!folder || !file) return res.status(400).json({ message: 'Invalid Potree path' })
    const ok = await streamPotreeFile(res, folder, file, req.headers.range)
    if (!ok) return res.status(404).json({ message: 'Potree file not found' })
  } catch (e) {
    console.error('potree-models file error:', e)
    if (!res.headersSent) res.status(500).json({ message: e.message || 'Failed to serve Potree file' })
  }
})

/** Unmatched SAR/LIDAR PDFs (S3 files with no approved inspection at that chainage). */
router.get('/shm-reports/unmatched', optionalAuth, async (req, res) => {
  try {
    const scope = String(req.query.scope || 'bmc').toLowerCase()
    const projectName = String(req.query.project_name || req.query.projectName || '').trim()
    const structureType = String(req.query.structure_type || req.query.structureType || '').trim()
    const listsQ = String(req.query.lists || req.query.include_lists || '').trim().toLowerCase()
    const includeLists =
      listsQ === '1' || listsQ === 'true' || listsQ === 'yes'
        ? true
        : listsQ === '0' || listsQ === 'false' || listsQ === 'no'
          ? false
          : undefined
    const data = await listUnmatchedShmReports({
      scope,
      projectName,
      structureType,
      includeLists,
    })
    res.json({ status: 'success', ...data })
  } catch (e) {
    console.error('shm-reports unmatched error:', e)
    res.status(500).json({ message: e.message || 'Failed to list unmatched SHM reports' })
  }
})

/** 360 panorama upload (ported from Backend/threed/main.py) */
router.post('/upload-panorama', optionalAuth, uploadPanoramaMem.single('file'), async (req, res) => {
  try {
    const data = await processPanoramaUpload(req, uploadRoot)
    await mirrorPanoramaUploadResult(uploadRoot, { payload: data })
    res.json(data)
  } catch (e) {
    console.error('upload-panorama error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Panorama upload failed' })
  }
})

router.get('/bridges/:bridgeId/panoramas', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    let dbStations = []
    try {
      await ensurePanoramaMarkerTables(pool)
      dbStations = await listPanoramaStationsForBridge(pool, bridgeId)
    } catch (dbErr) {
      console.warn('bridge panoramas DB skipped:', dbErr.code || dbErr.message)
    }
    const stations = await listBridgePanoramas(uploadRoot, bridgeId, req, dbStations)
    try {
      await syncPanoramaStations(pool, bridgeId, stations)
    } catch {
      /* non-fatal when DB is flaky */
    }
    let data = stations
    try {
      data = await attachMarkersToStations(pool, bridgeId, stations)
    } catch {
      data = stations
    }
    res.setHeader('Cache-Control', 'no-store')
    res.json({ status: 'success', data })
  } catch (e) {
    console.error('bridge panoramas list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list panoramas' })
  }
})

router.post('/bridges/:bridgeId/panoramas/upload', optionalAuth, uploadPanoramaMem.single('file'), async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    const data = await processPanoramaUpload(req, uploadRoot, { bridgeId: String(bridgeId) })
    await mirrorPanoramaUploadResult(uploadRoot, { bridgeId: String(bridgeId), payload: data })
    await ensurePanoramaMarkerTables(pool)
    const uploadedStations =
      Array.isArray(data?.stations) && data.stations.length > 0 ? data.stations : [data]
    await syncPanoramaStations(pool, bridgeId, uploadedStations)
    res.json({ status: 'success', ...data })
  } catch (e) {
    console.error('bridge panorama upload error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Panorama upload failed' })
  }
})

router.delete('/bridges/:bridgeId/panoramas/:stationId', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const stationId = String(req.params.stationId || '').trim()
    if (!bridgeId || !stationId) return res.status(400).json({ message: 'Invalid parameters' })
    const result = await deleteBridgePanorama(uploadRoot, bridgeId, stationId)
    await deletePanoramaStationRecords(pool, bridgeId, stationId)
    res.json({ status: 'success', ...result })
  } catch (e) {
    console.error('bridge panorama delete error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to delete panorama' })
  }
})

/** Flat panophotos (fallback when no 360° panorama) — stored in upload/threed_panoramas/ */
router.get('/bridges/:bridgeId/pono-photos', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    const photos = await listBridgePonoPhotos(uploadRoot, bridgeId)
    res.setHeader('Cache-Control', 'no-store')
    res.json({ status: 'success', data: photos })
  } catch (e) {
    console.error('bridge panophotos list error:', e)
    res.status(500).json({ message: e.message || 'Failed to list panophotos' })
  }
})

router.post('/bridges/:bridgeId/pono-photos/upload', optionalAuth, uploadPanoramaMem.single('file'), async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    const photo = await uploadBridgePonoPhoto(req, uploadRoot, bridgeId)
    res.json({ status: 'success', data: photo })
  } catch (e) {
    console.error('bridge panophoto upload error:', e)
    res.status(e.status || 500).json({ message: e.message || 'panophoto upload failed' })
  }
})

router.delete('/bridges/:bridgeId/pono-photos/:photoId', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const photoId = String(req.params.photoId || '').trim()
    if (!bridgeId || !photoId) return res.status(400).json({ message: 'Invalid parameters' })
    const result = await deleteBridgePonoPhoto(uploadRoot, bridgeId, photoId)
    res.json({ status: 'success', ...result })
  } catch (e) {
    console.error('bridge panophoto delete error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to delete panophoto' })
  }
})

router.put('/bridges/:bridgeId/pono-photos/:photoId/markers', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const photoId = String(req.params.photoId || '').trim()
    if (!bridgeId || !photoId) return res.status(400).json({ message: 'Invalid parameters' })
    const markers = Array.isArray(req.body?.markers) ? req.body.markers : req.body
    const photo = await updateBridgePonoPhotoMarkers(uploadRoot, bridgeId, photoId, markers)
    res.json({ status: 'success', data: photo })
  } catch (e) {
    console.error('bridge panomarkers update error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to save panomarkers' })
  }
})

router.post('/bridges/:bridgeId/panoramas/:stationId/markers', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const stationId = String(req.params.stationId || '').trim()
    if (!bridgeId || !stationId) return res.status(400).json({ message: 'Invalid parameters' })
    await ensurePanoramaMarkerTables(pool)
    await upsertPanoramaStation(pool, bridgeId, { id: stationId, bridgeId })
    const marker = await createPanoramaMarker(pool, bridgeId, stationId, req.body || {}, resolveActorUserId(req))
    res.status(201).json({ status: 'success', data: marker })
  } catch (e) {
    console.error('panorama marker create error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to create marker' })
  }
})

router.put('/bridges/:bridgeId/panoramas/:stationId/markers/:markerId', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const stationId = String(req.params.stationId || '').trim()
    const markerId = Number(req.params.markerId || 0)
    if (!bridgeId || !stationId || !markerId) return res.status(400).json({ message: 'Invalid parameters' })
    const marker = await updatePanoramaMarker(pool, bridgeId, stationId, markerId, req.body || {})
    res.json({ status: 'success', data: marker })
  } catch (e) {
    console.error('panorama marker update error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to update marker' })
  }
})

router.delete('/bridges/:bridgeId/panoramas/:stationId/markers/:markerId', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    const stationId = String(req.params.stationId || '').trim()
    const markerId = Number(req.params.markerId || 0)
    if (!bridgeId || !stationId || !markerId) return res.status(400).json({ message: 'Invalid parameters' })
    const result = await deletePanoramaMarker(pool, bridgeId, stationId, markerId)
    res.json({ status: 'success', ...result })
  } catch (e) {
    console.error('panorama marker delete error:', e)
    res.status(e.status || 500).json({ message: e.message || 'Failed to delete marker' })
  }
})

router.post(
  '/bridges/:bridgeId/panoramas/:stationId/markers/:markerId/images',
  optionalAuth,
  uploadPanoramaMarkerImage.single('file'),
  async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      const stationId = String(req.params.stationId || '').trim()
      const markerId = Number(req.params.markerId || 0)
      if (!bridgeId || !stationId || !markerId || !req.file) {
        return res.status(400).json({ message: 'Invalid parameters or missing file' })
      }
      const relPath = panoramaMarkerImageRelPath(stationId, markerId, req.file.filename)
      await mirrorUploadRelPath(`upload/${relPath}`, uploadRoot)
      const images = await addPanoramaMarkerImage(pool, markerId, relPath, req.file.originalname)
      res.status(201).json({ status: 'success', data: { images, url: `/upload/${relPath}` } })
    } catch (e) {
      console.error('panorama marker image upload error:', e)
      res.status(e.status || 500).json({ message: e.message || 'Failed to upload marker image' })
    }
  }
)

const INSPECTION_COMPONENTS = {
  general: { table: 'general', pk: 'general_id', flag: INSPECTION_COMPONENT_FLAGS.general },
  approaches: { table: 'approaches', pk: 'approaches_id', flag: INSPECTION_COMPONENT_FLAGS.approaches },
  protection_works: {
    table: 'protection_works',
    pk: 'protection_works_id',
    flag: INSPECTION_COMPONENT_FLAGS.protection_works,
  },
  waterway: { table: 'waterway', pk: 'waterway_id', flag: INSPECTION_COMPONENT_FLAGS.waterway },
  // Schema column is for_subways (not "subways")
  subways: { table: 'subways', pk: 'subway_id', flag: INSPECTION_COMPONENT_FLAGS.subways },
  wearing_coat: { table: 'wearing_coat', pk: 'wearing_coat_id', flag: INSPECTION_COMPONENT_FLAGS.wearing_coat },
  drainage_spouts_and_vest_holes: {
    table: 'drainage_spouts_and_vest_holes',
    pk: 'drainage_spouts_and_vest_holes_id',
    flag: INSPECTION_COMPONENT_FLAGS.drainage_spouts_and_vest_holes,
  },
  handrails: {
    table: 'handrails_parapets_crash_barriers',
    pk: 'handrails_parapets_crash_barriers_id',
    flag: INSPECTION_COMPONENT_FLAGS.handrails,
  },
  footpaths: { table: 'footpaths', pk: 'footpath_id', flag: INSPECTION_COMPONENT_FLAGS.footpaths },
  utilities: { table: 'utilities', pk: 'utilities_id', flag: INSPECTION_COMPONENT_FLAGS.utilities },
  foundation: { table: 'foundation', pk: 'foundation_id', flag: INSPECTION_COMPONENT_FLAGS.foundation },
  substructure: { table: 'substructure', pk: 'substructure_id', flag: INSPECTION_COMPONENT_FLAGS.substructure },
  bearing_and_pedestal: {
    table: 'bearing_and_pedistal',
    pk: 'bearing_and_pedistal_id',
    flag: INSPECTION_COMPONENT_FLAGS.bearing_and_pedestal,
  },
  superstructure: {
    table: 'superstructure',
    pk: 'superstructure_id',
    flag: INSPECTION_COMPONENT_FLAGS.superstructure,
  },
  expansion_joint: {
    table: 'expansion_joint',
    pk: 'expansion_joint_id',
    flag: INSPECTION_COMPONENT_FLAGS.expansion_joint,
  },
}

/** Structure-data field names (AddStructureDataInspection) — saving these marks bridge_inspection=Yes. */
const STRUCTURE_DATA_FIELDS = new Set([
  'design_discharge_in_cumecs',
  'design_hfl_and_lwl',
  'design_scour_level_at_pier',
  'design_scour_level_at_abutment',
  'founding_strata',
  'water_body_lowest_level',
  'whether_the_bridge_is_in_grade',
  'road_formation_level',
  'ground_level',
  'deck_soft_level_of_superstructure',
  'clear_carriageway_width',
  'overall_deck_width',
  'roadway_width_for_approaches',
  'safety_kerb_width',
  'footpath_width',
  'bridge_railing_type',
  'bridge_railing_material',
  'bridge_railing_width',
  'whether_median_if_yes_its_width',
  'shoulder_width',
  'shoulder_material',
  'height_of_approach_embankment',
  'average_skew',
  'whether_navigable',
  'horizontal_clearance',
  'vertical_clearence',
  'hign_level_submersible_causeway',
])

function payloadHasStructureDataFields(obj) {
  if (!obj || typeof obj !== 'object') return false
  return Object.keys(obj).some((k) => STRUCTURE_DATA_FIELDS.has(k))
}

const INSPECTION_COMPONENT_PK_CACHE = new Map()

const SUBWAYS_FIELD_MAP = {
  pier_condition: 'check_condition_of_side_retaining_wall',
  pier_condition_image: 'check_condition_of_side_retaining_wall_image',
  large_excavations_done: 'check_large_excavations_done',
  large_excavations_done_image: 'check_large_excavations_done_image',
  damages_to_protective_measures: 'check_damages_to_protective_measures',
  damages_to_protective_measures_image: 'check_damages_to_protective_measures_image',
  damages_to_protective_coating_or_paint: 'check_damage_to_protective_coating_or_paint',
  damages_to_protective_coating_or_paint_image: 'check_damage_to_protective_coating_or_paint_image',
}

const SUBWAYS_REVERSE_FIELD_MAP = Object.fromEntries(
  Object.entries(SUBWAYS_FIELD_MAP).map(([k, v]) => [v, k])
)

const SUBSTRUCTURE_FIELD_MAP = {
  substructure_span_name: 'substructure_name',
}

const SUBSTRUCTURE_REVERSE_FIELD_MAP = Object.fromEntries(
  Object.entries(SUBSTRUCTURE_FIELD_MAP).map(([k, v]) => [v, k])
)

/** Ensure inspection `substructure` has separate A1/A2 span-name columns. */
async function ensureSubstructureSpanNameColumns() {
  for (const col of ['substructure_span_name_a1', 'substructure_span_name_a2']) {
    try {
      await pool.query(
        `ALTER TABLE substructure ADD COLUMN \`${col}\` VARCHAR(256) NULL AFTER substructure_name`
      )
    } catch (e) {
      if (e?.code !== 'ER_DUP_FIELDNAME' && e?.errno !== 1060) {
        console.warn(`[substructure] add ${col}:`, e.message)
      }
    }
  }
}

const COMPONENT_FIELD_MAPS = {
  subways: SUBWAYS_FIELD_MAP,
  substructure: SUBSTRUCTURE_FIELD_MAP,
}

const COMPONENT_REVERSE_FIELD_MAPS = {
  subways: SUBWAYS_REVERSE_FIELD_MAP,
  substructure: SUBSTRUCTURE_REVERSE_FIELD_MAP,
}

function toDbComponentPayload(componentKey, payload) {
  if (!payload || typeof payload !== 'object') return payload
  const map = COMPONENT_FIELD_MAPS[componentKey]
  if (!map) return payload
  return Object.fromEntries(Object.entries(payload).map(([k, v]) => [map[k] || k, v]))
}

function fromDbComponentPayload(componentKey, row) {
  if (!row || typeof row !== 'object') return row
  const map = COMPONENT_REVERSE_FIELD_MAPS[componentKey]
  if (!map) return row
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [map[k] || k, v]))
}

async function resolveInspectionComponentPk(cfg, metaRows = null) {
  const cacheKey = `${cfg.table}:${cfg.pk}`
  if (INSPECTION_COMPONENT_PK_CACHE.has(cacheKey)) return INSPECTION_COMPONENT_PK_CACHE.get(cacheKey)

  if (Array.isArray(metaRows) && metaRows.length) {
    const names = new Set(metaRows.map((r) => r.COLUMN_NAME))
    if (names.has(cfg.pk)) {
      INSPECTION_COMPONENT_PK_CACHE.set(cacheKey, cfg.pk)
      return cfg.pk
    }
  } else {
    const [configuredPkRows] = await pool.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
       LIMIT 1`,
      [cfg.table, cfg.pk]
    )
    if (configuredPkRows.length) {
      INSPECTION_COMPONENT_PK_CACHE.set(cacheKey, cfg.pk)
      return cfg.pk
    }
  }

  const [pkRows] = await pool.query(
    `SELECT k.COLUMN_NAME
     FROM information_schema.TABLE_CONSTRAINTS t
     JOIN information_schema.KEY_COLUMN_USAGE k
       ON t.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND t.TABLE_SCHEMA = k.TABLE_SCHEMA
      AND t.TABLE_NAME = k.TABLE_NAME
     WHERE t.TABLE_SCHEMA = DATABASE()
       AND t.TABLE_NAME = ?
       AND t.CONSTRAINT_TYPE = 'PRIMARY KEY'
     ORDER BY k.ORDINAL_POSITION
     LIMIT 1`,
    [cfg.table]
  )
  const resolved = pkRows[0]?.COLUMN_NAME || cfg.pk
  INSPECTION_COMPONENT_PK_CACHE.set(cacheKey, resolved)
  return resolved
}

router.get('/inspection/component-meta/:key', async (req, res) => {
  try {
    const key = String(req.params.key || '').trim()
    const cfg = INSPECTION_COMPONENTS[key]
    if (!cfg) return res.status(400).json({ success: false, message: 'Unknown component' })
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE, ORDINAL_POSITION
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
       ORDER BY ORDINAL_POSITION`,
      [cfg.table]
    )
    const columns = metaRows.map((r) => {
      let enumValues = null
      if (String(r.DATA_TYPE).toLowerCase() === 'enum' && typeof r.COLUMN_TYPE === 'string') {
        const m = r.COLUMN_TYPE.match(/enum\((.*)\)/i)
        enumValues =
          m?.[1]
            ?.split(',')
            ?.map((s) => s.trim().replace(/^'+|'+$/g, ''))
            ?.filter(Boolean) || null
      }
      return {
        name: r.COLUMN_NAME,
        dataType: r.DATA_TYPE,
        nullable: r.IS_NULLABLE === 'YES',
        defaultValue: r.COLUMN_DEFAULT,
        enumValues,
      }
    })
    const resolvedPk = await resolveInspectionComponentPk(cfg, metaRows)
    res.json({ success: true, data: { table: cfg.table, pk: resolvedPk, flag: cfg.flag, columns } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/component-dropdowns/:key', async (req, res) => {
  try {
    const key = String(req.params.key || '').trim()
    const data = INSPECTION_DROPDOWNS[key] || {}
    res.json({ success: true, data })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

// Full export of PHP constants.php arrays (define arrays + $config arrays)
router.get('/php/constants', async (_req, res) => {
  try {
    const data = {
      source: 'frontend/src/constants/constants.js',
      constants: {
        STRUCTURAL_RM_OPTIONS,
        NON_STRUCTURAL_RM_OPTIONS,
      },
      config: {},
    }
    res.json({ success: true, data })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

// Get a single constant or config array by name
// Example: /php/constants/TYPE_OF_TERRAIN  or /php/constants/rating_descriptions
router.get('/php/constants/:name', async (req, res) => {
  try {
    const name = String(req.params.name || '').trim()
    const phpConstants = {
      constants: {
        STRUCTURAL_RM_OPTIONS,
        NON_STRUCTURAL_RM_OPTIONS,
      },
      config: {},
    }
    if (name === 'RM_MEASUREMENT_MAP') {
      return res.json({ success: true, scope: 'constants', name, data: RM_MEASUREMENT_MAP })
    }
    if (name === 'BOQ_Items') {
      return res.json({ success: true, scope: 'constants', name, data: BOQ_Items })
    }
    const c = phpConstants?.constants?.[name]
    if (c !== undefined) return res.json({ success: true, scope: 'constants', name, data: c })
    const k = phpConstants?.config?.[name]
    if (k !== undefined) return res.json({ success: true, scope: 'config', name, data: k })
    return res.status(404).json({ success: false, message: 'Not found' })
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/bridge-inspection-meta', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'
       ORDER BY ORDINAL_POSITION`
    )
    res.json({ success: true, data: rows.map((r) => r.COLUMN_NAME) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/table-list', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE()
       ORDER BY TABLE_NAME`
    )
    res.json({ success: true, data: rows.map((r) => r.TABLE_NAME) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/table-search', async (req, res) => {
  try {
    const q = String(req.query?.q || '').trim()
    if (!q) return res.json({ success: true, data: [] })
    const [rows] = await pool.query(
      `SELECT TABLE_NAME
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE ?
       ORDER BY TABLE_NAME`,
      [`%${q}%`]
    )
    res.json({ success: true, data: rows.map((r) => r.TABLE_NAME) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/inspection/component/:key/:inspectionId', async (req, res) => {
  try {
    const key = String(req.params.key || '').trim()
    const cfg = INSPECTION_COMPONENTS[key]
    if (!cfg) return res.status(400).json({ message: 'Unknown component' })
    const inspectionId = Number(req.params.inspectionId)
    if (!inspectionId) return res.status(400).json({ message: 'Invalid inspection id' })
    if (key === 'substructure') await ensureSubstructureSpanNameColumns()
    const resolvedPk = await resolveInspectionComponentPk(cfg)
    const [rows] = await pool.query(
      `SELECT * FROM \`${cfg.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${resolvedPk}\` DESC LIMIT 1`,
      [inspectionId]
    )
    if (rows[0]) {
      const row = fromDbComponentPayload(key, rows[0] || null)
      if (key === 'handrails' && row && typeof row === 'object') {
        const [inspectionRows] = await pool.query(
          `SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
          [inspectionId]
        )
        const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
        if (bridgeId) {
          const [bridgeRows] = await pool.query(
            `SELECT material_lhs, material_rhs
             FROM handrails_parapets_crash_barriers_bridge
             WHERE bridge_id = ?
             ORDER BY handrails_parapets_crash_barriers_bridge_id DESC
             LIMIT 1`,
            [bridgeId]
          )
          const bridgeRow = bridgeRows?.[0] || {}
          row.material_lhs = String(row.material_lhs || bridgeRow.material_lhs || '').trim()
          row.material_rhs = String(row.material_rhs || bridgeRow.material_rhs || '').trim()
        }
      }
      if (key === 'protection_works' && row && typeof row === 'object') {
        const [inspectionRows] = await pool.query(
          `SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
          [inspectionId]
        )
        const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
        if (bridgeId) {
          const [bridgeRows] = await pool.query(
            `SELECT type, reserve_store_material
             FROM protection_works_bridge
             WHERE bridge_id = ?
             ORDER BY protection_works_bridge_id DESC
             LIMIT 1`,
            [bridgeId]
          )
          const bridgeRow = bridgeRows?.[0] || {}
          row.type = String(row.type || bridgeRow.type || '').trim()
          row.reserve_store_material = String(row.reserve_store_material || bridgeRow.reserve_store_material || '').trim()
        }
      }
      return res.json(row)
    }

    // Legacy compatibility: some older datasets store protection works against bridge_id
    // in `protection_works_bridge` only. Fallback so already-filled values are visible.
    if (key === 'protection_works') {
      const [inspectionRows] = await pool.query(
        `SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
        [inspectionId]
      )
      const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
      if (bridgeId) {
        const [legacyRows] = await pool.query(
          `SELECT *
           FROM protection_works_bridge
           WHERE bridge_id = ?
           ORDER BY protection_works_bridge_id DESC
           LIMIT 1`,
          [bridgeId]
        )
        if (legacyRows[0]) {
          const d = legacyRows[0]
          return res.json({
            protection_works_id: null,
            bridge_inspection_id: inspectionId,
            type: d.type || '',
            layout_cross_section_profile: '',
            slope_pitching_apron_and_toe_walls: '',
            floor_protection_works: '',
            scour_for_abutments: '',
            scour_for_abutments_image: '',
            scour_for_piers: '',
            scour_for_piers_image: '',
            reserve_store_material: d.reserve_store_material || '',
            status: d.status || 'Pending',
          })
        }
      }
    }

    // Legacy: bridge master data may exist only in substructure_bridge (no inspection substructure row yet).
    if (key === 'substructure') {
      const [inspectionRows] = await pool.query(
        `SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
        [inspectionId]
      )
      const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
      if (bridgeId) {
        const [legacyRows] = await pool.query(
          `SELECT *
           FROM substructure_bridge
           WHERE bridge_id = ?
           ORDER BY substructure_bridge_id DESC
           LIMIT 1`,
          [bridgeId]
        )
        if (legacyRows[0]) {
          const d = legacyRows[0]
          return res.json({
            substructure_id: null,
            bridge_inspection_id: inspectionId,
            type_a1: d.type_a1 || '',
            type_a2: d.type_a2 || '',
            substructure_material_a1: d.substructure_material_a1 || '',
            substructure_material_a2: d.substructure_material_a2 || '',
            max_depth_abutment_found_a1: d.max_depth_abutment_found_a1 || '',
            max_depth_abutment_found_a2: d.max_depth_abutment_found_a2 || '',
            condition_a1: '',
            condition_a2: '',
            substructure_name: '',
            condition_distress_length: 0,
            condition_distress_width: 0,
            condition_distress_depth: 0,
            distance_distress_x: '',
            distance_distress_y: '',
            efficiency_drainage_a1: '',
            efficiency_drainage_a2: '',
            efficiency_drainage_a1_images: '',
            efficiency_drainage_a2_images: '',
            max_depth_abutment_found_a1_images: '',
            max_depth_abutment_found_a2_images: '',
            condition_a1_images: '',
            condition_a2_images: '',
            status: d.status || 'Pending',
          })
        }
      }
    }

    // Legacy: bridge master handrails materials when no inspection row exists yet.
    if (key === 'handrails') {
      const [inspectionRows] = await pool.query(
        `SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1`,
        [inspectionId]
      )
      const bridgeId = Number(inspectionRows?.[0]?.bridge_id || 0)
      if (bridgeId) {
        const [legacyRows] = await pool.query(
          `SELECT material_lhs, material_rhs
           FROM handrails_parapets_crash_barriers_bridge
           WHERE bridge_id = ?
           ORDER BY handrails_parapets_crash_barriers_bridge_id DESC
           LIMIT 1`,
          [bridgeId]
        )
        if (legacyRows[0]) {
          const d = legacyRows[0]
          return res.json({
            handrails_parapets_crash_barriers_id: null,
            bridge_inspection_id: inspectionId,
            present_lhs: '',
            present_rhs: '',
            material_lhs: d.material_lhs || '',
            material_rhs: d.material_rhs || '',
            conditions_lhs: '',
            conditions_rhs: '',
            expansion_joint_gap_lhs: '',
            expansion_joint_gap_rhs: '',
            expansion_joint_gap_images: '',
            present_of_additional_safety_measures_lhs: '',
            present_of_additional_safety_measures_rhs: '',
            present_of_additional_safety_measures_images: '',
            presence_of_towers_lhs: '',
            presence_of_towers_rhs: '',
            presence_of_towers_images: '',
            inspection_galley_ladder_platform_lhs: '',
            inspection_galley_ladder_platform_rhs: '',
            whether_guard_rail_or_crash_barrier: '',
            status: 'Active',
          })
        }
      }
    }
    return res.json(fromDbComponentPayload(key, null))
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

router.post('/inspection/component/:key/:inspectionId', requireAuth, async (req, res) => {
  try {
    const key = String(req.params.key || '').trim()
    const cfg = INSPECTION_COMPONENTS[key]
    if (!cfg) return res.status(400).json({ success: false, message: 'Unknown component' })
    const inspectionId = Number(req.params.inspectionId)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })

    const dataObj = toDbComponentPayload(key, req.body || {})
    if (key === 'substructure') await ensureSubstructureSpanNameColumns()
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [cfg.table]
    )
    const resolvedPk = await resolveInspectionComponentPk(cfg, metaRows)
    const allowed = new Set(metaRows.map((r) => r.COLUMN_NAME))
    const patch = Object.fromEntries(Object.entries(dataObj).filter(([k]) => allowed.has(k)))
    // Empty-string numerics -> 0
    for (const r of metaRows) {
      if (patch[r.COLUMN_NAME] === '') {
        const t = String(r.DATA_TYPE || '').toLowerCase()
        if (['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double'].includes(t)) {
          patch[r.COLUMN_NAME] = 0
        }
      }
    }

    patch.bridge_inspection_id = inspectionId
    const statusMeta = metaRows.find((r) => r.COLUMN_NAME === 'status')
    if (allowed.has('status')) {
      patch.status = ensureEnumValue(statusMeta, patch.status)
    }
    if (allowed.has('created_by')) patch.created_by = Number(req.user?.uid || 0)
    if (allowed.has('created_on')) patch.created_on = new Date()
    if (allowed.has('updated_by')) patch.updated_by = Number(req.user?.uid || 0)
    if (allowed.has('updated_on')) patch.updated_on = new Date()

    // Fill remaining NOT NULL columns without defaults (dump schema is strict)
    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (!allowed.has(key)) continue
      if (key === resolvedPk) continue
      if (patch[key] !== undefined && patch[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          patch[key] = ensureEnumValue(c, patch[key])
        } else {
          patch[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const [existing] = await pool.query(
      `SELECT \`${resolvedPk}\` AS id FROM \`${cfg.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${resolvedPk}\` DESC LIMIT 1`,
      [inspectionId]
    )
    const existingId = Number(existing[0]?.id || 0)
    const cols = Object.keys(patch).filter((k) => k !== resolvedPk && patch[k] !== undefined)
    const vals = cols.map((k) => patch[k])
    const qCols = cols.map((c) => `\`${c}\``)

    if (existingId) {
      const setClause = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on').map((c) => `\`${c}\` = ?`).join(', ')
      const setKeys = cols.filter((c) => c !== 'bridge_inspection_id' && c !== 'created_by' && c !== 'created_on')
      await pool.query(
        `UPDATE \`${cfg.table}\` SET ${setClause} WHERE \`${resolvedPk}\` = ?`,
        [...setKeys.map((k) => patch[k]), existingId]
      )
    } else {
      await pool.query(
        `INSERT INTO \`${cfg.table}\` (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        vals
      )
    }

    await markInspectionSectionYes(pool, inspectionId, cfg.flag, req.user?.uid || 0)

    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})
router.get('/inspection/structure_data/:bridgeId', async (req, res) => {
  const [rows] = await pool.query(
    'SELECT structure_data_bridge FROM bridge WHERE bridge_id = ?',
    [req.params.bridgeId]
  )
  res.json(rows[0] || {})
})

router.post('/inspections', requireAuth, async (req, res) => {
  try {
    const raw = { ...(req.body || {}) }
    const bridgeId = Number(raw.bridge_id || raw.bridgeId)
    if (!bridgeId) return res.status(400).json({ success: false, message: 'bridge_id is required' })

    // Only allow real bridge_inspection columns (avoid "Unknown column" like si_id).
    const [colRows] = await pool.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`
    )
    const allowedCols = new Set(colRows.map((r) => r.COLUMN_NAME))

    // Bootstrap from an existing row to satisfy strict NOT NULL legacy schema.
    const [tplRows] = await pool.query('SELECT * FROM bridge_inspection LIMIT 1')
    const tpl = tplRows[0] || {}
    delete tpl.bridge_inspection_id

    if (!isReviewerDbRole(req.user?.user_role)) {
      // Camel-case aliases feed the same workflow columns below — guard them too.
      for (const k of ['bmcInspectionStatus', 'bmcUser']) delete raw[k]
      applyWorkflowFieldGuard('bridge_inspection', raw, { isReviewer: false, req })
    }
    const fromClient = Object.fromEntries(Object.entries(raw).filter(([k]) => allowedCols.has(k)))
    const payload = {
      ...tpl,
      ...fromClient,
      bridge_id: bridgeId,
      bmc_inspection_status: raw.bmc_inspection_status || raw.bmcInspectionStatus || tpl.bmc_inspection_status || 'No',
      bmc_user: Number(raw.bmc_user ?? raw.bmcUser ?? tpl.bmc_user ?? 0),
      remark: raw.remark ?? tpl.remark ?? '',
      status: raw.status || tpl.status || 'Confirmed',
      created_by: Number(req.user?.uid || tpl.created_by || 0),
      updated_by: Number(req.user?.uid || tpl.updated_by || 0),
      created_on: new Date(),
      upadted_on: new Date(),
    }
    // Do not inherit Yes flags from template row; keep only flags the client explicitly sent.
    const keepFlags = INSPECTION_SECTION_FLAGS.filter((f) => fromClient[f] != null && String(fromClient[f]).trim() !== '')
    resetInspectionSectionFlags(payload, { keep: keepFlags })
    blankBoqFields(payload)
    // Structure Data create → mark bridge_inspection complete for future checklist use.
    if (payloadHasStructureDataFields(fromClient) || String(fromClient.bridge_inspection || '').toLowerCase() === 'yes') {
      payload.bridge_inspection = 'Yes'
    }

    // Resolve numeric state_id / zone_id required by dump schema if not provided.
    if (payload.state_id == null || payload.state_id === 0) {
      const [bridgeRows] = await pool.query('SELECT state_id FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
      const st = bridgeRows[0]?.state_id
      if (st != null) {
        const [stateRows] = await pool.query(
          'SELECT state_id FROM state WHERE state_code = ? OR state_id = ? LIMIT 1',
          [st, st]
        )
        payload.state_id = Number(stateRows[0]?.state_id || payload.state_id || 0)
      }
    }
    if (payload.zone_id == null || payload.zone_id === 0) {
      const [bridgeRows] = await pool.query('SELECT zone FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
      const zc = bridgeRows[0]?.zone
      if (zc != null) {
        const [zoneRows] = await pool.query(
          'SELECT zone_id FROM zone WHERE zone_code = ? OR zone_id = ? LIMIT 1',
          [zc, zc]
        )
        payload.zone_id = Number(zoneRows[0]?.zone_id || payload.zone_id || 0)
      }
    }

    // Fill any remaining NOT NULL columns without defaults.
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`
    )

    // Coerce empty-string numerics (e.g. FLOAT columns) to 0
    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (payload[key] === '') {
        const t = String(c.DATA_TYPE || '').toLowerCase()
        if (['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double'].includes(t)) {
          payload[key] = 0
        }
      }
    }

    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (key === 'bridge_inspection_id') continue
      if (payload[key] !== undefined && payload[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          payload[key] = first || 'No'
        } else {
          payload[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(payload).filter((k) => payload[k] !== undefined)
    const vals = cols.map((k) => payload[k])
    const qCols = cols.map((c) => `\`${c}\``)
    const [ins] = await pool.query(
      `INSERT INTO bridge_inspection (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )
    res.status(201).json({ success: true, bridge_inspection_id: ins.insertId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.put('/inspections/:id', requireAuth, async (req, res) => {
  try {
    const inspectionId = Number(req.params.id)
    if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
    const raw = req.body || {}

    await ensureStructureNaColumns()
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, DATA_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`
    )
    const allowed = new Set(metaRows.map((r) => r.COLUMN_NAME))
    const typeByCol = new Map(metaRows.map((r) => [r.COLUMN_NAME, String(r.DATA_TYPE || '').toLowerCase()]))

    const patch = Object.fromEntries(Object.entries(raw).filter(([k]) => allowed.has(k)))
    applyWorkflowFieldGuard('bridge_inspection', patch, { isReviewer: isReviewerDbRole(req.user?.user_role), req })
    coerceStructureDataBridgePatch(patch, allowed)
    for (const [k, v] of Object.entries(patch)) {
      if (v === '') {
        const t = typeByCol.get(k)
        if (['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double'].includes(t)) {
          patch[k] = 0
        }
      }
    }
    patch.updated_by = Number(req.user?.uid || 0)
    patch.upadted_on = new Date()
    // Structure Data update → mark bridge_inspection = Yes (section complete).
    if (
      allowed.has('bridge_inspection') &&
      (payloadHasStructureDataFields(patch) ||
        String(patch.bridge_inspection || '').toLowerCase() === 'yes')
    ) {
      patch.bridge_inspection = 'Yes'
    }

    const keys = Object.keys(patch)
    if (!keys.length) return res.json({ success: true })
    const setClause = keys.map((k) => `\`${k}\` = ?`).join(', ')
    await pool.query(`UPDATE bridge_inspection SET ${setClause} WHERE bridge_inspection_id = ?`, [
      ...keys.map((k) => patch[k]),
      inspectionId,
    ])
    res.json({ success: true })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/bridge/schedule_inspecion/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    const [rows] = await pool.query(
      `SELECT * FROM schedule_inspecion WHERE bridge_id = ? ORDER BY si_id DESC LIMIT 1`,
      [bridgeId]
    )
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

/** Whether a new Pre/Post or Adhoc schedule may be created for this bridge. */
router.get('/bridge/schedule-gate/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    if (!bridgeId) return res.status(400).json({ success: false, message: 'Invalid bridgeId' })
    const gate = await getBridgeScheduleGate(pool, bridgeId, getInspectionIdColumn)
    res.json({
      success: true,
      allowed: gate.allowed,
      reason: gate.reason,
      latest: gate.latest,
      schedules: gate.schedules || null,
    })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

router.get('/bridge/schedule_adhoc_inspecion/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    const [rows] = await pool.query(
      `SELECT * FROM schedule_adhoc_inspecion WHERE bridge_id = ? ORDER BY adhoc_inspecion_id DESC LIMIT 1`,
      [bridgeId]
    )
    res.json(rows[0] || null)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.post('/bridge/schedule_inspecion/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    const gate = await getBridgeScheduleGate(pool, bridgeId, getInspectionIdColumn)
    if (!gate.allowed) {
      return res.status(409).json({ success: false, message: gate.reason || 'Schedule blocked' })
    }
    const b = req.body || {}
    const preMonth = b.pre_month || b.preMonth || ''
    const postMonth = b.post_month || b.postMonth || ''
    const routineMonth = b.routine_inspecion_month || b.routineInspectionMonth || ''
    const routineFreq = b.routine_inspecion_frequency || b.routineInspectionFrequency || ''
    const scheduleYearRaw = b.schedule_year || b.scheduleYear || ''
    const scheduleYearNum = Number(String(scheduleYearRaw).trim())
    const scheduleYear =
      Number.isFinite(scheduleYearNum) && scheduleYearNum >= 2000 && scheduleYearNum <= 2100
        ? String(scheduleYearNum)
        : String(new Date().getFullYear())
    const uid = req.user?.uid || 0

    const [existing] = await pool.query(
      'SELECT si_id FROM schedule_inspecion WHERE bridge_id = ? ORDER BY si_id DESC LIMIT 1',
      [bridgeId],
    )

    let siId
    if (existing.length) {
      siId = Number(existing[0].si_id)
      await pool.query(
        `UPDATE schedule_inspecion
         SET schedule_year = ?, pre_month = ?, post_month = ?, routine_inspecion_month = ?, routine_inspecion_frequency = ?,
             status = 'Active', updated_by = ?, updated_on = CURDATE()
         WHERE si_id = ?`,
        [scheduleYear, preMonth, postMonth, routineMonth, routineFreq, uid, siId],
      )
    } else {
      const [ins] = await pool.query(
        `INSERT INTO schedule_inspecion
         (bridge_id, schedule_year, pre_month, post_month, routine_inspecion_month, routine_inspecion_frequency, status, updated_by, updated_on)
         VALUES (?,?,?,?,?,?,?,?,CURDATE())`,
        [bridgeId, scheduleYear, preMonth, postMonth, routineMonth, routineFreq, 'Active', uid],
      )
      siId = Number(ins.insertId)
    }

    await pool.query(
      `UPDATE bridge SET is_inspecion_schedule = 'Yes', updated_by = ?, updated_on = NOW() WHERE bridge_id = ?`,
      [uid, bridgeId],
    )

    const routineYearRaw = b.routine_year || b.routineYear || ''
    const routineYearNum = Number(String(routineYearRaw).trim())
    const routineYear =
      Number.isFinite(routineYearNum) && routineYearNum >= 2000 && routineYearNum <= 2100
        ? String(routineYearNum)
        : String(Number(scheduleYear) + 1)

    const notificationIds = await syncRegularScheduleNotifications(bridgeId, siId, {
      preMonth,
      postMonth,
      routineMonth,
      scheduleYear,
      routineYear,
    })
    clearDashboardCountsCache()

    res.json({ success: true, si_id: siId, notification_ids: notificationIds })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})
router.post('/bridge/schedule_adhoc_inspecion/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridgeId' })
    const gate = await getBridgeScheduleGate(pool, bridgeId, getInspectionIdColumn)
    if (!gate.allowed) {
      return res.status(409).json({ success: false, message: gate.reason || 'Schedule blocked' })
    }
    const b = req.body || {}
    const adhocDateRaw =
      b.adhoc_inspecion_date || b.adhocInspectionDate || b.start_date || b.startDate || ''
    const adhocDate = String(adhocDateRaw || '').trim()
    const comment = b.comment || b.remarks || ''
    const uid = req.user?.uid || 0

    const [ins] = await pool.query(
      `INSERT INTO schedule_adhoc_inspecion
       (bridge_id, adhoc_inspecion_date, comment, status, updated_by, updated_on)
       VALUES (?,?,?,?,?,NOW())`,
      [bridgeId, adhocDate || new Date(), comment, 'Active', uid || null],
    )
    const adhocId = Number(ins.insertId)

    await pool.query(
      `UPDATE bridge SET is_inspecion_schedule = 'Yes', updated_by = ?, updated_on = NOW() WHERE bridge_id = ?`,
      [uid, bridgeId],
    )

    let notificationId = null
    if (adhocDate) {
      const reminderDate = reminderDateFromAdhocDate(adhocDate)
      if (reminderDate) {
        notificationId = await insertScheduleNotification({
          bridgeId,
          adhocInspecionId: adhocId,
          inspecionType: 'Adhoc Inspecion Date',
          reminderDate,
        })
      }
    }
    clearDashboardCountsCache()

    res.json({
      success: true,
      adhoc_inspecion_id: adhocId,
      notification_id: notificationId,
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

let _inspectionSeasonColsReady = false
async function ensureInspectionSeasonColumns() {
  if (_inspectionSeasonColsReady) return
  try {
    const [sn] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'schedule_notification_id'`)
    if (!sn.length) {
      await pool.query(
        `ALTER TABLE bridge_inspection ADD COLUMN schedule_notification_id INT NULL DEFAULT NULL`,
      )
    }
    const [it] = await pool.query(`SHOW COLUMNS FROM bridge_inspection LIKE 'inspecion_type'`)
    if (!it.length) {
      await pool.query(
        `ALTER TABLE bridge_inspection ADD COLUMN inspecion_type VARCHAR(255) NULL DEFAULT NULL`,
      )
    }
    _inspectionSeasonColsReady = true
  } catch (e) {
    console.warn('ensureInspectionSeasonColumns:', e.message)
  }
}

async function insertBridgeInspectionFromBridge(req, bridge, extraFields = {}) {
  await ensureInspectionSeasonColumns()
  const bridgeId = Number(bridge.bridge_id)
  const [stateRows] = await pool.query('SELECT state_id FROM state WHERE state_code = ? OR state_id = ? LIMIT 1', [
    bridge.state_id,
    bridge.state_id,
  ])
  const stateId = Number(stateRows[0]?.state_id || 0)
  const [zoneRows] = await pool.query('SELECT zone_id FROM zone WHERE zone_code = ? OR zone_id = ? LIMIT 1', [
    bridge.zone,
    bridge.zone,
  ])
  const zoneId = Number(zoneRows[0]?.zone_id || 0)

  const [tplRows] = await pool.query('SELECT * FROM bridge_inspection LIMIT 1')
  const tpl = tplRows[0] || {}
  delete tpl.bridge_inspection_id

  const payload = {
    ...tpl,
    bridge_id: bridgeId,
    state_id: stateId || tpl.state_id || 0,
    zone_id: zoneId || tpl.zone_id || 0,
    design_discharge_in_cumecs:
      bridge.design_discharge_in_cumecs != null
        ? String(bridge.design_discharge_in_cumecs)
        : tpl.design_discharge_in_cumecs || '',
    bmc_inspection_status: 'No',
    bmc_user: 0,
    remark: '',
    status: 'Confirmed',
    created_by: req.user?.uid || 0,
    updated_by: req.user?.uid || 0,
    created_on: new Date(),
    upadted_on: new Date(),
    ...extraFields,
  }
  // Fresh inspection: all section flags No (structure data save will set bridge_inspection=Yes later).
  const keepFlags = INSPECTION_SECTION_FLAGS.filter(
    (f) => extraFields[f] != null && String(extraFields[f]).trim() !== '',
  )
  resetInspectionSectionFlags(payload, { keep: keepFlags })
  blankBoqFields(payload)

  const [metaRows] = await pool.query(
    `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`,
  )
  for (const c of metaRows) {
    const key = c.COLUMN_NAME
    if (key === 'bridge_inspection_id') continue
    if (payload[key] !== undefined && payload[key] !== null) continue
    const nullable = c.IS_NULLABLE === 'YES'
    const hasDefault = c.COLUMN_DEFAULT !== null
    if (!nullable && !hasDefault) {
      if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
        const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
        const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
        payload[key] = first || 'No'
      } else {
        payload[key] = fallbackValueForDataType(c.DATA_TYPE)
      }
    }
  }

  const cols = Object.keys(payload).filter((k) => payload[k] !== undefined)
  const vals = cols.map((k) => payload[k])
  const qCols = cols.map((c) => `\`${c}\``)
  const [ins] = await pool.query(
    `INSERT INTO bridge_inspection (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    vals,
  )
  return ins.insertId
}

// PHP inspection/add/{bridge_id}/{notification_id} — start from schedule notification.
router.post('/schedule-inspecion-notification/:notificationId/start', requireAuth, async (req, res) => {
  try {
    const notificationId = Number(req.params.notificationId)
    if (!notificationId) return res.status(400).json({ message: 'Invalid notificationId' })

    const [notifRows] = await pool.query(
      'SELECT * FROM schedule_inspecion_notification WHERE notification_id = ? LIMIT 1',
      [notificationId],
    )
    const notification = notifRows[0]
    if (!notification) return res.status(404).json({ message: 'Schedule notification not found' })
    if (String(notification.status || '').trim().toLowerCase() !== 'pending') {
      return res.status(409).json({ message: 'This schedule notification is no longer pending' })
    }

    const bridgeId = Number(notification.bridge_id)
    const [bridgeRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bridgeRows[0]
    if (!bridge) return res.status(404).json({ message: 'Bridge not found for notification' })

    const scopedProject = await resolveSiteEngineerProjectName(req)
    if (scopedProject && String(bridge.project_name || '').trim() !== scopedProject) {
      return res.status(403).json({ message: 'You do not have access to this bridge (another project).' })
    }

    await ensureInspectionSeasonColumns()
    const extraFields = {
      schedule_notification_id: notificationId,
      inspecion_type: String(notification.inspecion_type || notification.inspection_type || '').trim() || null,
    }

    const inspectionId = await insertBridgeInspectionFromBridge(req, bridge, extraFields)

    await pool.query(
      `UPDATE schedule_inspecion_notification SET status = 'Read' WHERE notification_id = ?`,
      [notificationId],
    )

    // Same as /schedule-inspecion/:siId/start — leave Scheduled once inspection is started.
    const linkedSiId = Number(notification.si_id || 0)
    const linkedAdhocId = Number(notification.adhoc_inspecion_id || 0)
    if (linkedSiId) {
      await pool.query(
        `UPDATE schedule_inspecion
         SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
         WHERE si_id = ?`,
        [req.user?.uid || 0, linkedSiId],
      )
    } else if (linkedAdhocId) {
      await pool.query(
        `UPDATE schedule_adhoc_inspecion
         SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
         WHERE adhoc_inspecion_id = ?`,
        [req.user?.uid || 0, linkedAdhocId],
      )
    } else {
      await deactivateActiveSchedulesForBridge(bridgeId, req.user?.uid || 0)
    }

    res.status(201).json({ success: true, bridge_inspection_id: inspectionId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

// Start an inspection from a scheduled row -> creates a bridge_inspection entry (moves to Ongoing list).
router.post('/schedule-inspecion/:siId/start', requireAuth, async (req, res) => {
  try {
    const siId = Number(req.params.siId)
    if (!siId) return res.status(400).json({ message: 'Invalid siId' })

    const [schedRows] = await pool.query('SELECT * FROM schedule_inspecion WHERE si_id = ? LIMIT 1', [siId])
    const sched = schedRows[0]
    if (!sched) return res.status(404).json({ message: 'Schedule not found' })

    const bridgeId = Number(sched.bridge_id)
    const [bridgeRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bridgeRows[0]
    if (!bridge) return res.status(404).json({ message: 'Bridge not found for schedule' })

    // Resolve numeric state_id / zone_id required by bridge_inspection table (dump uses ints)
    const [stateRows] = await pool.query('SELECT state_id FROM state WHERE state_code = ? OR state_id = ? LIMIT 1', [
      bridge.state_id,
      bridge.state_id,
    ])
    const stateId = Number(stateRows[0]?.state_id || 0)
    const [zoneRows] = await pool.query('SELECT zone_id FROM zone WHERE zone_code = ? OR zone_id = ? LIMIT 1', [
      bridge.zone,
      bridge.zone,
    ])
    const zoneId = Number(zoneRows[0]?.zone_id || 0)

    // Bootstrap from an existing row to satisfy strict NOT NULL legacy schema.
    const [tplRows] = await pool.query('SELECT * FROM bridge_inspection LIMIT 1')
    const tpl = tplRows[0] || {}
    delete tpl.bridge_inspection_id

    await ensureInspectionSeasonColumns()
    const payload = {
      ...tpl,
      bridge_id: bridgeId,
      state_id: stateId || tpl.state_id || 0,
      zone_id: zoneId || tpl.zone_id || 0,
      design_discharge_in_cumecs: bridge.design_discharge_in_cumecs != null ? String(bridge.design_discharge_in_cumecs) : (tpl.design_discharge_in_cumecs || ''),
      bmc_inspection_status: 'No',
      bmc_user: 0,
      remark: '',
      status: 'Confirmed', // Ongoing list
      created_by: req.user?.uid || 0,
      updated_by: req.user?.uid || 0,
      created_on: new Date(),
      upadted_on: new Date(),
    }
    resetInspectionSectionFlags(payload)
    blankBoqFields(payload)

    // Fill any remaining NOT NULL columns without defaults (dump schema is strict).
    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`
    )
    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (key === 'bridge_inspection_id') continue
      if (payload[key] !== undefined && payload[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        // Enums must use a valid value; choose first enum option.
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          payload[key] = first || 'No'
        } else {
          payload[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(payload).filter((k) => payload[k] !== undefined)
    const vals = cols.map((k) => payload[k])
    const qCols = cols.map((c) => `\`${c}\``)
    const [ins] = await pool.query(
      `INSERT INTO bridge_inspection (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals
    )

    // Move this schedule row out of "Scheduled" list once inspection is started.
    await pool.query(
      `UPDATE schedule_inspecion
       SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
       WHERE si_id = ?`,
      [req.user?.uid || 0, siId]
    )

    // Return the id so frontend can optionally view it immediately
    res.status(201).json({ success: true, bridge_inspection_id: ins.insertId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

// Start an inspection from an adhoc scheduled row.
router.post('/schedule-adhoc-inspecion/:adhocId/start', requireAuth, async (req, res) => {
  try {
    const adhocId = Number(req.params.adhocId)
    if (!adhocId) return res.status(400).json({ message: 'Invalid adhocId' })

    const [schedRows] = await pool.query(
      'SELECT * FROM schedule_adhoc_inspecion WHERE adhoc_inspecion_id = ? LIMIT 1',
      [adhocId],
    )
    const sched = schedRows[0]
    if (!sched) return res.status(404).json({ message: 'Adhoc schedule not found' })

    const bridgeId = Number(sched.bridge_id)
    const [bridgeRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bridgeRows[0]
    if (!bridge) return res.status(404).json({ message: 'Bridge not found for adhoc schedule' })

    const [stateRows] = await pool.query('SELECT state_id FROM state WHERE state_code = ? OR state_id = ? LIMIT 1', [
      bridge.state_id,
      bridge.state_id,
    ])
    const stateId = Number(stateRows[0]?.state_id || 0)
    const [zoneRows] = await pool.query('SELECT zone_id FROM zone WHERE zone_code = ? OR zone_id = ? LIMIT 1', [
      bridge.zone,
      bridge.zone,
    ])
    const zoneId = Number(zoneRows[0]?.zone_id || 0)

    await ensureInspectionSeasonColumns()
    const [tplRows] = await pool.query('SELECT * FROM bridge_inspection LIMIT 1')
    const tpl = tplRows[0] || {}
    delete tpl.bridge_inspection_id

    const payload = {
      ...tpl,
      bridge_id: bridgeId,
      state_id: stateId || tpl.state_id || 0,
      zone_id: zoneId || tpl.zone_id || 0,
      design_discharge_in_cumecs:
        bridge.design_discharge_in_cumecs != null
          ? String(bridge.design_discharge_in_cumecs)
          : tpl.design_discharge_in_cumecs || '',
      bmc_inspection_status: 'No',
      bmc_user: 0,
      remark: sched.comment || '',
      status: 'Confirmed',
      created_by: req.user?.uid || 0,
      updated_by: req.user?.uid || 0,
      created_on: new Date(),
      upadted_on: new Date(),
      inspecion_type: 'Adhoc Inspecion Date',
    }
    resetInspectionSectionFlags(payload)
    blankBoqFields(payload)

    const [metaRows] = await pool.query(
      `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_DEFAULT, DATA_TYPE, COLUMN_TYPE
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bridge_inspection'`,
    )
    for (const c of metaRows) {
      const key = c.COLUMN_NAME
      if (key === 'bridge_inspection_id') continue
      if (payload[key] !== undefined && payload[key] !== null) continue
      const nullable = c.IS_NULLABLE === 'YES'
      const hasDefault = c.COLUMN_DEFAULT !== null
      if (!nullable && !hasDefault) {
        if (String(c.DATA_TYPE).toLowerCase() === 'enum' && typeof c.COLUMN_TYPE === 'string') {
          const m = c.COLUMN_TYPE.match(/enum\((.*)\)/i)
          const first = m?.[1]?.split(',')?.[0]?.trim()?.replace(/^'+|'+$/g, '')
          payload[key] = first || 'No'
        } else {
          payload[key] = fallbackValueForDataType(c.DATA_TYPE)
        }
      }
    }

    const cols = Object.keys(payload).filter((k) => payload[k] !== undefined)
    const vals = cols.map((k) => payload[k])
    const qCols = cols.map((c) => `\`${c}\``)
    const [ins] = await pool.query(
      `INSERT INTO bridge_inspection (${qCols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      vals,
    )

    await pool.query(
      `UPDATE schedule_adhoc_inspecion
       SET status = 'InActive', updated_by = ?, updated_on = CURDATE()
       WHERE adhoc_inspecion_id = ?`,
      [req.user?.uid || 0, adhocId],
    )

    res.status(201).json({ success: true, bridge_inspection_id: ins.insertId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ message: e.message })
  }
})

function bridgeImageBasename(name) {
  const s = String(name || '').trim().replace(/\\/g, '/')
  const parts = s.split('/').filter(Boolean)
  return parts[parts.length - 1] || s
}

function parseBridgeImagesList(raw) {
  if (!raw) return []
  try {
    const parsed = Array.isArray(raw) ? raw : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return String(raw)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  }
}

async function bridgeImageFileExists(bridgeId, imageName) {
  const base = bridgeImageBasename(imageName)
  if (!base || base === '.gitkeep') return false
  const filePath = path.join(uploadRoot, 'bridge_images', String(bridgeId), base)
  try {
    const stat = fs.statSync(filePath)
    if (stat.isFile() && stat.size > 0) return true
  } catch {
    /* try bucket */
  }
  if (!isStorageEnabled()) return false
  return objectExists(`upload/bridge_images/${bridgeId}/${base}`)
}

async function filterExistingBridgeImages(bridgeId, list) {
  const out = []
  for (const item of list) {
    if (await bridgeImageFileExists(bridgeId, item)) out.push(item)
  }
  return out
}

router.post('/bridge/update_images/:bridgeId', optionalAuth, upload.any(), async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    const files = req.files || []
    if (!files.length) return res.status(400).json({ message: 'No images uploaded' })
    const [rows] = await pool.query('SELECT bridge_images FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    let existing = []
    const raw = rows[0]?.bridge_images
    if (raw) {
      try {
        existing = Array.isArray(raw) ? raw : JSON.parse(raw)
      } catch {
        existing = String(raw).split(',').map((x) => x.trim()).filter(Boolean)
      }
    }
    const added = files.map((f) => f.filename)
    const merged = [...existing, ...added]
    const mirror = await mirrorUploadRelPaths(
      added.map((name) => `upload/bridge_images/${bridgeId}/${name}`),
      uploadRoot
    )
    if (isStorageEnabled() && mirror.ok === 0 && added.length > 0) {
      console.error('[upload] S3 mirror failed for bridge_images', bridgeId)
      return res.status(503).json({
        success: false,
        message:
          'Image could not be saved to cloud storage. Verify AWS bucket credentials on the server, then try again.',
      })
    }
    await pool.query('UPDATE bridge SET bridge_images = ?, updated_by = ?, updated_on = CURDATE() WHERE bridge_id = ?', [
      merged.join(','),
      req.user?.uid || 0,
      bridgeId,
    ])
    res.json({ success: true, files: added })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.get('/upload/bridge_images/:bridgeId/:filename', async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    const filename = bridgeImageBasename(req.params.filename)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0 || !filename) {
      return res.status(400).json({ message: 'Invalid image path' })
    }
    const filePath = path.join(uploadRoot, 'bridge_images', String(bridgeId), filename)
    if (fs.existsSync(filePath)) {
      return res.sendFile(filePath)
    }
    const s3Key = `upload/bridge_images/${bridgeId}/${filename}`
    if (await redirectToBucketObject(res, s3Key)) return
    if (await pipeBucketObjectToResponse(res, s3Key)) return
    return res.status(404).json({ message: 'Image not found' })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

router.get('/upload/bridge_images/:bridgeId', async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId)
    if (!Number.isInteger(bridgeId) || bridgeId <= 0) {
      return res.status(400).json({ message: 'Invalid bridgeId' })
    }
    const [rows] = await pool.query('SELECT bridge_images FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const list = parseBridgeImagesList(rows[0]?.bridge_images)
    const existing = await filterExistingBridgeImages(bridgeId, list)
    if (existing.length !== list.length) {
      const cleaned = existing.map((item) => bridgeImageBasename(item)).filter(Boolean).join(',')
      await pool.query(
        'UPDATE bridge SET bridge_images = ?, updated_on = CURDATE() WHERE bridge_id = ?',
        [cleaned, bridgeId]
      )
    }
    res.json(existing)
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})
router.post('/bridge/delete_image', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.body?.bridge_id)
    const imageName = String(req.body?.image_name || '').trim()
    if (!bridgeId || !imageName) return res.status(400).json({ success: false, message: 'Invalid parameters' })
    const targetBase = bridgeImageBasename(imageName)
    const [rows] = await pool.query('SELECT bridge_images FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    let list = []
    const raw = rows[0]?.bridge_images
    if (raw) {
      try {
        list = Array.isArray(raw) ? raw : JSON.parse(raw)
      } catch {
        list = String(raw).split(',').map((x) => x.trim()).filter(Boolean)
      }
    }
    const updated = list.filter((x) => bridgeImageBasename(x) !== targetBase)
    await pool.query('UPDATE bridge SET bridge_images = ?, updated_by = ?, updated_on = CURDATE() WHERE bridge_id = ?', [
      updated.join(','),
      req.user?.uid || 0,
      bridgeId,
    ])
    const filePath = path.join(uploadRoot, 'bridge_images', String(bridgeId), targetBase)
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})
router.post('/bridge/delete_images', optionalAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.body?.bridge_id)
    const imageNames = Array.isArray(req.body?.image_names) ? req.body.image_names : []
    const targets = [...new Set(imageNames.map((n) => bridgeImageBasename(n)).filter(Boolean))]
    if (!bridgeId || !targets.length) return res.status(400).json({ success: false, message: 'Invalid parameters' })
    const [rows] = await pool.query('SELECT bridge_images FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    let list = []
    const raw = rows[0]?.bridge_images
    if (raw) {
      try {
        list = Array.isArray(raw) ? raw : JSON.parse(raw)
      } catch {
        list = String(raw).split(',').map((x) => x.trim()).filter(Boolean)
      }
    }
    const targetSet = new Set(targets)
    const updated = list.filter((x) => !targetSet.has(bridgeImageBasename(x)))
    await pool.query('UPDATE bridge SET bridge_images = ?, updated_by = ?, updated_on = CURDATE() WHERE bridge_id = ?', [
      updated.join(','),
      req.user?.uid || 0,
      bridgeId,
    ])
    for (const baseName of targets) {
      const filePath = path.join(uploadRoot, 'bridge_images', String(bridgeId), baseName)
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    }
    res.json({ success: true, deleted: targets.length })
  } catch (e) {
    res.status(500).json({ success: false, message: e.message })
  }
})

for (const step of [
  'structure_data', 'general_data', 'approaches_data', 'protection_works', 'foundation', 'substructure',
  'bearing_pedestal', 'superstructure', 'expansion_joint', 'wearing_coat', 'handrails',
]) {
  const bridgeFlagCol =
    step === 'structure_data'
      ? 'structure_data_bridge'
      : step === 'general_data'
        ? 'general_bridge'
        : step === 'approaches_data'
          ? 'approaches_bridge'
          : step === 'protection_works'
            ? 'protection_works_bridge'
            : step === 'foundation'
              ? 'foundation_bridge'
              : step === 'substructure'
                ? 'substructure_bridge'
                : step === 'bearing_pedestal'
                  ? 'bearing_and_pedistal_bridge'
                  : step === 'superstructure'
                    ? 'superstructure_bridge'
                    : step === 'expansion_joint'
                      ? 'expansion_joint_bridge'
                      : step === 'wearing_coat'
                        ? 'wearing_coat_bridge'
                        : 'handrails_parapets_crash_barriers_bridge'

  router.get(`/bridge/${step}/:bridgeId`, async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      if (!Number.isFinite(bridgeId) || bridgeId <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid bridge id' })
      }
      const cfg = STEP_TABLE_MAP[step]
      if (step === 'expansion_joint') {
        const templates = await fetchBridgeExpansionTemplates(pool, bridgeId)
        if (templates.length) {
          return res.json(templates)
        }
        const [rows] = await pool.query(
          `SELECT * FROM ${cfg.table} WHERE bridge_id = ? ORDER BY ${cfg.pk} ASC`,
          [bridgeId]
        )
        return res.json(rows)
      }
      const [rows] = await pool.query(
        `SELECT * FROM ${cfg.table} WHERE bridge_id = ? ORDER BY ${cfg.pk} DESC LIMIT 1`,
        [bridgeId]
      )
      if (rows[0]) return res.json(rows[0])
      // On this schema, bridge step columns are enum Yes/No flags.
      // If no step-row exists yet, return null.
      return res.json(null)
    } catch (e) {
      res.status(500).json({ message: e.message })
    }
  })
  router.post(`/bridge/${step}/:bridgeId`, optionalAuth, async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      if (!Number.isFinite(bridgeId) || bridgeId <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid bridge id' })
      }

      const cfg = STEP_TABLE_MAP[step]
      const dataObj = normalizeStepBody(req.body || {})
      if (step === 'structure_data') await ensureStructureNaColumns()
      const [metaRows] = await pool.query(
        `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, EXTRA
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [cfg.table]
      )
      const allowed = new Set(metaRows.map((x) => x.COLUMN_NAME))
      const statusMeta = metaRows.find((r) => r.COLUMN_NAME === 'status') || null
      const patch = Object.fromEntries(Object.entries(dataObj).filter(([k]) => allowed.has(k)))
      // Always bind rows to the bridge id in the URL — never trust bridge_id from the body.
      delete patch.bridge_id
      if (step === 'structure_data') coerceStructureDataBridgePatch(patch, allowed)
      if (allowed.has('updated_by')) patch.updated_by = req.user?.uid || 0
      if (allowed.has('updated_on')) patch.updated_on = new Date()

      const [existingByBridge] = await pool.query(
        `SELECT ${cfg.pk} AS step_id FROM ${cfg.table} WHERE bridge_id = ? ORDER BY ${cfg.pk} DESC LIMIT 1`,
        [bridgeId]
      )
      const stepId = Number(existingByBridge[0]?.step_id || 0)

      // Step 16 requirement:
      // Save each expansion joint entry as a NEW row for the same bridge_id
      // and store selected value in type_a1 column only.
      if (step === 'expansion_joint') {
        const rowsFromBody = Array.isArray(dataObj.expansion_rows) ? dataObj.expansion_rows : null
        const incomingRows = (
          rowsFromBody && rowsFromBody.length
            ? rowsFromBody
            : [dataObj.type_a1 ? { type_a1: dataObj.type_a1 } : null, dataObj.type_a2 ? { type_a1: dataObj.type_a2 } : null]
        )
          .filter(Boolean)
          .map((r, index) => ({
            id: Number(r?.expansion_joint_bridge_id || r?.id || 0) || null,
            type: String(r?.type_a1 || r?.type || r?.expansion_type || '').trim(),
            name:
              String(r?.expansion_name || r?.name || '').trim() ||
              `Type of expansion joint ${index + 1}`,
          }))
          .filter((r) => r.type && String(r.type).trim().toUpperCase() !== 'NA')

        const [existingRows] = await pool.query(
          `SELECT ${cfg.pk} AS row_id FROM ${cfg.table} WHERE bridge_id = ?`,
          [bridgeId]
        )
        const existingIdSet = new Set(existingRows.map((r) => Number(r.row_id)).filter(Boolean))

        if (!incomingRows.length) {
          const toDelete = [...existingIdSet]
          if (toDelete.length) {
            await pool.query(
              `DELETE FROM ${cfg.table} WHERE bridge_id = ? AND ${cfg.pk} IN (${toDelete.map(() => '?').join(', ')})`,
              [bridgeId, ...toDelete]
            )
          }

          await markBridgeStepYes(pool, bridgeId, bridgeFlagCol, req.user?.uid || 0)

          await replaceExpansionJointBridgeItems(pool, bridgeId, [], req.user?.uid || 0)

          return res.json({
            success: true,
            ids: [],
            created: false,
            count: 0,
            bridge_id: bridgeId,
            no_expansion_joints: true,
          })
        }

        // Default status value based on enum definition in target table.
        const statusMeta = metaRows.find((r) => r.COLUMN_NAME === 'status') || null
        let defaultStatus = 'Pending'
        if (statusMeta?.DATA_TYPE === 'enum' && typeof statusMeta.COLUMN_TYPE === 'string') {
          const ct = statusMeta.COLUMN_TYPE
          if (ct.includes("'Active'")) defaultStatus = 'Active'
          else if (ct.includes("'Pending'")) defaultStatus = 'Pending'
        }

        const keptIds = []

        for (const item of incomingRows) {
          if (item.id && existingIdSet.has(item.id)) {
            const updates = []
            const vals = []
            if (allowed.has('type_a1')) {
              updates.push('type_a1 = ?')
              vals.push(item.type)
            }
            if (allowed.has('type_a2')) {
              updates.push('type_a2 = ?')
              vals.push('')
            }
            if (allowed.has('updated_by')) {
              updates.push('updated_by = ?')
              vals.push(req.user?.uid || 0)
            }
            if (allowed.has('updated_on')) {
              updates.push('updated_on = ?')
              vals.push(new Date())
            }
            if (updates.length) {
              vals.push(item.id, bridgeId)
              await pool.query(
                `UPDATE ${cfg.table} SET ${updates.join(', ')} WHERE ${cfg.pk} = ? AND bridge_id = ?`,
                vals
              )
            }
            keptIds.push(item.id)
            continue
          }

          const payload = {}
          if (allowed.has('bridge_id')) payload.bridge_id = bridgeId
          if (allowed.has('type_a1')) payload.type_a1 = item.type
          if (allowed.has('type_a2')) payload.type_a2 = ''
          if (allowed.has('status')) payload.status = defaultStatus
          if (allowed.has('updated_by')) payload.updated_by = req.user?.uid || 0
          if (allowed.has('updated_on')) payload.updated_on = new Date()
          if (allowed.has('created_by')) payload.created_by = req.user?.uid || 0
          if (allowed.has('created_on')) payload.created_on = new Date()

          const pkMeta = metaRows.find((r) => r.COLUMN_NAME === cfg.pk) || null
          const isAutoPk = String(pkMeta?.EXTRA || '').toLowerCase().includes('auto_increment')
          if (!isAutoPk && payload[cfg.pk] == null) {
            const [nextRows] = await pool.query(
              `SELECT COALESCE(MAX(${cfg.pk}), 0) + 1 AS next_id FROM ${cfg.table}`
            )
            payload[cfg.pk] = Number(nextRows?.[0]?.next_id || 1)
          }

          const cols = Object.keys(payload)
          const vals = cols.map((k) => payload[k])
          const [ins] = await pool.query(
            `INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
            vals
          )
          keptIds.push(Number(ins.insertId || payload[cfg.pk] || 0))
        }

        const toDelete = [...existingIdSet].filter((id) => !keptIds.includes(id))
        if (toDelete.length) {
          await pool.query(
            `DELETE FROM ${cfg.table} WHERE bridge_id = ? AND ${cfg.pk} IN (${toDelete.map(() => '?').join(', ')})`,
            [bridgeId, ...toDelete]
          )
        }

        // Ensure every saved row uses the same bridge_id (repair legacy bad rows).
        if (keptIds.length) {
          await pool.query(
            `UPDATE ${cfg.table} SET bridge_id = ? WHERE ${cfg.pk} IN (${keptIds.map(() => '?').join(', ')})`,
            [bridgeId, ...keptIds]
          )
        }

        await markBridgeStepYes(pool, bridgeId, bridgeFlagCol, req.user?.uid || 0)

        await replaceExpansionJointBridgeItems(
          pool,
          bridgeId,
          incomingRows.map((item, index) => ({
            expansion_name: item.name || `Type of expansion joint ${index + 1}`,
            expansion_type: item.type,
            default_condition: 'Good',
            display_order: index + 1,
          })),
          req.user?.uid || 0
        )

        return res.json({ success: true, ids: keptIds, created: true, count: keptIds.length, bridge_id: bridgeId })
      }

      if (stepId > 0) {
        const keys = Object.keys(patch)
        if (keys.length) {
          const setClause = keys.map((k) => `${k} = ?`).join(', ')
          await pool.query(`UPDATE ${cfg.table} SET ${setClause} WHERE ${cfg.pk} = ?`, [
            ...keys.map((k) => patch[k]),
            stepId,
          ])
        }
        await markBridgeStepYes(pool, bridgeId, bridgeFlagCol, req.user?.uid || 0)
        return res.json({ success: true, id: stepId, updated: true })
      }

      // Bootstrap from an existing row to satisfy strict NOT NULL legacy schema.
      const [tplRows] = await pool.query(`SELECT * FROM ${cfg.table} LIMIT 1`)
      const tpl = tplRows[0] || {}
      delete tpl[cfg.pk]
      delete tpl.bridge_id
      // Default status must match each table's enum.
      // Many *_bridge tables in dump use enum('Active','In-Active') while others use enum('Pending','Completed').
      let defaultStatus = 'Pending'
      if (statusMeta?.DATA_TYPE === 'enum' && typeof statusMeta.COLUMN_TYPE === 'string') {
        const ct = statusMeta.COLUMN_TYPE // e.g. "enum('Active','In-Active')"
        if (ct.includes("'Active'")) defaultStatus = 'Active'
        else if (ct.includes("'Pending'")) defaultStatus = 'Pending'
        else {
          // Fallback to first enum value if we can parse it.
          const m = ct.match(/enum\((.*)\)/i)
          if (m?.[1]) {
            const first = m[1].split(',')[0]?.trim()?.replace(/^'+|'+$/g, '')
            if (first) defaultStatus = first
          }
        }
      }

      const payload = { ...tpl, ...patch, bridge_id: bridgeId }
      if (allowed.has('status') && (payload.status == null || payload.status === '')) payload.status = defaultStatus
      if (allowed.has('updated_by')) payload.updated_by = req.user?.uid || 0
      if (allowed.has('updated_on')) payload.updated_on = new Date()
      if (allowed.has('created_by') && payload.created_by == null) payload.created_by = req.user?.uid || 0
      if (allowed.has('created_on') && !payload.created_on) payload.created_on = new Date()

      // Legacy step tables in some deployments don't auto-increment PK.
      const pkMeta = metaRows.find((r) => r.COLUMN_NAME === cfg.pk) || null
      const isAutoPk = String(pkMeta?.EXTRA || '').toLowerCase().includes('auto_increment')
      if (!isAutoPk && payload[cfg.pk] == null) {
        const [nextRows] = await pool.query(
          `SELECT COALESCE(MAX(${cfg.pk}), 0) + 1 AS next_id FROM ${cfg.table}`
        )
        payload[cfg.pk] = Number(nextRows?.[0]?.next_id || 1)
      }

      const cols = Object.keys(payload).filter((k) => k !== cfg.pk || payload[cfg.pk] != null)
      const vals = cols.map((k) => payload[k])
      const [ins] = await pool.query(
        `INSERT INTO ${cfg.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        vals
      )
      // Mark inventory step Yes + recompute form_filled.
      await markBridgeStepYes(pool, bridgeId, bridgeFlagCol, req.user?.uid || 0)
      res.json({ success: true, id: ins.insertId, created: true })
    } catch (e) {
      res.status(500).json({ message: e.message })
    }
  })
}

/** Child rows for Step 13: piers linked to substructure_bridge (substructure_piers_bridge). */
;(function mountSubstructurePiersBridgeRoutes() {
  router.get('/bridge/substructure_piers/:bridgeId', async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      if (!bridgeId) return res.status(400).json({ success: false, message: 'Invalid bridge id' })
      const [rows] = await pool.query(
        `SELECT * FROM substructure_piers_bridge WHERE bridge_id = ? ORDER BY p_id ASC`,
        [bridgeId]
      )
      res.json({ success: true, data: rows })
    } catch (e) {
      const msg = String(e.message || '')
      if (msg.includes('doesn\'t exist') || msg.includes("doesn't exist")) {
        return res.json({ success: true, data: [] })
      }
      console.error(e)
      res.status(500).json({ success: false, message: e.message })
    }
  })

  router.post('/bridge/substructure_piers/:bridgeId', optionalAuth, async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      if (!bridgeId) return res.status(400).json({ success: false, message: 'Invalid bridge id' })
      const uid = req.user?.uid || 0
      const body = req.body || {}
      const type = String(body.type || '').trim()
      const substructure_material = String(body.substructure_material || '').trim()
      const max_depth = String(
        body.max_depth_of_abutment_foundation || body.max_depth_abutment || ''
      ).trim()
      const piler_name = String(body.piler_name || body.pier_name || '').trim()

      if (!type || !substructure_material || !max_depth || !piler_name) {
        return res.status(400).json({
          success: false,
          message: 'Type, substructure material, maximum depth of abutment, and pier name are required.',
        })
      }

      const [subRows] = await pool.query(
        `SELECT substructure_bridge_id FROM substructure_bridge WHERE bridge_id = ? ORDER BY substructure_bridge_id DESC LIMIT 1`,
        [bridgeId]
      )
      const substructure_bridge_id = Number(subRows[0]?.substructure_bridge_id || 0)
      if (!substructure_bridge_id) {
        return res.status(400).json({
          success: false,
          message:
            'Save the main Substructure data (abutments A1/A2) first, then add piers.',
        })
      }

      const condition = String(body.condition || 'NA').trim() || 'NA'
      const efficiency = String(body.efficiency_of_drainage || 'NA').trim() || 'NA'

      const [nextRows] = await pool.query(
        `SELECT COALESCE(MAX(p_id), 0) + 1 AS next_id FROM substructure_piers_bridge`
      )
      const p_id = Number(nextRows?.[0]?.next_id || 1)

      await pool.query(
        `INSERT INTO substructure_piers_bridge (
          p_id, substructure_bridge_id, bridge_id, type, substructure_material,
          \`condition\`, efficiency_of_drainage, max_depth_of_abutment_foundation, piler_name,
          status, created_by, created_on, updated_by, updated_on
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, CURDATE(), ?, CURDATE())`,
        [
          p_id,
          substructure_bridge_id,
          bridgeId,
          type,
          substructure_material,
          condition,
          efficiency,
          max_depth,
          piler_name,
          uid,
          uid,
        ]
      )
      res.json({ success: true, p_id })
    } catch (e) {
      console.error(e)
      res.status(500).json({ success: false, message: e.message })
    }
  })

  router.put('/bridge/substructure_piers/:bridgeId/:pId', optionalAuth, async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      const pId = Number(req.params.pId || 0)
      if (!bridgeId || !pId) {
        return res.status(400).json({ success: false, message: 'Invalid bridge id or pier id' })
      }
      const body = req.body || {}
      const type = String(body.type || '').trim()
      const substructure_material = String(body.substructure_material || '').trim()
      const max_depth = String(body.max_depth_of_abutment_foundation || '').trim()
      const piler_name = String(body.piler_name || '').trim()
      const [r] = await pool.query(
        `UPDATE substructure_piers_bridge
         SET type=?, substructure_material=?, max_depth_of_abutment_foundation=?, piler_name=?, updated_on=CURDATE()
         WHERE bridge_id=? AND p_id=?`,
        [type, substructure_material, max_depth, piler_name, bridgeId, pId]
      )
      res.json({ success: true, updated: Number(r.affectedRows || 0) })
    } catch (e) {
      console.error(e)
      res.status(500).json({ success: false, message: e.message })
    }
  })

  router.delete('/bridge/substructure_piers/:bridgeId/:pId', optionalAuth, async (req, res) => {
    try {
      const bridgeId = Number(req.params.bridgeId || 0)
      const pId = Number(req.params.pId || 0)
      if (!bridgeId || !pId) {
        return res.status(400).json({ success: false, message: 'Invalid bridge id or pier id' })
      }
      const [r] = await pool.query(
        `DELETE FROM substructure_piers_bridge WHERE bridge_id = ? AND p_id = ?`,
        [bridgeId, pId]
      )
      res.json({ success: true, deleted: Number(r.affectedRows || 0) })
    } catch (e) {
      console.error(e)
      res.status(500).json({ success: false, message: e.message })
    }
  })
})()

router.post('/boq/export/:bridgeId', requireAuth, async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridge id' })
    const payload = req.body && typeof req.body === 'object' ? req.body : {}
    payload.identity =
      payload.identity ||
      payload.bridge?.bridge_identity_no ||
      `Bridge_${bridgeId}`
    const buf = await buildBoqExcelBuffer(payload)
    const identity = String(payload.identity || `Bridge_${bridgeId}`).replace(/[^\w\-]+/g, '_')
    const filename = `BOQ_${identity}_${new Date().toISOString().split('T')[0]}.xlsx`
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    return res.send(buf)
  } catch (e) {
    console.error('BOQ excel export:', e)
    res.status(500).json({ message: e.message || 'Failed to export Excel' })
  }
})

router.get('/boq/export/:bridgeId', async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridge id' })

    const [bridgeRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bridgeRows[0]
    if (!bridge) return res.status(404).json({ message: 'Bridge not found' })

    // Prefer last approved inspection for this bridge (PHP parity)
    const [insRows] = await pool.query(
      `SELECT bridge_inspection_id, status, created_on
       FROM bridge_inspection
       WHERE bridge_id = ?
       ORDER BY (status = 'Approved') DESC, created_on DESC
       LIMIT 1`,
      [bridgeId]
    )
    const inspection = insRows[0]
    if (!inspection?.bridge_inspection_id) {
      return res.status(404).json({ message: 'No inspection found for this bridge' })
    }
    const inspectionId = Number(inspection.bridge_inspection_id)

    const notationMap = {
      Bulging: 'BG',
      'Map Crack/Crazing': 'CRA',
      'Map Crack': 'CRA',
      Crazing: 'CRA',
      'Crack along main reinforcement': 'RC',
      'Crack perpendicular to main Reinforcement': 'RP',
      'Crack perpendicular to main reinforcement': 'RP',
      'Minor Crack': 'MC',
      'Wide Crack': 'WC',
      Spalling: 'SPL',
      'Delaminated Section': 'DL',
      Delamination: 'DL',
      Honeycombing: 'HC',
      Tilt: 'TL',
      'Steel Corroded': 'SC',
      'Steel Exposed': 'SE',
      'Exposed Reinforcement': 'SE',
      'Seepage Evident': 'SPE',
      'Seepage Marks': 'SPM',
      Scaling: 'SL',
      'Sag in Girder': 'SG/(G)',
      'Sag in Slab': 'SG/(S)',
      Efflorescence: 'EFF',
      Settlement: 'STL',
      'Hollow Section': 'HS',
      'Vegetation Growth': 'VEG',
      'Vegetation growth': 'VEG',
      'Pedestal Damage': 'PD',
      'Hollow Pocket': 'HP',
      'No Distress': 'ND',
      'No_distress': 'ND',
      'Good in condition': 'GC',
      'Good in Condition': 'GC',
    }
    const normalizeNotationKey = (value) =>
      String(value || '')
        .trim()
        .toLowerCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
    const notationLookup = new Map(
      Object.entries(notationMap).map(([k, v]) => [normalizeNotationKey(k), v]),
    )
    const toNotation = (obs) => {
      const key = String(obs || '').trim()
      if (!key) return '-'
      return notationLookup.get(normalizeNotationKey(key)) || key
    }

    await ensureBridgeInspectionDistressColumns(pool)
    const [allDistress] = await pool.query(
      `SELECT *
       FROM bridge_inspection_distress
       WHERE bridge_inspection_id = ?
         AND (status IS NULL OR status = '' OR LOWER(status) = 'active')
       ORDER BY id ASC`,
      [inspectionId]
    )
    const nonStructural = (allDistress || []).filter((r) => isBoqNonStructuralTableType(r?.table_type))
    const structural = (allDistress || []).filter((r) => !isBoqNonStructuralTableType(r?.table_type))

    let manual = []
    try {
      const [m] = await pool.query(
        `SELECT *
         FROM manual_distress
         WHERE bridge_inspection_id = ?
         ORDER BY id ASC`,
        [inspectionId]
      )
      manual = m || []
    } catch {
      manual = []
    }

    const wb = new ExcelJS.Workbook()
    wb.creator = 'BMS'
    wb.created = new Date()

    const ws = wb.addWorksheet('BOQ Data')

    // Header row (PHP parity)
    const headers = [
      'Element Name',
      'Notation',
      'Observation',
      'Location of Distress',
      'Fig. No.',
      'Units',
      'L (M)',
      'B (M)',
      'D (M)',
      'Area of Repair',
      'Repair Methodology',
      'No',
      'L',
      'W',
      'D',
      'Qty',
    ]
    ws.addRow(headers)
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } }
    ws.views = [{ state: 'frozen', ySplit: 1 }]

    const addRow = (r) => ws.addRow(r.map((x) => (x === null || x === undefined ? '' : x)))

    const unitAndArea = (len, wid, dep, forceNos = 0) => {
      const L = Number(len || 0)
      const B = Number(wid || 0)
      const D = Number(dep || 0)
      if (L > 0 && B === 0 && D === 0) return { unit: 'RMT', area: L }
      if (L > 0 && B > 0 && D === 0) return { unit: 'Sq.m', area: L * B }
      if (L > 0 && B > 0 && D > 0) return { unit: 'Cu.m', area: L * B * D }
      return { unit: 'Nos', area: Number(forceNos || 0) }
    }

    const locText = (x, y) => {
      const X = x != null && String(x).trim() !== '' ? String(x).trim() : ''
      const Y = y != null && String(y).trim() !== '' ? String(y).trim() : ''
      return X && Y ? `X = ${X} m | Y = ${Y} m` : ''
    }

    const findRmItemNo = (rmText) => {
      const t = String(rmText || '').trim()
      if (!t) return ''
      if (RM_MEASUREMENT_MAP[t]) return RM_MEASUREMENT_MAP[t].item_no
      const key = Object.keys(RM_MEASUREMENT_MAP).find((k) => {
        const kl = k.toLowerCase()
        const tl = t.toLowerCase()
        return kl === tl || tl.includes(kl) || kl.includes(tl)
      })
      return key ? RM_MEASUREMENT_MAP[key].item_no : ''
    }

    const boqMeasureExtras = (rm, unit, area, L, B, D, nos) => {
      const n = Number(nos || 0)
      const itemNo = findRmItemNo(rm)
      const no =
        itemNo !== '' && itemNo != null ? itemNo : unit === 'Nos' && n > 0 ? n : ''
      return [no, Number(L || 0), Number(B || 0), Number(D || 0), Number(area || 0)]
    }

    const emptySection = (label) =>
      Array.from({ length: headers.length }, (_, i) => (i === 0 ? label : ''))

    // STRUCTURAL
    for (const d of structural || []) {
      const tableType = d.table_type || d.element_name || ''
      const obs = d.distress_type || d.observation || ''
      const L = d.distress_length ?? 0
      const B = d.distress_width ?? 0
      const D = d.distress_depth ?? 0
      const nos =
        d.distress_nos != null && d.distress_nos !== ''
          ? d.distress_nos
          : tableType === 'Bearing Name'
            ? 1
            : 0
      const { unit, area } = unitAndArea(L, B, D, nos)
      addRow([
        tableType,
        toNotation(obs),
        obs,
        locText(d.distance_of_distress_x, d.distance_of_distress_y),
        '-',
        unit,
        Number(L || 0),
        Number(B || 0),
        Number(D || 0),
        Number(area || 0),
        d.repair_methodology || '-',
        ...boqMeasureExtras(d.repair_methodology, unit, area, L, B, D, nos),
      ])
    }

    // NON-STRUCTURAL
    if (nonStructural.length) {
      addRow(emptySection('NON-STRUCTURAL ELEMENTS'))
    }
    for (const n of nonStructural || []) {
      const element = n.element_type || n.table_type || 'Non Structural'
      const obs = n.distress_type || n.element_description || ''
      const L = n.distress_length ?? n.l_value ?? 0
      const B = n.distress_width ?? n.w_value ?? 0
      const D = n.distress_depth ?? n.d_value ?? 0
      const nos = n.distress_nos ?? n.nos_value ?? 0
      const { unit, area } = unitAndArea(L, B, D, nos)
      addRow([
        element,
        toNotation(obs),
        obs,
        locText(n.distance_of_distress_x, n.distance_of_distress_y) || element,
        '-',
        unit,
        Number(L || 0),
        Number(B || 0),
        Number(D || 0),
        Number(area || 0),
        n.repair_methodology || '-',
        ...boqMeasureExtras(n.repair_methodology, unit, area, L, B, D, nos),
      ])
    }

    // MANUAL DISTRESS
    if (manual.length) {
      addRow(emptySection('MANUAL DISTRESS'))
    }
    for (const m of manual || []) {
      const element = m.element_type || 'Manual'
      const obs = m.element_description || ''
      const L = m.l_value ?? 0
      const B = m.w_value ?? 0
      const D = m.d_value ?? 0
      const nos = m.nos_value ?? 0
      const { unit, area } = unitAndArea(L, B, D, nos)
      addRow([
        element,
        '-',
        obs,
        element,
        '-',
        unit,
        Number(L || 0),
        Number(B || 0),
        Number(D || 0),
        Number(area || 0),
        '-',
        ...boqMeasureExtras('', unit, area, L, B, D, nos),
      ])
    }

    // Basic styling
    ws.columns = headers.map((h, idx) => {
      const width =
        idx === 0 ? 28 :
        idx === 2 ? 34 :
        idx === 3 ? 24 :
        idx === 10 ? 28 :
        14
      return { width }
    })

    const identity = (bridge.bridge_identity_no || `Bridge_${bridgeId}`).replace(/[^\w\-]+/g, '_')
    const filename = `BOQ_${identity}_${new Date().toISOString().split('T')[0]}.xlsx`
    const buf = await wb.xlsx.writeBuffer()

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    return res.send(Buffer.from(buf))
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

function sendPlaceholderPdf(res, filename = 'report.pdf') {
  const pdf = Buffer.from(
    '%PDF-1.4\n' +
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
      '2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
      '4 0 obj<</Length 56>>stream\n' +
      'BT /F1 18 Tf 72 720 Td (BMS report placeholder PDF) Tj ET\n' +
      'endstream\n' +
      'endobj\n' +
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n' +
      'xref\n0 6\n0000000000 65535 f \n0000000010 00000 n \n0000000060 00000 n \n0000000117 00000 n \n0000000243 00000 n \n0000000349 00000 n \n' +
      'trailer<</Size 6/Root 1 0 R>>\nstartxref\n420\n%%EOF\n',
    'utf8'
  )
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(pdf)
}

function pipePdf(res, filename, build, pdfOpts = {}) {
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    ...pdfOpts,
  })
  doc.pipe(res)
  build(doc)
  doc.end()
}

// Accepts text fields plus optional structure_layout_image[] uploads (kept in memory, embedded in the PDF).
const uploadBoqPdf = multer({ limits: { fileSize: 10 * 1024 * 1024, files: 10 } }).any()

router.post('/index.php/bmc/inspection/generate_boq_pdf', uploadBoqPdf, async (req, res) => {
  const id = Number(req.body?.bridge_inspection_id || req.body?.inspection_id || 0)
  if (!id) return sendPlaceholderPdf(res, 'boq-report.pdf')
  try {
    await pool.query(
      `UPDATE bridge_inspection
       SET boq_conclusion_report = ?, boq_causes_of_distress = ?, boq_remedial_measures = ?, boq_repair_methodology = ?, upadted_on = NOW()
       WHERE bridge_inspection_id = ?`,
      [
        req.body?.conclusion_report || '',
        req.body?.causes_of_distress || '',
        req.body?.remarks || '',
        req.body?.repair_methodology || '',
        id,
      ]
    )
  } catch {
    // continue to PDF
  }

  // Preferred path: render exactly what the BOQ screen shows (sent by the client as boq_payload).
  let boqPayload = null
  try {
    boqPayload = req.body?.boq_payload ? JSON.parse(req.body.boq_payload) : null
  } catch {
    boqPayload = null
  }
  if (boqPayload && Array.isArray(boqPayload.sections)) {
    const images = (req.files || [])
      .filter((f) => /^image\/(png|jpe?g)$/i.test(f.mimetype || ''))
      .map((f) => f.buffer)
    return pipePdf(
      res,
      `boq-${id}.pdf`,
      (doc) =>
        renderBoqPdf(doc, boqPayload, {
          reportDate: req.body?.report_date || '',
          remarks: req.body?.remarks || '',
          conclusion: req.body?.conclusion_report || '',
          causes: req.body?.causes_of_distress || '',
          images,
        }),
      { size: 'A4', layout: 'landscape', margin: 24 }
    )
  }
  const [iRows] = await pool.query(
    `SELECT i.*, b.bridge_identity_no, b.chainage, b.popular_name_of_bridge, b.project_name
     FROM bridge_inspection i
     LEFT JOIN bridge b ON b.bridge_id = i.bridge_id
     WHERE i.bridge_inspection_id = ? LIMIT 1`,
    [id]
  )
  const i = iRows[0] || {}
  await ensureBridgeInspectionDistressColumns(pool)
  const [dRows] = await pool.query(
    `SELECT * FROM bridge_inspection_distress
     WHERE bridge_inspection_id = ?
       AND (status IS NULL OR status = '' OR LOWER(status) = 'active')
     ORDER BY id`,
    [id]
  )

  return pipePdf(res, `boq-${id}.pdf`, (doc) => {
    doc.fontSize(16).text('BOQ Report', { align: 'center' })
    doc.moveDown()
    doc.fontSize(10)
    doc.text(`Inspection ID: ${id}`)
    doc.text(`Bridge Identity No: ${i.bridge_identity_no || ''}`)
    doc.text(`Project: ${i.project_name || ''}`)
    doc.text(`Chainage: ${i.chainage || ''}`)
    doc.text(`Bridge Name: ${i.popular_name_of_bridge || ''}`)
    doc.moveDown()
    doc.fontSize(12).text('Distress List', { underline: true })
    doc.moveDown(0.5)
    doc.fontSize(8)

    const headers = ['Element', 'Observation', 'Location', 'L', 'W', 'D', 'Repair']
    doc.text(headers.join(' | '))
    doc.moveDown(0.25)
    doc.text('-'.repeat(110))
    doc.moveDown(0.25)

    for (const r of dRows || []) {
      const line = [
        r.element_name || r.table_type || '',
        String(r.observation || '').replace(/\s+/g, ' ').trim().slice(0, 40),
        String(r.location || '').replace(/\s+/g, ' ').trim().slice(0, 25),
        r.distress_length ?? '',
        r.distress_width ?? '',
        r.distress_depth ?? '',
        String(r.repair_methodology || '').replace(/\s+/g, ' ').trim().slice(0, 25),
      ]
      doc.text(line.join(' | '))
    }

    doc.moveDown()
    doc.fontSize(10).text('Conclusion / Remarks', { underline: true })
    doc.moveDown(0.25)
    doc.fontSize(9).text(i.boq_conclusion_report || req.body?.conclusion_report || '')
    doc.moveDown()
    doc.fontSize(10).text('Causes of Distress', { underline: true })
    doc.moveDown(0.25)
    doc.fontSize(9).text(i.boq_causes_of_distress || req.body?.causes_of_distress || '')
    doc.moveDown()
    doc.fontSize(10).text('Remedial Measures', { underline: true })
    doc.moveDown(0.25)
    doc.fontSize(9).text(i.boq_remedial_measures || req.body?.remarks || '')
  })
})

router.get('/index.php/bmc/bridge/export_pdf/:bridgeId', async (req, res) => {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridge id' })

    const [bRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bRows[0]
    if (!bridge) return res.status(404).json({ message: 'Not found' })

    // Load each step table (latest row for this bridge_id)
    const steps = [
      { key: 'structure_data_bridge', table: 'structure_data_bridge', pk: 'structure_data_bridge_id' },
      { key: 'general_bridge', table: 'general_bridge', pk: 'general_id' },
      { key: 'approaches_bridge', table: 'approaches_bridge', pk: 'approaches_bridge_id' },
      { key: 'protection_works_bridge', table: 'protection_works_bridge', pk: 'protection_works_bridge_id' },
      { key: 'foundation_bridge', table: 'foundation_bridge', pk: 'foundation_bridge_id' },
      { key: 'substructure_bridge', table: 'substructure_bridge', pk: 'substructure_bridge_id' },
      { key: 'bearing_and_pedistal_bridge', table: 'bearing_and_pedistal_bridge', pk: 'bearing_and_pedistal_bridge_id' },
      { key: 'superstructure_bridge', table: 'superstructure_bridge', pk: 'superstructure_bridge_id' },
      { key: 'expansion_joint_bridge', table: 'expansion_joint_bridge', pk: 'expansion_joint_bridge_id' },
      { key: 'wearing_coat_bridge', table: 'wearing_coat_bridge', pk: 'wearing_coat_bridge_id' },
      {
        key: 'handrails_parapets_crash_barriers_bridge',
        table: 'handrails_parapets_crash_barriers_bridge',
        pk: 'handrails_parapets_crash_barriers_bridge_id',
      },
    ]

    const stepData = {}
    for (const s of steps) {
      try {
        const [rows] = await pool.query(
          `SELECT * FROM \`${s.table}\` WHERE bridge_id = ? ORDER BY \`${s.pk}\` DESC LIMIT 1`,
          [bridgeId]
        )
        stepData[s.key] = rows[0] || null
      } catch {
        stepData[s.key] = null
      }
    }

    return pipePdf(res, `bridge-${bridgeId}.pdf`, (doc) => {
      doc.fontSize(16).text('Bridge Report', { align: 'center' })
      doc.moveDown()
      doc.fontSize(10)
      doc.text(`Bridge ID: ${bridge.bridge_id}`)
      doc.text(`Bridge Identity No: ${bridge.bridge_identity_no || ''}`)
      doc.text(`Project Name: ${bridge.project_name || ''}`)
      doc.text(`State: ${bridge.state_id ?? ''} | Zone: ${bridge.zone ?? ''}`)
      doc.text(`Road Type: ${bridge.road_type || ''} | Highway No: ${bridge.highway_no || ''}`)
      doc.text(`Chainage: ${bridge.chainage || ''}`)
      doc.moveDown()

      const writeSection = (title, obj) => {
        doc.fontSize(12).text(title, { underline: true })
        doc.moveDown(0.25)
        doc.fontSize(8)
        if (!obj) {
          doc.text('No data.')
          doc.moveDown()
          return
        }
        const keys = Object.keys(obj).filter((k) => !['created_on', 'updated_on', 'created_by', 'updated_by'].includes(k))
        for (const k of keys) {
          const v = obj[k]
          if (v === null || v === undefined || v === '') continue
          doc.text(`${k}: ${String(v)}`)
        }
        doc.moveDown()
      }

      writeSection('Step 1: Bridge', bridge)
      writeSection('Step 8: Structure Data', stepData.structure_data_bridge)
      writeSection('Step 9: General', stepData.general_bridge)
      writeSection('Step 10: Approaches', stepData.approaches_bridge)
      writeSection('Step 11: Protection Works', stepData.protection_works_bridge)
      writeSection('Step 12: Foundation', stepData.foundation_bridge)
      writeSection('Step 13: Substructure', stepData.substructure_bridge)
      writeSection('Step 14: Bearing & Pedestal', stepData.bearing_and_pedistal_bridge)
      writeSection('Step 15: Superstructure', stepData.superstructure_bridge)
      writeSection('Step 16: Expansion Joint', stepData.expansion_joint_bridge)
      writeSection('Step 17: Wearing Coat', stepData.wearing_coat_bridge)
      writeSection('Step 18: Handrails/Parapets/Crash Barriers', stepData.handrails_parapets_crash_barriers_bridge)
    })
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
})

async function exportBridgeExcel(req, res) {
  try {
    const bridgeId = Number(req.params.bridgeId || 0)
    if (!bridgeId) return res.status(400).json({ message: 'Invalid bridge id' })

    const [bRows] = await pool.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
    const bridge = bRows[0]
    if (!bridge) return res.status(404).json({ message: 'Not found' })

    const steps = [
      { title: 'Step 1: Bridge', table: 'bridge', pk: 'bridge_id', key: 'bridge' },
      { title: 'Step 8: Structure Data', table: 'structure_data_bridge', pk: 'structure_data_bridge_id', key: 'structure_data_bridge' },
      { title: 'Step 9: General', table: 'general_bridge', pk: 'general_id', key: 'general_bridge' },
      { title: 'Step 10: Approaches', table: 'approaches_bridge', pk: 'approaches_bridge_id', key: 'approaches_bridge' },
      { title: 'Step 11: Protection Works', table: 'protection_works_bridge', pk: 'protection_works_bridge_id', key: 'protection_works_bridge' },
      { title: 'Step 12: Foundation', table: 'foundation_bridge', pk: 'foundation_bridge_id', key: 'foundation_bridge' },
      { title: 'Step 13: Substructure', table: 'substructure_bridge', pk: 'substructure_bridge_id', key: 'substructure_bridge' },
      { title: 'Step 14: Bearing & Pedestal', table: 'bearing_and_pedistal_bridge', pk: 'bearing_and_pedistal_bridge_id', key: 'bearing_and_pedistal_bridge' },
      { title: 'Step 15: Superstructure', table: 'superstructure_bridge', pk: 'superstructure_bridge_id', key: 'superstructure_bridge' },
      { title: 'Step 16: Expansion Joint', table: 'expansion_joint_bridge', pk: 'expansion_joint_bridge_id', key: 'expansion_joint_bridge' },
      { title: 'Step 17: Wearing Coat', table: 'wearing_coat_bridge', pk: 'wearing_coat_bridge_id', key: 'wearing_coat_bridge' },
      { title: 'Step 18: Handrails/Parapets/Crash Barriers', table: 'handrails_parapets_crash_barriers_bridge', pk: 'handrails_parapets_crash_barriers_bridge_id', key: 'handrails_parapets_crash_barriers_bridge' },
    ]

    const stepData = { bridge }
    for (const s of steps) {
      if (s.table === 'bridge') continue
      try {
        const [rows] = await pool.query(
          `SELECT * FROM \`${s.table}\` WHERE bridge_id = ? ORDER BY \`${s.pk}\` DESC LIMIT 1`,
          [bridgeId]
        )
        stepData[s.key] = rows[0] || null
      } catch {
        stepData[s.key] = null
      }
    }

    const wb = new ExcelJS.Workbook()
    wb.creator = 'BMS'
    wb.created = new Date()

    const ws = wb.addWorksheet('Bridge Report')
    ws.columns = [
      { header: 'Field', key: 'field', width: 45 },
      { header: 'Value', key: 'value', width: 80 },
    ]

    const addTitle = (text) => {
      ws.addRow([])
      const r = ws.addRow([text, ''])
      r.font = { bold: true, size: 14 }
    }

    const addSection = (title, obj) => {
      ws.addRow([])
      const r = ws.addRow([title, ''])
      r.font = { bold: true, size: 12 }
      if (!obj) {
        ws.addRow(['No data', ''])
        return
      }
      const keys = Object.keys(obj).filter((k) => !['created_on', 'updated_on', 'created_by', 'updated_by'].includes(k))
      for (const k of keys) {
        const v = obj[k]
        if (v === null || v === undefined || v === '') continue
        ws.addRow([k, String(v)])
      }
    }

    addTitle('BRIDGE DETAILED REPORT')
    addSection('Basic', {
      bridge_id: bridge.bridge_id,
      bridge_identity_no: bridge.bridge_identity_no || '',
      project_name: bridge.project_name || '',
      state_id: bridge.state_id ?? '',
      zone: bridge.zone ?? '',
      road_type: bridge.road_type || '',
      highway_no: bridge.highway_no || '',
      chainage: bridge.chainage || '',
      bridge_no: bridge.bridge_no || '',
      bridge_side: bridge.bridge_side || '',
    })

    for (const s of steps) {
      const obj = s.table === 'bridge' ? bridge : stepData[s.key]
      addSection(s.title, obj)
    }

    // Nice formatting
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]

    const buf = await wb.xlsx.writeBuffer()
    const identity = (bridge.bridge_identity_no || `Bridge_${bridgeId}`).replace(/[^\w\-]+/g, '_')
    const filename = `Bridge_Report_${identity}_${new Date().toISOString().split('T')[0]}.xlsx`

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    return res.send(Buffer.from(buf))
  } catch (e) {
    res.status(500).json({ message: e.message })
  }
}

router.get('/index.php/bmc/bridge/export_excel/:bridgeId', exportBridgeExcel)
router.get('/bmc/bridge/export_excel/:bridgeId', exportBridgeExcel)

router.post('/inspection/upload_lidar_pdf/:inspectionId', optionalAuth, upload.single('file'), async (req, res) => {
  const inspectionId = Number(req.params.inspectionId || 0)
  if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
  const f = req.file
  if (!f) return res.status(400).json({ success: false, message: 'No file' })
  const finalName = `${inspectionId}_Lidar.pdf`
  const finalPath = path.join(uploadRoot, 'download', finalName)
  try {
    fs.renameSync(f.path, finalPath)
    await mirrorUploadRelPath(`upload/download/${finalName}`, uploadRoot)
  } catch {
    // ignore
  }
  res.json({ success: true, filename: finalName })
})

router.post('/inspection/upload_sar_pdf/:inspectionId', optionalAuth, upload.single('file'), async (req, res) => {
  const inspectionId = Number(req.params.inspectionId || 0)
  if (!inspectionId) return res.status(400).json({ success: false, message: 'Invalid inspection id' })
  const f = req.file
  if (!f) return res.status(400).json({ success: false, message: 'No file' })
  const finalName = `${inspectionId}_Sar.pdf`
  const finalPath = path.join(uploadRoot, 'download', finalName)
  try {
    fs.renameSync(f.path, finalPath)
    await mirrorUploadRelPath(`upload/download/${finalName}`, uploadRoot)
  } catch {
    // ignore
  }
  res.json({ success: true, filename: finalName })
})

router.get('/api/storage/status', optionalAuth, (_req, res) => {
  res.json({ ok: true, storage: storageStatus() })
})

router.get('/api/files/presign', optionalAuth, async (req, res) => {
  try {
    const rawKey = typeof (req.query?.key ?? req.query?.path) === 'string' ? req.query.key ?? req.query.path : ''
    const key = toObjectKey(rawKey)
    if (!key) return res.status(400).json({ message: 'Missing key' })
    // Only application file areas may be presigned — never arbitrary bucket keys.
    if (key.length > 1024 || key.includes('..') || !isS3ObjectKey(key)) {
      auditLog('authz.denied', { action: 'presign', prefix: key.split('/')[0].slice(0, 40) }, req, 'warn')
      return res.status(403).json({ message: 'Forbidden' })
    }
    if (!isStorageEnabled()) {
      return res.status(503).json({ message: 'Object storage is not configured' })
    }
    if (!(await objectExists(key))) {
      return res.status(404).json({ message: 'File not found in bucket' })
    }
    const url = await getPresignedUrl(key)
    if (!url) return res.status(500).json({ message: 'Could not create presigned URL' })
    res.json({ ok: true, key, url, expiresIn: Number(process.env.PRESIGNED_URL_EXPIRY_SEC || 3600) })
  } catch (e) {
    console.error('presign error:', e.code || e.message)
    res.status(500).json({ message: 'Presign failed' })
  }
})

/** Lidar PDF — GET only; file at upload/download/{inspectionId}_Lidar.pdf (disk or bucket). */
router.get('/index.php/bmc/inspection/download_lidar_pdf/:inspectionId', async (req, res) => {
  const inspectionId = Number(req.params.inspectionId || 0)
  const finalName = `${inspectionId}_Lidar.pdf`
  const p = path.join(uploadRoot, 'download', finalName)
  const s3Key = `upload/download/${finalName}`
  if (inspectionId && fs.existsSync(p)) return res.download(p)
  if (await redirectToBucketObject(res, s3Key)) return
  sendPlaceholderPdf(res, `lidar-${req.params.inspectionId}.pdf`)
})

/** SAR PDF — GET only; file at upload/download/{inspectionId}_Sar.pdf (disk or bucket). */
router.get('/index.php/bmc/inspection/download_sar_pdf/:inspectionId', async (req, res) => {
  const inspectionId = Number(req.params.inspectionId || 0)
  const finalName = `${inspectionId}_Sar.pdf`
  const p = path.join(uploadRoot, 'download', finalName)
  const s3Key = `upload/download/${finalName}`
  if (inspectionId && fs.existsSync(p)) return res.download(p)
  if (await redirectToBucketObject(res, s3Key)) return
  sendPlaceholderPdf(res, `sar-${req.params.inspectionId}.pdf`)
})

/** Gemini calls cost money — cap per user. */
const thermalLimit = createFixedWindowRateLimit({
  name: 'thermal',
  max: Number(process.env.THERMAL_RATE_LIMIT_PER_MIN || 20),
  windowMs: 60 * 1000,
  keyFn: (req) => `u:${req.user?.uid || clientIp(req)}`,
  message: 'Too many thermal analysis requests. Please wait a minute.',
})
router.post('/thermal/generate', requireAuth, thermalLimit, thermalGenerateHandler)

/**
 * InSAR Excel index from s3://nhitbucket/upload/download/SAR EXCEL DATA/
 * ?keys=1 → unique chainage keys (for Bridge List button presence)
 * ?chainage=&project= → matching file metadata
 */
router.get('/insar/excel', optionalAuth, async (req, res) => {
  try {
    const { listSarExcelFiles, findSarExcelByChainage } = await import('../lib/sarExcelData.js')
    const chainage = String(req.query.chainage || '').trim()
    const project = String(req.query.project || req.query.projectName || '').trim()
    const structureType = String(
      req.query.structureType || req.query.structure_type || req.query.type || '',
    ).trim()
    const bridgeSide = String(req.query.side || req.query.bridge_side || '').trim()
    const keysOnly = ['1', 'true', 'yes'].includes(String(req.query.keys || '').trim().toLowerCase())
    if (chainage) {
      const file = await findSarExcelByChainage(chainage, project, structureType, bridgeSide)
      return res.json({ status: 'success', data: file })
    }
    const files = await listSarExcelFiles()
    if (keysOnly) {
      const keys = [...new Set(files.map((f) => f.chainageKey).filter(Boolean))]
      return res.json({ status: 'success', keys, count: keys.length, totalFiles: files.length })
    }
    return res.json({ status: 'success', data: files, count: files.length })
  } catch (e) {
    console.error('[insar/excel]', e)
    return res.status(500).json({ message: e.message || 'Failed to list InSAR Excel files' })
  }
})

/**
 * InSAR workbook — public read for the iframe dashboard.
 * Prefer exact S3 key (from /insar/excel find). Fallback: chainage + project + type.
 */
router.get('/insar/workbook', async (req, res) => {
  try {
    const exactKey = String(req.query.key || req.query.path || '').trim()
    const chainage = String(req.query.chainage || '').trim()
    const project = String(req.query.project || req.query.projectName || '').trim()
    const structureType = String(
      req.query.structureType || req.query.structure_type || req.query.type || '',
    ).trim()
    const bridgeSide = String(req.query.side || req.query.bridge_side || '').trim()

    const { findSarExcelByChainage, readSarExcelBuffer, SAR_EXCEL_PREFIX } = await import(
      '../lib/sarExcelData.js'
    )

    let match = null
    if (exactKey) {
      const safe = exactKey.replace(/^\/+/, '')
      const full = safe.startsWith(SAR_EXCEL_PREFIX) ? safe : `${SAR_EXCEL_PREFIX}${safe}`
      if (full.startsWith(SAR_EXCEL_PREFIX) && !full.includes('..')) {
        match = {
          key: full,
          file: full.split('/').pop() || 'insar.xlsx',
          chainageKey: chainage,
        }
      }
    }
    if (!match?.key) {
      if (!chainage) {
        return res.status(400).json({
          success: false,
          message: 'key or chainage is required for InSAR Excel workbook.',
          reason: 'missing_chainage',
        })
      }
      match = await findSarExcelByChainage(chainage, project, structureType, bridgeSide)
    }
    if (!match?.key) {
      return res.status(404).json({
        success: false,
        message: `No InSAR Excel found in SAR EXCEL DATA for chainage ${chainage}.`,
        reason: 's3_missing',
      })
    }
    const buf = await readSarExcelBuffer(match)
    if (!buf?.length) {
      return res.status(404).json({
        success: false,
        message: `InSAR Excel object empty or unreadable: ${match.key}`,
        reason: 's3_empty',
      })
    }
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${String(match.file || 'insar.xlsx').replace(/"/g, '')}"`,
    )
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Insar-Source', 's3-sar-excel-data')
    res.setHeader('X-Insar-Key', match.key)
    res.setHeader('X-Insar-Chainage', match.chainageKey || chainage || '')
    return res.send(buf)
  } catch (e) {
    console.error('[insar/workbook]', e)
    return res.status(500).json({ success: false, message: e?.message || 'Failed' })
  }
})

router.get('/insar/status', async (_req, res) => {
  try {
    const { listSarExcelFiles, SAR_EXCEL_PREFIX } = await import('../lib/sarExcelData.js')
    const files = await listSarExcelFiles()
    const projects = [...new Set(files.map((f) => f.project).filter(Boolean))]
    return res.json({
      success: true,
      source: 's3-sar-excel-data',
      prefix: SAR_EXCEL_PREFIX,
      count: files.length,
      projects,
      keys: [...new Set(files.map((f) => f.chainageKey).filter(Boolean))],
    })
  } catch (e) {
    return res.status(500).json({ success: false, message: e?.message || 'Failed' })
  }
})

router.post('/insar/refresh', requireAuth, async (_req, res) => {
  try {
    const { invalidateSarExcelCatalogCache, listSarExcelFiles, SAR_EXCEL_PREFIX } = await import(
      '../lib/sarExcelData.js'
    )
    invalidateSarExcelCatalogCache()
    const files = await listSarExcelFiles()
    return res.json({
      success: true,
      source: 's3-sar-excel-data',
      prefix: SAR_EXCEL_PREFIX,
      count: files.length,
    })
  } catch (e) {
    return res.status(500).json({ success: false, message: e?.message || 'Failed' })
  }
})

// Visual Bridge Twin + Smart Delta (Field Inspector)
router.use(createTwinRouter())

export default router
