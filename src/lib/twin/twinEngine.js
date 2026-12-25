/**
 * Visual Bridge Twin + Smart Delta engine.
 *
 * Works on the EXISTING inspection tables only (no new tables). Every function takes `db`
 * (a pool or a transaction connection) so the callers decide about transactions.
 *
 * Smart Delta = copy the last BMC-approved inspection of the same bridge into the new one
 * (images are never copied, so photos are always fresh evidence), then the field inspector
 * either confirms "no change" or records what changed.
 */
import { isYes, markInspectionSectionYes } from '../statusFlags.js'

/** Parts shown in the twin (keys match the Edit Pending checklist rows). */
export const TWIN_PARTS = {
  structure_data: { label: 'Structure Data', flag: 'bridge_inspection', formOnly: true },
  general: {
    label: 'General',
    flag: 'general',
    tables: [{ table: 'general', pk: 'general_id' }],
    ratingTypes: [],
  },
  approaches: {
    label: 'Approaches',
    flag: 'approaches',
    tables: [{ table: 'approaches', pk: 'approaches_id' }],
    ratingTypes: ['approaches'],
    ratingRequired: true,
    simpleRating: true,
    distress: { tableType: 'approaches', componentName: 'approaches', folder: 'approaches' },
  },
  protection_works: {
    label: 'Protection Works',
    flag: 'protection_works',
    tables: [{ table: 'protection_works', pk: 'protection_works_id' }],
    ratingTypes: ['protection_works'],
  },
  waterway: {
    label: 'Waterway',
    flag: 'waterway',
    tables: [{ table: 'waterway', pk: 'waterway_id' }],
    ratingTypes: ['waterway'],
  },
  foundation: {
    label: 'Foundation',
    flag: 'foundation',
    tables: [{ table: 'foundation', pk: 'foundation_id', idMap: 'foundation' }],
    ratingTypes: ['foundation'],
    ratingRequired: true,
    distress: { tableType: 'Foundation', componentName: 'foundation', folder: 'foundation' },
  },
  substructure: {
    label: 'Substructure',
    flag: 'substructure',
    tables: [
      {
        table: 'substructure',
        pk: 'substructure_id',
        children: [{ table: 'substructure_pilers', pk: 'p_id', fk: 'substructure_id' }],
      },
    ],
    ratingTypes: ['substructure'],
    ratingRequired: true,
    distress: { tableType: 'substructure', componentName: 'substructure', folder: 'substructure' },
  },
  subways: {
    label: 'Subways',
    flag: 'for_subways',
    tables: [{ table: 'subways', pk: 'subway_id' }],
    ratingTypes: ['subways'],
    ratingRequired: true,
    simpleRating: true,
    distress: { tableType: 'subways', componentName: 'subways', folder: 'subways' },
  },
  bearing: {
    label: 'Bearing & Pedestal',
    flag: 'bearing_and_pedestal',
    tables: [
      {
        table: 'bearing_and_pedistal',
        pk: 'bearing_and_pedistal_id',
        children: [{ table: 'bearing_and_pedistal_condition', pk: 'bpc_id', fk: 'bearing_and_pedistal_id' }],
      },
      { table: 'bearing_rating_details', pk: 'id', standalone: true },
    ],
    ratingTypes: ['bearing', 'Pedestal'],
    ratingRequired: true,
    distress: {
      tableType: 'bearing_and_pedestal',
      componentName: 'bearing_and_pedestal',
      folder: 'add_bearing_and_pedistal',
    },
  },
  superstructure: {
    label: 'Superstructure',
    flag: 'superstructure',
    tables: [
      {
        table: 'superstructure',
        pk: 'superstructure_id',
        idMap: 'superstructure',
        children: [{ table: 'superstructure_no_of_girders', pk: 'sg_id', fk: 'superstructure_id' }],
      },
    ],
    ratingTypes: ['superstructure'],
    ratingRequired: true,
    distress: { tableType: 'superstructure', componentName: 'superstructure', folder: 'add_superstructure' },
  },
  expansion_joint: {
    label: 'Expansion Joint',
    flag: 'expansion_joint',
    tables: [
      {
        table: 'expansion_joint',
        pk: 'expansion_joint_id',
        idMap: 'expansion',
        children: [{ table: 'expansion_joint_pilers', pk: 'expansion_pilers_id', fk: 'expansion_joint_id' }],
      },
    ],
    ratingTypes: ['expansion_joint'],
    ratingRequired: true,
    distress: { tableType: 'expansion_joint', componentName: 'expansion_joint', folder: 'add_expansion_joints' },
  },
  wearing_coat: {
    label: 'Wearing Coat',
    flag: 'wearing_coat',
    tables: [{ table: 'wearing_coat', pk: 'wearing_coat_id', idMap: 'wearing_coat' }],
    ratingTypes: ['wearing_coat'],
    distress: { tableType: 'wearing coat', componentName: 'wearing coat', folder: 'add_wearing_coat' },
  },
  drainage: {
    label: 'Drainage Spouts & Vent Holes',
    flag: 'drainage_spouts_and_vest_holes',
    tables: [{ table: 'drainage_spouts_and_vest_holes', pk: 'drainage_spouts_and_vest_holes_id' }],
    ratingTypes: ['drainage_spouts_and_vest_holes'],
    distress: {
      tableType: 'drainage spouts and vest holes',
      componentName: 'drainage spouts and vest holes',
      folder: 'add_drainage_spouts_and_vest_holes',
    },
  },
  handrails: {
    label: 'Handrails / Parapets / Crash Barriers',
    flag: 'hand_rails_&_parapets_walls',
    tables: [{ table: 'handrails_parapets_crash_barriers', pk: 'handrails_parapets_crash_barriers_id' }],
    ratingTypes: ['handrails_parapets'],
    distress: {
      tableType: 'handrails, parapets, crash barriers',
      componentName: 'handrails, parapets, crash barriers',
      folder: 'add_handrails_parapets_crash_barriers',
    },
  },
  footpaths: {
    label: 'Footpaths',
    flag: 'footpaths',
    tables: [{ table: 'footpaths', pk: 'footpath_id' }],
    ratingTypes: ['footpaths'],
    distress: { tableType: 'footpaths', componentName: 'footpaths', folder: 'add_footpaths' },
  },
  utilities: {
    label: 'Utilities',
    flag: 'utilities',
    tables: [{ table: 'utilities', pk: 'utilities_id' }],
    ratingTypes: ['utilities'],
    distress: { tableType: 'utilities', componentName: 'utilities', folder: 'add_utilities' },
  },
}

export const TWIN_PART_KEYS = Object.keys(TWIN_PARTS)
/** Parts that have data tables (can be prefilled / verified). */
const DATA_PART_KEYS = TWIN_PART_KEYS.filter((k) => TWIN_PARTS[k].tables)

/** table_type spellings found in bridge_inspection_distress per part (lower-case compare). */
const DISTRESS_TABLE_TYPE_VARIANTS = {
  approaches: ['approaches'],
  foundation: ['foundation'],
  substructure: ['substructure'],
  subways: ['subways'],
  bearing: ['bearing_and_pedestal', 'bearing and pedestal', 'bearing & pedestal'],
  superstructure: ['superstructure'],
  expansion_joint: ['expansion_joint', 'expansion joint'],
  wearing_coat: ['wearing coat', 'wearing_coat'],
  drainage: ['drainage spouts and vest holes', 'drainage_spouts_and_vest_holes'],
  handrails: [
    'handrails, parapets, crash barriers',
    'handrails parapets crash barriers',
    'handrails_parapets_crash_barriers',
    'handrails',
  ],
  footpaths: ['footpaths'],
  utilities: ['utilities'],
}

/** Quick-pick distress names per part (taken from the values already used in the database). */
export const TWIN_DISTRESS_OPTIONS = {
  _structural: ['Crack', 'Hairline Crack', 'Spalling', 'Honeycombing', 'Scaling', 'Efflorescence', 'Corrosion', 'Seepage Marks', 'Leaching', 'Settlement', 'Other Damages'],
  approaches: ['Cracks', 'Potholes', 'Settlement', 'Ravelling', 'Uneven'],
  wearing_coat: ['Cracks', 'Potholes', 'Ravelling', 'Roughness', 'Disintegration', 'Surface wear', 'Alligator Cracks'],
  expansion_joint: ['Cracks In Wearing Course', 'Excessive Noise', 'Existence Of Normal Gap', 'Clogging'],
  drainage: ['Clogging'],
  handrails: ['Crash Barriers Minor Damage', 'Crash Barriers Major Damage', 'Handrail Minor Damage'],
  utilities: ['Physical Damage', 'Corrosion', 'Cable Damage', 'Inadequate Drainage'],
  foundation: ['Cracking', 'Honeycombing', 'Settlement', 'Leaching'],
}

const IMAGE_COL = /image/i
const BLANK_COL = /^repair_methodology$/i
const colCache = new Map()

export async function columnsOf(db, table) {
  if (colCache.has(table)) return colCache.get(table)
  const [rows] = await db.query(
    `SELECT COLUMN_NAME AS name, IS_NULLABLE AS nullable
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
     ORDER BY ORDINAL_POSITION`,
    [table],
  )
  const cols = rows.map((r) => ({ name: r.name, nullable: r.nullable === 'YES' }))
  colCache.set(table, cols)
  return cols
}

function activeDistressSql(alias = '') {
  const p = alias ? `${alias}.` : ''
  return `(${p}status IS NULL OR ${p}status = '' OR LOWER(${p}status) = 'active')`
}

/** Insert a copy of `src` into `table`; photos and repair text are blanked. Returns insertId. */
export async function copyRow(db, table, pk, src, overrides) {
  const cols = await columnsOf(db, table)
  const names = []
  const vals = []
  for (const c of cols) {
    if (c.name === pk) continue
    let v
    if (Object.prototype.hasOwnProperty.call(overrides, c.name)) v = overrides[c.name]
    else if (
      BLANK_COL.test(c.name) &&
      table === 'inspection_component_rating' &&
      String(src[c.name] || '').trim().toUpperCase() === 'NOT_APPLICABLE'
    ) {
      v = src[c.name] // keep the "component not applicable" marker
    } else if (IMAGE_COL.test(c.name) || BLANK_COL.test(c.name)) v = c.nullable ? null : ''
    else v = src[c.name]
    if (v === undefined) continue
    names.push(`\`${c.name}\``)
    vals.push(v)
  }
  const [r] = await db.query(
    `INSERT INTO \`${table}\` (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    vals,
  )
  return r.insertId
}

function auditOverrides(inspectionId, userId) {
  const now = new Date()
  return {
    bridge_inspection_id: inspectionId,
    created_by: userId,
    updated_by: userId,
    created_on: now,
    updated_on: now,
  }
}

/** Latest BMC-approved inspection of the same bridge (never the current one). */
export async function findPreviousApprovedInspection(db, inspectionId) {
  const [cur] = await db.query('SELECT bridge_id FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1', [
    inspectionId,
  ])
  const bridgeId = Number(cur[0]?.bridge_id || 0)
  if (!bridgeId) return null
  const [rows] = await db.query(
    `SELECT bridge_inspection_id, created_on, bmc_inspection_status_date
     FROM bridge_inspection
     WHERE bridge_id = ? AND bridge_inspection_id <> ?
       AND status = 'Approved' AND bmc_inspection_status = 'Approved'
     ORDER BY created_on DESC, bridge_inspection_id DESC LIMIT 1`,
    [bridgeId, inspectionId],
  )
  return rows[0] || null
}

async function countRows(db, table, inspectionId) {
  const [r] = await db.query(`SELECT COUNT(*) AS n FROM \`${table}\` WHERE bridge_inspection_id = ?`, [inspectionId])
  return Number(r[0]?.n || 0)
}

async function partHasData(db, partKey, inspectionId) {
  const def = TWIN_PARTS[partKey]
  if (!def?.tables) return false
  return (await countRows(db, def.tables[0].table, inspectionId)) > 0
}

/**
 * Copy one part (data rows + child rows) from `prevId` into `inspectionId`.
 * Never overwrites: does nothing if the current inspection already has rows for the part.
 * Returns { copied, idMaps }.
 */
export async function copyPartData(db, partKey, prevId, inspectionId, userId) {
  const def = TWIN_PARTS[partKey]
  if (!def?.tables) return { copied: 0, skipped: true, idMaps: {} }
  if (await partHasData(db, partKey, inspectionId)) return { copied: 0, skipped: true, idMaps: {} }

  const over = auditOverrides(inspectionId, userId)
  const idMaps = {}
  let copied = 0
  for (const t of def.tables) {
    const [srcRows] = await db.query(
      `SELECT * FROM \`${t.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${t.pk}\` ASC`,
      [prevId],
    )
    const map = new Map()
    for (const row of srcRows) {
      const newId = await copyRow(db, t.table, t.pk, row, over)
      map.set(Number(row[t.pk]), Number(newId))
      copied += 1
      for (const ch of t.children || []) {
        const [childRows] = await db.query(
          `SELECT * FROM \`${ch.table}\` WHERE \`${ch.fk}\` = ? ORDER BY \`${ch.pk}\` ASC`,
          [row[t.pk]],
        )
        for (const cr of childRows) {
          await copyRow(db, ch.table, ch.pk, cr, { ...over, [ch.fk]: newId })
          copied += 1
        }
      }
    }
    if (t.idMap) idMaps[t.idMap] = map
  }
  return { copied, skipped: false, idMaps }
}

/** Rebuild old->new id maps when the copy happened in an earlier request (rows keep their order). */
async function rebuildIdMaps(db, partKey, prevId, inspectionId) {
  const def = TWIN_PARTS[partKey]
  const idMaps = {}
  for (const t of def?.tables || []) {
    if (!t.idMap) continue
    const [a] = await db.query(
      `SELECT \`${t.pk}\` AS id FROM \`${t.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${t.pk}\` ASC`,
      [prevId],
    )
    const [b] = await db.query(
      `SELECT \`${t.pk}\` AS id FROM \`${t.table}\` WHERE bridge_inspection_id = ? ORDER BY \`${t.pk}\` ASC`,
      [inspectionId],
    )
    const map = new Map()
    if (a.length === b.length) a.forEach((row, i) => map.set(Number(row.id), Number(b[i].id)))
    idMaps[t.idMap] = map
  }
  return idMaps
}

async function activeRatings(db, inspectionId, types) {
  if (!types?.length) return []
  const [rows] = await db.query(
    `SELECT * FROM inspection_component_rating
     WHERE bridge_inspection_id = ? AND status = 'Active' AND component_type IN (${types.map(() => '?').join(',')})
     ORDER BY id ASC`,
    [inspectionId, ...types],
  )
  return rows
}

/** Copy active component ratings for a part (ids remapped). Skips if the part already has ratings. */
export async function copyPartRatings(db, partKey, prevId, inspectionId, userId, idMaps) {
  const def = TWIN_PARTS[partKey]
  if (!def?.ratingTypes?.length) return 0
  if ((await activeRatings(db, inspectionId, def.ratingTypes)).length) return 0
  const src = await activeRatings(db, prevId, def.ratingTypes)
  let n = 0
  for (const r of src) {
    const over = {
      ...auditOverrides(inspectionId, userId),
      foundation_id: idMaps.foundation?.get(Number(r.foundation_id)) ?? r.foundation_id,
      superstructure_id: idMaps.superstructure?.get(Number(r.superstructure_id)) ?? r.superstructure_id,
      expansion_joint_id: idMaps.expansion?.get(Number(r.expansion_joint_id)) ?? r.expansion_joint_id,
      form_no:
        partKey === 'wearing_coat' && Number(r.form_no)
          ? idMaps.wearing_coat?.get(Number(r.form_no)) ?? r.form_no
          : r.form_no,
    }
    await copyRow(db, 'inspection_component_rating', 'id', r, over)
    n += 1
  }
  return n
}

/** Copy active distress rows (+ cause ratings) of a part. Photos are not copied. */
export async function copyPartDistress(db, partKey, prevId, inspectionId, userId, idMaps) {
  const variants = DISTRESS_TABLE_TYPE_VARIANTS[partKey]
  if (!variants) return { copied: 0, skippedScoped: 0 }
  const inClause = variants.map(() => '?').join(',')
  const [existing] = await db.query(
    `SELECT COUNT(*) AS n FROM bridge_inspection_distress
     WHERE bridge_inspection_id = ? AND LOWER(table_type) IN (${inClause}) AND ${activeDistressSql()}`,
    [inspectionId, ...variants],
  )
  if (Number(existing[0]?.n || 0) > 0) return { copied: 0, skippedScoped: 0 }

  const [src] = await db.query(
    `SELECT * FROM bridge_inspection_distress
     WHERE bridge_inspection_id = ? AND LOWER(table_type) IN (${inClause}) AND ${activeDistressSql()}
     ORDER BY id ASC`,
    [prevId, ...variants],
  )
  let copied = 0
  let skippedScoped = 0
  for (const d of src) {
    // spans = a superstructure_id (remapped); the foundation/expansion columns are plain ordinals.
    const spans = Number(d.spans || 0)
    const mappedSpan = spans ? idMaps.superstructure?.get(spans) : 0
    if (mappedSpan === undefined) {
      skippedScoped += 1
      continue
    }
    const newId = await copyRow(db, 'bridge_inspection_distress', 'id', d, {
      bridge_inspection_id: inspectionId,
      spans: mappedSpan,
      created_by: userId,
      created_on: new Date(),
      updated_by: userId,
      updated_on: new Date(),
      status: 'Active',
    })
    const [cr] = await db.query('SELECT * FROM inspection_cause_rating WHERE inspection_distress_id = ? LIMIT 1', [d.id])
    if (cr[0]) {
      await copyRow(db, 'inspection_cause_rating', 'id', cr[0], {
        inspection_distress_id: newId,
        bridge_inspection_id: inspectionId,
        updated_by: userId,
        updated_on: new Date(),
      })
    }
    copied += 1
  }
  return { copied, skippedScoped }
}

/** Prefill every data part from the previous approved inspection (data only; flags stay No). */
export async function prefillFromPrevious(db, inspectionId, userId) {
  const prev = await findPreviousApprovedInspection(db, inspectionId)
  if (!prev) return { ok: false, reason: 'no_previous_approved_inspection', copied: {} }
  const copied = {}
  for (const key of DATA_PART_KEYS) {
    const r = await copyPartData(db, key, prev.bridge_inspection_id, inspectionId, userId)
    if (!r.skipped) copied[key] = r.copied
  }
  return { ok: true, previous_inspection_id: prev.bridge_inspection_id, copied }
}

/**
 * "No change": make sure the part has data (copy from previous if empty), carry ratings (and
 * optionally distress) forward, then mark the checklist flag Yes.
 */
export async function verifyPart(db, inspectionId, partKey, { ratingId = 0, carryDistress = true, userId = 0 } = {}) {
  const def = TWIN_PARTS[partKey]
  if (!def || def.formOnly) return { ok: false, code: 'unknown_part', message: 'This part must be filled in its form.' }

  const prev = await findPreviousApprovedInspection(db, inspectionId)
  const summary = { copied_rows: 0, copied_ratings: 0, copied_distress: 0, skipped_scoped_distress: 0 }

  if (def.tables) {
    if (!(await partHasData(db, partKey, inspectionId))) {
      if (!prev) {
        return {
          ok: false,
          code: 'needs_form',
          message: 'No previous approved inspection to compare with. Fill this part in its form.',
        }
      }
      const r = await copyPartData(db, partKey, prev.bridge_inspection_id, inspectionId, userId)
      summary.copied_rows = r.copied
      if (!(await partHasData(db, partKey, inspectionId))) {
        return {
          ok: false,
          code: 'needs_form',
          message: 'The previous inspection has no data for this part. Fill it in its form.',
        }
      }
    }
    const idMaps = prev ? await rebuildIdMaps(db, partKey, prev.bridge_inspection_id, inspectionId) : {}
    if (prev) {
      summary.copied_ratings = await copyPartRatings(db, partKey, prev.bridge_inspection_id, inspectionId, userId, idMaps)
      if (carryDistress) {
        const d = await copyPartDistress(db, partKey, prev.bridge_inspection_id, inspectionId, userId, idMaps)
        summary.copied_distress = d.copied
        summary.skipped_scoped_distress = d.skippedScoped
      }
    }
  }

  if (def.ratingRequired) {
    let have = (await activeRatings(db, inspectionId, def.ratingTypes)).length
    if (!have && def.simpleRating && Number(ratingId) >= 1 && Number(ratingId) <= 5) {
      await insertSimpleRating(db, inspectionId, def.ratingTypes[0], Number(ratingId), userId)
      have = 1
    }
    if (!have) {
      return {
        ok: false,
        code: 'needs_rating',
        message: def.simpleRating
          ? 'Choose a rating (1-5) for this part.'
          : 'This part is rated inside its form. Open the form and save the rating.',
        summary,
      }
    }
  }

  await markInspectionSectionYes(db, inspectionId, def.flag, userId)
  return { ok: true, summary }
}

export async function insertSimpleRating(db, inspectionId, componentType, ratingId, userId) {
  await db.query(
    `INSERT INTO inspection_component_rating
     (bridge_inspection_id, rating_id, component_type, bearing_and_pedestal_name, bearing_type, component_name,
      foundation_id, superstructure_id, expansion_joint_id, form_no, status, created_by, created_on, updated_by, updated_on, repair_methodology)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,NOW(),?)`,
    [inspectionId, ratingId, componentType, '', '', componentType, 0, 0, 0, 0, 'Active', userId, userId, ''],
  )
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)

/**
 * Append ONE distress row (and an empty cause-rating row, exactly like the Observation Table does
 * when no factor ratings are given). Never deletes or edits other rows.
 */
export async function pinDistress(db, inspectionId, partKey, payload, userId) {
  const def = TWIN_PARTS[partKey]
  if (!def?.distress) return { ok: false, code: 'no_distress', message: 'Distress is not recorded for this part.' }
  const distressType = String(payload?.distress_type || '').trim().slice(0, 200)
  if (!distressType) return { ok: false, code: 'invalid', message: 'Distress type is required.' }

  const images = Array.isArray(payload?.images)
    ? payload.images.map((x) => String(x).trim()).filter(Boolean).join(',')
    : String(payload?.images || '').trim()

  let spansScope = 0
  const spanName = String(payload?.name_of_span || '').trim().slice(0, 100)
  if (partKey === 'superstructure' && spanName) {
    const [s] = await db.query(
      `SELECT superstructure_id FROM superstructure
       WHERE bridge_inspection_id = ? AND (name_of_span = ? OR superstructure_name = ?) ORDER BY superstructure_id ASC LIMIT 1`,
      [inspectionId, spanName, spanName],
    )
    spansScope = Number(s[0]?.superstructure_id || 0)
  }

  const [r] = await db.query(
    `INSERT INTO bridge_inspection_distress
     (bridge_inspection_id, table_type, distress_type, name_of_span, field_type,
      distress_length, distress_width, distress_depth, distress_nos, distance_of_distress_x, distance_of_distress_y,
      abutment_A1, abutment_A2, piers, spans, foundation, expansion, lhs_distress, rhs_distress,
      images, repair_methodology, status, created_by, created_on)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURDATE())`,
    [
      inspectionId,
      def.distress.tableType,
      distressType,
      spanName || null,
      String(payload?.field_type || '').trim().slice(0, 100) || null,
      num(payload?.distress_length),
      num(payload?.distress_width),
      num(payload?.distress_depth),
      Math.max(0, Math.floor(num(payload?.distress_nos)) || 1),
      num(payload?.distance_of_distress_x),
      num(payload?.distance_of_distress_y),
      /^a1$/i.test(String(payload?.element || '')) ? 1 : 0,
      /^a2$/i.test(String(payload?.element || '')) ? 1 : 0,
      num(payload?.piers),
      spansScope,
      0,
      0,
      0,
      0,
      images || null,
      null,
      'Active',
      userId,
    ],
  )
  const distressId = r.insertId
  await db.query(
    `INSERT INTO inspection_cause_rating
     (inspection_distress_id, bridge_inspection_id, component_name, foundation, wearing_coat, expansion_joint, superstructure,
      distress_type, impact, abrasion, erosion, overload, fatigue, temprature, shrinkage, settlement, carbon_dioxide, sulphates,
      carbonation, alkali, updated_by, updated_on)
     VALUES (?,?,?,0,0,0,0,?,0,0,0,0,0,0,0,0,0,0,0,0,?,CURDATE())`,
    [distressId, inspectionId, def.distress.componentName, distressType, userId],
  )
  // A new finding means the engineer has looked at this part; the checklist flag stays untouched
  // (they still confirm the part explicitly).
  return { ok: true, id: distressId }
}

/** Soft delete (status Inactive) so classic screens simply stop listing it. */
export async function removeDistress(db, inspectionId, distressId, userId) {
  const [r] = await db.query(
    `UPDATE bridge_inspection_distress SET status = 'Inactive', updated_by = ?, updated_on = CURDATE()
     WHERE id = ? AND bridge_inspection_id = ?`,
    [userId, distressId, inspectionId],
  )
  return Number(r.affectedRows || 0) > 0
}

async function distressSummary(db, partKey, inspectionId, limit = 50) {
  const variants = DISTRESS_TABLE_TYPE_VARIANTS[partKey]
  if (!variants) return { count: 0, items: [] }
  const [rows] = await db.query(
    `SELECT id, distress_type, name_of_span, field_type, distress_length, distress_width, distress_depth,
            distress_nos, images
     FROM bridge_inspection_distress
     WHERE bridge_inspection_id = ? AND LOWER(table_type) IN (${variants.map(() => '?').join(',')}) AND ${activeDistressSql()}
     ORDER BY id ASC LIMIT ${Number(limit)}`,
    [inspectionId, ...variants],
  )
  return { count: rows.length, items: rows }
}

function ratingBrief(rows) {
  return rows.map((r) => ({
    id: r.id,
    component_type: r.component_type,
    rating_id: Number(r.rating_id),
    not_applicable: Number(r.rating_id) === 0,
  }))
}

/** Everything the twin screen needs in one call. */
export async function buildTwinState(db, inspectionId) {
  const [insRows] = await db.query('SELECT * FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1', [
    inspectionId,
  ])
  const ins = insRows[0]
  if (!ins) return null
  const [brRows] = await db.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [ins.bridge_id])
  const br = brRows[0] || {}
  const [spanRows] = await db.query(
    `SELECT sp_id, span_material, span_type, span_length FROM sapn_arrangment WHERE bridge_id = ? ORDER BY sp_id ASC`,
    [ins.bridge_id],
  )
  const prev = await findPreviousApprovedInspection(db, inspectionId)
  const prevId = prev ? Number(prev.bridge_inspection_id) : 0

  const bmc = String(ins.bmc_inspection_status || '').trim().toLowerCase()
  const status = String(ins.status || '').trim().toLowerCase()
  const submitted = Number(ins.bmc_user || 0) > 0 && bmc === 'no' && status === 'confirmed'
  const editable = bmc !== 'approved' && status !== 'approved' && status !== 'closed' && !submitted

  const parts = []
  let worst = 0
  for (const key of TWIN_PART_KEYS) {
    const def = TWIN_PARTS[key]
    const entry = {
      key,
      label: def.label,
      flag: def.flag,
      done: isYes(ins[def.flag]),
      form_only: Boolean(def.formOnly),
      rating_required: Boolean(def.ratingRequired),
      simple_rating: Boolean(def.simpleRating),
      distress_enabled: Boolean(def.distress),
      distress_folder: def.distress?.folder || null,
      distress_table_type: def.distress?.tableType || null,
      distress_options: def.distress ? TWIN_DISTRESS_OPTIONS[key] || TWIN_DISTRESS_OPTIONS._structural : [],
      has_data: false,
      current: { ratings: [], distress: { count: 0, items: [] } },
      previous: null,
    }
    if (def.tables) {
      entry.has_data = await partHasData(db, key, inspectionId)
      const ratings = await activeRatings(db, inspectionId, def.ratingTypes)
      entry.current.ratings = ratingBrief(ratings)
      for (const r of ratings) if (Number(r.rating_id) > worst) worst = Number(r.rating_id)
      if (def.distress) entry.current.distress = await distressSummary(db, key, inspectionId)
      if (key === 'superstructure' && entry.has_data) {
        const [names] = await db.query(
          `SELECT name_of_span, superstructure_name FROM superstructure
           WHERE bridge_inspection_id = ? ORDER BY superstructure_id ASC`,
          [inspectionId],
        )
        entry.span_options = names
          .map((n) => String(n.name_of_span || n.superstructure_name || '').trim())
          .filter(Boolean)
      }
      if (prevId) {
        const prevData = await partHasData(db, key, prevId)
        const prevRatings = ratingBrief(await activeRatings(db, prevId, def.ratingTypes))
        entry.previous = {
          has_data: prevData,
          ratings: prevRatings,
          distress: def.distress ? await distressSummary(db, key, prevId) : { count: 0, items: [] },
        }
      }
    }
    parts.push(entry)
  }

  const [overall] = await db.query(
    `SELECT rating_id FROM overall_bridge_rating WHERE bridge_inspection_id = ? AND status = 'Active' ORDER BY id DESC LIMIT 1`,
    [inspectionId],
  )
  let prevOverall = null
  if (prevId) {
    const [po] = await db.query(
      `SELECT rating_id FROM overall_bridge_rating WHERE bridge_inspection_id = ? AND status = 'Active' ORDER BY id DESC LIMIT 1`,
      [prevId],
    )
    prevOverall = po[0] ? Number(po[0].rating_id) : null
  }

  return {
    inspection: {
      id: Number(ins.bridge_inspection_id),
      bridge_id: Number(ins.bridge_id),
      status: ins.status,
      bmc_inspection_status: ins.bmc_inspection_status,
      submitted,
      editable,
    },
    bridge: {
      bridge_id: Number(ins.bridge_id),
      bridge_identity_no: br.bridge_identity_no || '',
      popular_name_of_bridge: br.popular_name_of_bridge || '',
      chainage: br.chainage || '',
      project_name: br.project_name || '',
      highway_no: br.highway_no || '',
      type_of_bridge: br.type_of_bridge || ins.type_of_bridge || '',
      bridge_crossing_feature: br.bridge_crossing_feature || ins.bridge_crossing_feature || '',
    },
    spans: spanRows.map((s, i) => ({
      no: i + 1,
      sp_id: s.sp_id,
      material: s.span_material,
      type: s.span_type,
      length: Number(s.span_length) || 0,
    })),
    previous_inspection: prev
      ? { id: prevId, created_on: prev.created_on, overall_rating: prevOverall }
      : null,
    overall: {
      rating_id: overall[0] ? Number(overall[0].rating_id) : null,
      suggested: worst || null,
    },
    parts,
  }
}


