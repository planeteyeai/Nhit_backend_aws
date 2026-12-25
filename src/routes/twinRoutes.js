/**
 * Visual Bridge Twin + Smart Delta API (used by the Field Inspector UI).
 * Mounted from bmsRoutes.js. Authentication is enforced by the global route guard; this file also
 * restricts every write to Site Engineer / Field Inspector / Super Admin and to editable inspections.
 */
import { Router } from 'express'
import { pool } from '../config/db.js'
import { requireAuth } from '../middleware/auth.js'
import { auditLog } from '../lib/security/audit.js'
import {
  TWIN_PARTS,
  buildTwinState,
  prefillFromPrevious,
  verifyPart,
  pinDistress,
  removeDistress,
} from '../lib/twin/twinEngine.js'
import {
  buildInventoryState,
  findCloneCandidates,
  cloneInventory,
  confirmInventoryStep,
  bridgeIsEditable,
} from '../lib/twin/inventoryTwinEngine.js'

const WRITE_ROLES = new Set(['site engineer', 'field inspector', 'super admin'])

function actorId(req) {
  return Number(req.user?.uid || req.user?.user_id || req.user?.id || 0)
}

function actorRole(req) {
  return String(req.user?.user_role || req.user?.role || '').trim().toLowerCase()
}

function inspectionIdOf(req, res) {
  const id = Number(req.params.inspectionId)
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ success: false, message: 'Invalid inspection id.' })
    return 0
  }
  return id
}

async function loadEditableInspection(req, res, db = pool) {
  const id = inspectionIdOf(req, res)
  if (!id) return null
  const role = actorRole(req)
  if (!WRITE_ROLES.has(role)) {
    res.status(403).json({ success: false, message: 'You do not have permission for this action.' })
    return null
  }
  const state = await buildTwinStateLite(db, id)
  if (!state) {
    res.status(404).json({ success: false, message: 'Inspection not found.' })
    return null
  }
  if (!state.editable) {
    res.status(409).json({
      success: false,
      message: 'This inspection is already submitted or approved and cannot be changed.',
    })
    return null
  }
  return { id }
}

async function buildTwinStateLite(db, id) {
  const [rows] = await db.query(
    'SELECT status, bmc_inspection_status, bmc_user FROM bridge_inspection WHERE bridge_inspection_id = ? LIMIT 1',
    [id],
  )
  const r = rows[0]
  if (!r) return null
  const bmc = String(r.bmc_inspection_status || '').trim().toLowerCase()
  const status = String(r.status || '').trim().toLowerCase()
  const submitted = Number(r.bmc_user || 0) > 0 && bmc === 'no' && status === 'confirmed'
  return { editable: bmc !== 'approved' && status !== 'approved' && status !== 'closed' && !submitted }
}

async function inTransaction(fn) {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const out = await fn(conn)
    if (out && out.ok === false) await conn.rollback()
    else await conn.commit()
    return out
  } catch (e) {
    try {
      await conn.rollback()
    } catch {
      /* ignore */
    }
    throw e
  } finally {
    conn.release()
  }
}

function fail(res, e) {
  console.error('[twin]', e?.message || e)
  return res.status(500).json({ success: false, message: 'Server error. Please try again.' })
}

export function createTwinRouter() {
  const router = Router()

  router.get('/inspection_twin/:inspectionId/state', requireAuth, async (req, res) => {
    try {
      const id = inspectionIdOf(req, res)
      if (!id) return
      const state = await buildTwinState(pool, id)
      if (!state) return res.status(404).json({ success: false, message: 'Inspection not found.' })
      return res.json({ success: true, data: state })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.post('/inspection_twin/:inspectionId/prefill', requireAuth, async (req, res) => {
    try {
      const ctx = await loadEditableInspection(req, res)
      if (!ctx) return
      const out = await inTransaction((conn) => prefillFromPrevious(conn, ctx.id, actorId(req)))
      auditLog('twin.prefill', { inspection_id: ctx.id, ok: out.ok, copied: out.copied }, req)
      return res.json({ success: true, data: out })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.post('/inspection_twin/:inspectionId/part/:part/verify', requireAuth, async (req, res) => {
    try {
      const part = String(req.params.part || '')
      if (!TWIN_PARTS[part]) return res.status(400).json({ success: false, message: 'Unknown part.' })
      const ctx = await loadEditableInspection(req, res)
      if (!ctx) return
      const out = await inTransaction((conn) =>
        verifyPart(conn, ctx.id, part, {
          ratingId: Number(req.body?.rating_id || 0),
          carryDistress: req.body?.carry_distress !== false,
          userId: actorId(req),
        }),
      )
      auditLog('twin.verify', { inspection_id: ctx.id, part, ok: out.ok, code: out.code }, req)
      if (!out.ok) return res.status(422).json({ success: false, code: out.code, message: out.message })
      return res.json({ success: true, data: out.summary })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.post('/inspection_twin/:inspectionId/part/:part/distress', requireAuth, async (req, res) => {
    try {
      const part = String(req.params.part || '')
      if (!TWIN_PARTS[part]) return res.status(400).json({ success: false, message: 'Unknown part.' })
      const ctx = await loadEditableInspection(req, res)
      if (!ctx) return
      const out = await inTransaction((conn) => pinDistress(conn, ctx.id, part, req.body || {}, actorId(req)))
      if (!out.ok) return res.status(422).json({ success: false, code: out.code, message: out.message })
      auditLog('twin.distress.add', { inspection_id: ctx.id, part, distress_id: out.id }, req)
      return res.json({ success: true, data: { id: out.id } })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.delete('/inspection_twin/:inspectionId/distress/:distressId', requireAuth, async (req, res) => {
    try {
      const ctx = await loadEditableInspection(req, res)
      if (!ctx) return
      const distressId = Number(req.params.distressId)
      if (!Number.isInteger(distressId) || distressId <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid distress id.' })
      }
      const done = await removeDistress(pool, ctx.id, distressId, actorId(req))
      if (!done) return res.status(404).json({ success: false, message: 'Distress not found.' })
      auditLog('twin.distress.remove', { inspection_id: ctx.id, distress_id: distressId }, req)
      return res.json({ success: true })
    } catch (e) {
      return fail(res, e)
    }
  })


  // ---------------------------------------------------------------- Visual Inventory (new bridge)
  const bridgeIdOf = (req, res) => {
    const id = Number(req.params.bridgeId)
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, message: 'Invalid bridge id.' })
      return 0
    }
    return id
  }

  async function loadEditableBridge(req, res) {
    const id = bridgeIdOf(req, res)
    if (!id) return null
    if (!WRITE_ROLES.has(actorRole(req))) {
      res.status(403).json({ success: false, message: 'You do not have permission for this action.' })
      return null
    }
    const [rows] = await pool.query('SELECT status, bmc_status FROM bridge WHERE bridge_id = ? LIMIT 1', [id])
    if (!rows[0]) {
      res.status(404).json({ success: false, message: 'Bridge not found.' })
      return null
    }
    if (!bridgeIsEditable(rows[0])) {
      res.status(409).json({
        success: false,
        message: 'This bridge is already sent to BMC or approved and cannot be changed here.',
      })
      return null
    }
    return { id }
  }

  router.get('/bridge_twin/:bridgeId/state', requireAuth, async (req, res) => {
    try {
      const id = bridgeIdOf(req, res)
      if (!id) return
      const state = await buildInventoryState(pool, id)
      if (!state) return res.status(404).json({ success: false, message: 'Bridge not found.' })
      return res.json({ success: true, data: state })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.get('/bridge_twin/:bridgeId/candidates', requireAuth, async (req, res) => {
    try {
      const id = bridgeIdOf(req, res)
      if (!id) return
      return res.json({ success: true, data: await findCloneCandidates(pool, id) })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.post('/bridge_twin/:bridgeId/clone', requireAuth, async (req, res) => {
    try {
      const ctx = await loadEditableBridge(req, res)
      if (!ctx) return
      const sourceId = Number(req.body?.source_bridge_id)
      if (!Number.isInteger(sourceId) || sourceId <= 0) {
        return res.status(400).json({ success: false, message: 'Pick a bridge to copy from.' })
      }
      const out = await inTransaction((conn) => cloneInventory(conn, ctx.id, sourceId, actorId(req)))
      auditLog('twin.inventory.clone', { bridge_id: ctx.id, source: sourceId, ok: out.ok }, req)
      if (!out.ok) return res.status(422).json({ success: false, code: out.code, message: out.message })
      return res.json({ success: true, data: out.summary })
    } catch (e) {
      return fail(res, e)
    }
  })

  router.post('/bridge_twin/:bridgeId/step/:step/confirm', requireAuth, async (req, res) => {
    try {
      const ctx = await loadEditableBridge(req, res)
      if (!ctx) return
      const out = await inTransaction((conn) =>
        confirmInventoryStep(conn, ctx.id, String(req.params.step || ''), actorId(req)),
      )
      auditLog('twin.inventory.confirm', { bridge_id: ctx.id, step: req.params.step, ok: out.ok }, req)
      if (!out.ok) return res.status(422).json({ success: false, code: out.code, message: out.message })
      return res.json({ success: true })
    } catch (e) {
      return fail(res, e)
    }
  })
  return router
}
