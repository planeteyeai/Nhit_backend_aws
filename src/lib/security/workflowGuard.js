/**
 * Mass-assignment guard for approval-workflow columns.
 *
 * Generic save endpoints copy any request key that matches a real column. Without this guard a
 * Site Engineer could PUT { bmc_inspection_status: 'Approved' } and approve their own work.
 * Reviewers (BMC / Super Admin) keep full control; everyone else may only set the values the
 * normal "save / submit for approval" UI flow sends.
 */
import { auditLog } from './audit.js'

const RULES = {
  bridge: {
    // column → allowed values for non-reviewers (null = never writable by non-reviewers)
    bmc_status: ['No'],
    status: ['Pending', 'Completed'],
    bmc_user: null,
    bmc_status_updated_on: null,
    created_by: null,
  },
  bridge_inspection: {
    bmc_inspection_status: ['No'],
    status: ['Pending', 'Confirmed'],
    bmc_user: null,
    bmc_inspection_status_date: null,
    created_by: null,
  },
}

/**
 * Remove workflow fields the caller may not set. Mutates and returns `patch`.
 * @param {'bridge'|'bridge_inspection'} table
 * @param {Record<string, unknown>} patch
 * @param {{ isReviewer: boolean, req?: import('express').Request, keep?: string[] }} ctx
 */
export function applyWorkflowFieldGuard(table, patch, { isReviewer, req = null, keep = [] } = {}) {
  const rules = RULES[table]
  if (!rules || !patch || typeof patch !== 'object' || isReviewer) return patch
  const stripped = []
  for (const [col, allowed] of Object.entries(rules)) {
    if (!Object.prototype.hasOwnProperty.call(patch, col)) continue
    if (keep.includes(col)) continue
    const value = patch[col]
    if (allowed === null || !allowed.includes(String(value ?? '').trim())) {
      delete patch[col]
      stripped.push(col)
    }
  }
  if (stripped.length) {
    auditLog('authz.workflow_fields_stripped', { table, fields: stripped }, req, 'warn')
  }
  return patch
}
