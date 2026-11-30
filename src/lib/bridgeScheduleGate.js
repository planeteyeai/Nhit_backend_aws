/**
 * Schedule is allowed only when the bridge is free for a new cycle:
 * - no Active regular/adhoc schedule waiting (unless that cycle’s inspection is already approved), and
 * - no open inspection (pending / ongoing / awaiting BMC / rejected).
 *
 * Allowed when:
 * - first schedule (no Active schedule, no inspection), or
 * - previous inspection fully BMC-approved / closed (stale Active schedule rows do not block).
 *
 * Rejected inspections are corrected in place — no new schedule.
 */

function norm(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '')
}

function isActiveScheduleStatus(value) {
  const s = norm(value || 'active')
  return s === 'active' || s === ''
}

function inspectionAllowsNewSchedule(latest) {
  if (!latest) return false
  const status = norm(latest.status)
  const bmc = norm(latest.bmc_inspection_status || 'no')
  if (status === 'closed') return true
  return status === 'approved' && bmc === 'approved'
}

/**
 * @param {import('mysql2/promise').Pool} pool
 * @param {number} bridgeId
 * @param {() => Promise<string>} getInspectionIdColumn
 */
export async function getBridgeScheduleGate(pool, bridgeId, getInspectionIdColumn) {
  const id = Number(bridgeId)
  if (!id) {
    return { allowed: false, reason: 'Invalid bridge id', latest: null, schedules: null }
  }

  const idCol = await getInspectionIdColumn()
  const [[regRows], [adhocRows], [inspRows]] = await Promise.all([
    pool.query(
      `SELECT si_id, status FROM schedule_inspecion
       WHERE bridge_id = ? ORDER BY si_id DESC LIMIT 1`,
      [id],
    ),
    pool.query(
      `SELECT adhoc_inspecion_id, status FROM schedule_adhoc_inspecion
       WHERE bridge_id = ? ORDER BY adhoc_inspecion_id DESC LIMIT 1`,
      [id],
    ),
    pool.query(
      `SELECT \`${idCol}\` AS inspection_id, status, bmc_inspection_status, created_on
       FROM bridge_inspection
       WHERE bridge_id = ?
       ORDER BY \`${idCol}\` DESC
       LIMIT 1`,
      [id],
    ),
  ])

  const regular = regRows[0] || null
  const adhoc = adhocRows[0] || null
  const latest = inspRows[0] || null
  const regularActive = Boolean(regular && isActiveScheduleStatus(regular.status))
  const adhocActive = Boolean(adhoc && isActiveScheduleStatus(adhoc.status))
  const schedules = {
    regular_si_id: regular?.si_id ?? null,
    regular_status: regular?.status ?? null,
    regular_active: regularActive,
    adhoc_id: adhoc?.adhoc_inspecion_id ?? null,
    adhoc_status: adhoc?.status ?? null,
    adhoc_active: adhocActive,
  }

  const cycleComplete = inspectionAllowsNewSchedule(latest)

  // Active schedule locks until this cycle’s inspection is approved.
  // Stale Active rows after approval must not keep buttons locked.
  if ((regularActive || adhocActive) && !cycleComplete) {
    return {
      allowed: false,
      reason:
        'A schedule is already active for this bridge. Both schedule actions stay locked until the inspection is approved.',
      latest,
      schedules,
    }
  }

  if (!latest) {
    return { allowed: true, reason: null, latest: null, schedules }
  }

  if (cycleComplete) {
    return { allowed: true, reason: null, latest, schedules }
  }

  const status = norm(latest.status)
  const bmc = norm(latest.bmc_inspection_status || 'no')

  if (bmc === 'rejected') {
    return {
      allowed: false,
      reason:
        'Inspection was rejected. Correct and resubmit the same inspection — new schedule is blocked until it is approved.',
      latest,
      schedules,
    }
  }

  if (status === 'approved' && bmc !== 'approved') {
    return {
      allowed: false,
      reason:
        'Inspection is waiting for BMC approval. New schedule is blocked until it is approved.',
      latest,
      schedules,
    }
  }

  return {
    allowed: false,
    reason:
      'An inspection is already in progress for this bridge. New schedule is blocked until it is approved.',
    latest,
    schedules,
  }
}
