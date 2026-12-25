/**
 * Visual Inventory Twin (new bridge) engine.
 *
 * Works on the EXISTING inventory tables only. The big time saver is "Smart Start": copy the
 * structural description of a similar, already completed bridge of the same project into the new
 * bridge. Identity / location / dimensions that are specific to a bridge and every judgement
 * (functional + socio-economic ratings, age) are never copied, and photos are never copied.
 * Copied steps keep their checklist flag at "No" until the engineer confirms them.
 */
import { markBridgeStepYes } from '../statusFlags.js'
import { copyRow } from './twinEngine.js'

/** Steps 1-7 live as columns of the `bridge` row; 8-19 have their own tables + a Yes/No flag. */
export const INVENTORY_STEPS = [
  { id: 1, key: 'basic', label: 'Basic Information', cols: ['bridge_identity_no', 'chainage'] },
  { id: 2, key: 'location', label: 'Location', cols: ['latitude', 'longitude'] },
  { id: 3, key: 'administration', label: 'Administration Details', cols: ['consultant_name', 'custodian'] },
  {
    id: 4,
    key: 'geometric',
    label: 'Geometric Details',
    cols: ['width_of_bridge', 'length_of_bridge', 'total_no_of_span', 'traffic_lane_on_bridge'],
  },
  {
    id: 5,
    key: 'classification',
    label: 'Bridge Classification',
    cols: ['type_of_bridge', 'structural_form', 'material_of_construction'],
  },
  { id: 6, key: 'functional', label: 'Functional Rating', cols: ['rating_of_deck_geometry'] },
  { id: 7, key: 'socio', label: 'Socio Economic Rating', cols: ['rating_for_social_importance'] },
  {
    id: 8,
    key: 'structure_data',
    label: 'Structure Data',
    flag: 'structure_data_bridge',
    table: 'structure_data_bridge',
    pk: 'structure_data_bridge_id',
    stepKey: 'structure_data',
  },
  {
    id: 9,
    key: 'general',
    label: 'General Data',
    flag: 'general_bridge',
    table: 'general_bridge',
    pk: 'general_id',
    stepKey: 'general_data',
  },
  {
    id: 10,
    key: 'approaches',
    label: 'Approaches Data',
    flag: 'approaches_bridge',
    table: 'approaches_bridge',
    pk: 'approaches_bridge_id',
    stepKey: 'approaches_data',
  },
  {
    id: 11,
    key: 'protection_works',
    label: 'Protection Works',
    flag: 'protection_works_bridge',
    table: 'protection_works_bridge',
    pk: 'protection_works_bridge_id',
    stepKey: 'protection_works',
  },
  {
    id: 12,
    key: 'foundation',
    label: 'Foundation',
    flag: 'foundation_bridge',
    table: 'foundation_bridge',
    pk: 'foundation_bridge_id',
    stepKey: 'foundation',
  },
  {
    id: 13,
    key: 'substructure',
    label: 'Substructure',
    flag: 'substructure_bridge',
    table: 'substructure_bridge',
    pk: 'substructure_bridge_id',
    stepKey: 'substructure',
    children: [{ table: 'substructure_piers_bridge', pk: 'p_id', fk: 'substructure_bridge_id' }],
  },
  {
    id: 14,
    key: 'piers',
    label: 'Substructure Piers',
    table: 'substructure_piers_bridge',
    pk: 'p_id',
    derived: true,
  },
  {
    id: 15,
    key: 'bearing',
    label: 'Bearing And Pedestal',
    flag: 'bearing_and_pedistal_bridge',
    table: 'bearing_and_pedistal_bridge',
    pk: 'bearing_and_pedistal_bridge_id',
    stepKey: 'bearing_pedestal',
  },
  {
    id: 16,
    key: 'superstructure',
    label: 'Superstructure',
    flag: 'superstructure_bridge',
    table: 'superstructure_bridge',
    pk: 'superstructure_bridge_id',
    stepKey: 'superstructure',
  },
  {
    id: 17,
    key: 'expansion_joint',
    label: 'Expansion Joints',
    flag: 'expansion_joint_bridge',
    table: 'expansion_joint_bridge',
    pk: 'expansion_joint_bridge_id',
    stepKey: 'expansion_joint',
    extra: [{ table: 'expansion_joint_bridge_items', pk: 'id' }],
    allowEmptyConfirm: true,
  },
  {
    id: 18,
    key: 'wearing_coat',
    label: 'Wearing Coat',
    flag: 'wearing_coat_bridge',
    table: 'wearing_coat_bridge',
    pk: 'wearing_coat_bridge_id',
    stepKey: 'wearing_coat',
  },
  {
    id: 19,
    key: 'handrails',
    label: 'Handrails Parapets Crash Barriers',
    flag: 'handrails_parapets_crash_barriers_bridge',
    table: 'handrails_parapets_crash_barriers_bridge',
    pk: 'handrails_parapets_crash_barriers_bridge_id',
    stepKey: 'handrails',
  },
]

/**
 * Bridge-row columns that Smart Start copies. Everything bridge-specific (identity, chainage,
 * coordinates, lengths, heights, age, crossing feature, ratings) is deliberately absent.
 */
export const BRIDGE_CLONE_COLUMNS = [
  // Administration
  'consultant_name',
  'custodian',
  'engineer_designation',
  'contact_details',
  'email_id',
  // Geometry that is usually shared along one highway
  'width_of_bridge',
  'traffic_lane_on_bridge',
  // Classification (structural description)
  'type_of_bridge',
  'structural_form',
  'material_of_construction',
  'loading_as_per_irc',
  'hydraluic_tone_weightage',
  'pay_load',
]

const isFilled = (v) => v !== null && v !== undefined && String(v).trim() !== '' && Number(v) !== 0 && String(v).trim() !== '0'
const isYes = (v) => String(v || '').trim().toLowerCase() === 'yes'
const COMPONENT_STEPS = INVENTORY_STEPS.filter((s) => s.table && !s.derived)

async function countRows(db, table, bridgeId) {
  const [r] = await db.query(`SELECT COUNT(*) AS n FROM \`${table}\` WHERE bridge_id = ?`, [bridgeId])
  return Number(r[0]?.n || 0)
}

export function bridgeIsEditable(bridge) {
  const status = String(bridge?.status || '').trim().toLowerCase()
  const bmc = String(bridge?.bmc_status || '').trim().toLowerCase()
  if (bmc === 'rejected') return true
  return status === 'pending' || status === ''
}

/** Same-project, fully completed bridges to copy from (closest chainage first). */
export async function findCloneCandidates(db, bridgeId, limit = 12) {
  const [t] = await db.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
  const target = t[0]
  if (!target) return []
  const params = []
  let where = `b.bridge_id <> ? AND b.status = 'Completed' AND b.form_filled = 'Yes'`
  params.push(bridgeId)
  if (String(target.project_name || '').trim()) {
    where += ' AND b.project_name = ?'
    params.push(target.project_name)
  } else if (String(target.state_id || '').trim()) {
    where += ' AND b.state_id = ?'
    params.push(target.state_id)
  }
  const [rows] = await db.query(
    `SELECT b.bridge_id, b.bridge_identity_no, b.popular_name_of_bridge, b.chainage, b.type_of_bridge,
            b.structural_form, b.total_no_of_span, b.length_of_bridge, b.bridge_side, b.highway_no
     FROM bridge b WHERE ${where} LIMIT 400`,
    params,
  )
  const tc = Number.parseInt(String(target.chainage || '').replace(/\D/g, ''), 10)
  const tType = String(target.type_of_bridge || '').trim().toLowerCase()
  return rows
    .map((r) => {
      const c = Number.parseInt(String(r.chainage || '').replace(/\D/g, ''), 10)
      const dist = Number.isFinite(tc) && Number.isFinite(c) ? Math.abs(tc - c) : Number.MAX_SAFE_INTEGER
      const sameType = tType && String(r.type_of_bridge || '').trim().toLowerCase() === tType ? 0 : 1
      return { ...r, _dist: dist, _type: sameType }
    })
    .sort((a, b) => a._type - b._type || a._dist - b._dist)
    .slice(0, limit)
    .map(({ _dist, _type, ...r }) => r)
}

export async function buildInventoryState(db, bridgeId) {
  const [b] = await db.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [bridgeId])
  const bridge = b[0]
  if (!bridge) return null
  const [spanRows] = await db.query(
    'SELECT sp_id, span_material, span_type, span_length FROM sapn_arrangment WHERE bridge_id = ? ORDER BY sp_id ASC',
    [bridgeId],
  )

  const steps = []
  for (const s of INVENTORY_STEPS) {
    const entry = { id: s.id, key: s.key, label: s.label, flag: s.flag || null, has_data: false, done: false }
    if (!s.table) {
      // bridge-row steps: filled when every key column has a value
      entry.has_data = s.cols.every((c) => isFilled(bridge[c]))
      entry.done = entry.has_data
    } else {
      entry.has_data = (await countRows(db, s.table, bridgeId)) > 0
      if (s.derived) {
        entry.done = entry.has_data
      } else {
        entry.done = isYes(bridge[s.flag])
        if (s.allowEmptyConfirm && !entry.has_data) entry.has_data = entry.done
      }
    }
    steps.push(entry)
  }

  return {
    bridge: {
      bridge_id: Number(bridge.bridge_id),
      bridge_identity_no: bridge.bridge_identity_no || '',
      popular_name_of_bridge: bridge.popular_name_of_bridge || '',
      chainage: bridge.chainage || '',
      project_name: bridge.project_name || '',
      highway_no: bridge.highway_no || '',
      type_of_bridge: bridge.type_of_bridge || '',
      bridge_crossing_feature: bridge.bridge_crossing_feature || '',
      total_no_of_span: Number(bridge.total_no_of_span || 0),
      status: bridge.status,
      bmc_status: bridge.bmc_status,
      form_filled: bridge.form_filled,
      editable: bridgeIsEditable(bridge),
    },
    spans: spanRows.map((s, i) => ({
      no: i + 1,
      sp_id: s.sp_id,
      material: s.span_material,
      type: s.span_type,
      length: Number(s.span_length) || 0,
    })),
    steps,
  }
}

/**
 * Smart Start: copy structural description from `sourceId` into `targetId`.
 * Never overwrites: bridge columns are only filled when empty, tables only when the target has no rows.
 */
export async function cloneInventory(db, targetId, sourceId, userId) {
  if (targetId === sourceId) return { ok: false, code: 'same_bridge', message: 'Pick a different bridge.' }
  const [s] = await db.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [sourceId])
  const source = s[0]
  if (!source) return { ok: false, code: 'not_found', message: 'Source bridge not found.' }
  if (String(source.status || '').toLowerCase() !== 'completed' || !isYes(source.form_filled)) {
    return { ok: false, code: 'source_incomplete', message: 'Only fully completed bridges can be used as a source.' }
  }
  const [t] = await db.query('SELECT * FROM bridge WHERE bridge_id = ? LIMIT 1', [targetId])
  const target = t[0]
  if (!target) return { ok: false, code: 'not_found', message: 'Bridge not found.' }

  const now = new Date()
  const over = { bridge_id: targetId, created_by: userId, updated_by: userId, created_on: now, updated_on: now }
  const summary = { bridge_columns: [], tables: {}, spans: 0 }

  // 1. bridge-row columns (only into empty fields)
  const sets = []
  const vals = []
  for (const col of BRIDGE_CLONE_COLUMNS) {
    if (!isFilled(target[col]) && isFilled(source[col])) {
      sets.push(`\`${col}\` = ?`)
      vals.push(source[col])
      summary.bridge_columns.push(col)
    }
  }
  if (sets.length) {
    await db.query(`UPDATE bridge SET ${sets.join(', ')}, updated_by = ?, updated_on = NOW() WHERE bridge_id = ?`, [
      ...vals,
      userId,
      targetId,
    ])
  }

  // 2. span arrangement
  if ((await countRows(db, 'sapn_arrangment', targetId)) === 0) {
    const [spans] = await db.query('SELECT * FROM sapn_arrangment WHERE bridge_id = ? ORDER BY sp_id ASC', [sourceId])
    for (const sp of spans) {
      await copyRow(db, 'sapn_arrangment', 'sp_id', sp, over)
      summary.spans += 1
    }
    if (spans.length && !isFilled(target.total_no_of_span)) {
      await db.query('UPDATE bridge SET total_no_of_span = ? WHERE bridge_id = ?', [spans.length, targetId])
      summary.bridge_columns.push('total_no_of_span')
    }
  }

  // 3. component tables (+ children)
  for (const step of COMPONENT_STEPS) {
    if ((await countRows(db, step.table, targetId)) > 0) continue
    const [rows] = await db.query(
      `SELECT * FROM \`${step.table}\` WHERE bridge_id = ? ORDER BY \`${step.pk}\` ASC`,
      [sourceId],
    )
    let n = 0
    for (const row of rows) {
      const newId = await copyRow(db, step.table, step.pk, row, over)
      n += 1
      for (const ch of step.children || []) {
        const [kids] = await db.query(
          `SELECT * FROM \`${ch.table}\` WHERE \`${ch.fk}\` = ? ORDER BY \`${ch.pk}\` ASC`,
          [row[step.pk]],
        )
        for (const k of kids) {
          await copyRow(db, ch.table, ch.pk, k, { ...over, [ch.fk]: newId })
          n += 1
        }
      }
    }
    for (const ex of step.extra || []) {
      if ((await countRows(db, ex.table, targetId)) > 0) continue
      const [extraRows] = await db.query(
        `SELECT * FROM \`${ex.table}\` WHERE bridge_id = ? ORDER BY \`${ex.pk}\` ASC`,
        [sourceId],
      )
      for (const er of extraRows) {
        await copyRow(db, ex.table, ex.pk, er, over)
        n += 1
      }
    }
    if (n) summary.tables[step.key] = n
  }

  return { ok: true, summary }
}

/** "Looks right": mark one component step Yes (only when it has data). */
export async function confirmInventoryStep(db, bridgeId, stepKey, userId) {
  const step = INVENTORY_STEPS.find((s) => s.key === stepKey && s.flag)
  if (!step) return { ok: false, code: 'unknown_step', message: 'This step must be saved from its form.' }
  const n = await countRows(db, step.table, bridgeId)
  if (!n && !step.allowEmptyConfirm) {
    return { ok: false, code: 'needs_form', message: 'There is no data in this step yet. Fill it in its form.' }
  }
  await markBridgeStepYes(db, bridgeId, step.flag, userId)
  return { ok: true }
}
