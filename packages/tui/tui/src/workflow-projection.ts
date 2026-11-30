/**
 * Durable workflow projection for the TUI. The workflow tool records its
 * top-level lifecycle in the calling Session; this module folds those events
 * identically for replay and live session-event delivery.
 * @module @deepseek-ai/dsh-tui/src/workflow-projection
 */

import type {} from '@deepseek-ai/dsh-tool-workflow/types'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { WorkflowRow } from './store'

/** Display history only; active runs and the official session log are never evicted. */
export const MAX_COMPLETED_WORKFLOW_ROWS = 256

export function createWorkflowProjection(): Map<string, WorkflowRow> {
  return new Map()
}

/**
 * Apply one durable workflow event. Unknown or out-of-order updates leave the
 * projection unchanged; a member event cannot invent a run absent its start.
 * @param current - current rows.
 * @param event - session event to fold.
 * @returns the updated map, or the same map when the event is unrelated.
 */
export function applyWorkflowSessionEvent(
  current: Map<string, WorkflowRow>,
  event: SessionEvent,
): Map<string, WorkflowRow> {
  if (event.type !== 'tool-workflow/run-start' && event.type !== 'tool-workflow/agent-start' && event.type !== 'tool-workflow/run-end') return current
  const id = event.data.runId
  if (event.type === 'tool-workflow/run-start') {
    return new Map(current).set(id, { id, name: event.data.name, status: 'running', agentsStarted: 0 })
  }
  const row = current.get(id)
  if (row === undefined) return current
  const next = new Map(current)
  if (event.type === 'tool-workflow/agent-start') {
    return next.set(id, { ...row, agentsStarted: row.agentsStarted + 1,
      ...(event.data.phase === undefined ? {} : { phase: event.data.phase }) })
  }
  const reason = event.data.stopReason
  next.delete(id)
  next.set(id, { ...row, status: reason === 'completed' || reason === 'cancelled' ? reason : 'error' })
  let completed = [...next.values()].filter(entry => entry.status !== 'running').length
  for (const [key, entry] of next) {
    if (completed <= MAX_COMPLETED_WORKFLOW_ROWS) break
    if (entry.status !== 'running') { next.delete(key); completed -= 1 }
  }
  return next
}

/**
 * Replay all durable workflow events in log order.
 * @param events - session events from one session.
 * @returns the workflow rows owned by that session.
 */
export function foldWorkflowSessionEvents(events: readonly SessionEvent[]): Map<string, WorkflowRow> {
  let current = createWorkflowProjection()
  for (const event of events) current = applyWorkflowSessionEvent(current, event)
  return current
}

/**
 * Apply one durable delivery only when its exact Session is the surface owner.
 * Unknown events return null without publishing. Process-global workflow
 * events are deliberately excluded because they carry no parent Session.
 * @param owner - exact Session currently owned by the TUI surface.
 * @param source - Session carried by the global dispatch event.
 * @param workflows - current durable rows.
 * @param event - delivered Session event.
 * @returns replacement rows, or null when the delivery is foreign/unrelated.
 */
export function projectWorkflowSessionDelivery(
  owner: Session,
  source: Session,
  workflows: Map<string, WorkflowRow>,
  event: SessionEvent,
): Map<string, WorkflowRow> | null {
  if (source !== owner) return null
  const nextWorkflows = applyWorkflowSessionEvent(workflows, event)
  if (nextWorkflows === workflows) return null
  return nextWorkflows
}
