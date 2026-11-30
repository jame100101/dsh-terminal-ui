import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { WorkflowRunId } from '@deepseek-ai/dsh-workflow/types'
import { Session, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  MAX_COMPLETED_WORKFLOW_ROWS, applyWorkflowSessionEvent, createWorkflowProjection, foldWorkflowSessionEvents, projectWorkflowSessionDelivery,
} from '../src/workflow-projection'

type WorkflowEvent = Extract<SessionEvent, { type: `tool-workflow/${string}` }>
type WorkflowInput = { [E in WorkflowEvent as E['type']]: Pick<E, 'type' | 'data'> }[WorkflowEvent['type']]

function event(input: WorkflowInput, seq = 0): WorkflowEvent {
  return { ...input, seq: SessionSeq(seq), time: seq }
}

describe('durable workflow projection', () => {
  it('folds a run and member lifecycle into one row', () => {
    const events = [
      event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-a'), name: 'audit' } }, 1),
      event({ type: 'tool-workflow/agent-start', data: { runId: WorkflowRunId('run-a'), seq: 1, label: 'one', phase: 'inspect', childId: SessionId('child-a') } }, 2),
      event({ type: 'tool-workflow/agent-end', data: { runId: WorkflowRunId('run-a'), seq: 1, outcome: 'completed' } }, 3),
      event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('run-a'), stopReason: 'completed' } }, 4),
    ]
    expect([...foldWorkflowSessionEvents(events).values()]).toEqual([{
      id: 'run-a', name: 'audit', status: 'completed', phase: 'inspect', agentsStarted: 1,
    }])
  })

  it('ignores member/end events that cannot prove current-session ownership', () => {
    const current = createWorkflowProjection()
    const projected = applyWorkflowSessionEvent(current, event({ type: 'tool-workflow/agent-start', data: { runId: WorkflowRunId('foreign'), seq: 1, label: 'other', childId: SessionId('child') } }))
    expect(projected).toBe(current)
    expect(applyWorkflowSessionEvent(projected, event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('foreign'), stopReason: 'error' } }, 2))).toBe(current)
  })

  it('maps cancelled and unknown stop reasons without inventing error details', () => {
    const running = applyWorkflowSessionEvent(
      applyWorkflowSessionEvent(createWorkflowProjection(), event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-a'), name: 'audit' } })),
      event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('run-a'), stopReason: 'cancelled' } }),
    )
    expect(running.get('run-a')).toEqual({ id: 'run-a', name: 'audit', status: 'cancelled', agentsStarted: 0 })
    const failed = applyWorkflowSessionEvent(
      applyWorkflowSessionEvent(createWorkflowProjection(), event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-b'), name: 'audit' } })),
      event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('run-b'), stopReason: 'error' } }),
    )
    expect(failed.get('run-b')).toEqual({ id: 'run-b', name: 'audit', status: 'error', agentsStarted: 0 })
  })

  it('fences live durable delivery by exact current Session identity', () => {
    const currentSession = Session.create(SessionId('workflow-current'))
    const foreignSession = Session.create(SessionId('workflow-foreign'))
    const workflows = createWorkflowProjection()
    const start = event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-a'), name: 'audit' } })
    expect(projectWorkflowSessionDelivery(
      currentSession,
      foreignSession,
      workflows,
      start,
    )).toBeNull()
    const accepted = projectWorkflowSessionDelivery(
      currentSession,
      currentSession,
      workflows,
      start,
    )
    expect(accepted?.get('run-a')).toEqual({
      id: 'run-a', name: 'audit', status: 'running', agentsStarted: 0,
    })
    if (accepted === null) throw new Error('expected current run start to open a row')
    const member = projectWorkflowSessionDelivery(
      currentSession,
      currentSession,
      accepted,
      event({ type: 'tool-workflow/agent-start', data: {
        runId: WorkflowRunId('run-a'), seq: 1, label: 'inspect', phase: 'inspect', childId: SessionId('child-a'),
      } }, 1),
    )
    expect(member?.get('run-a')).toMatchObject({ agentsStarted: 1, phase: 'inspect' })
    if (member === null) throw new Error('expected current member start to update the row')
    const completed = projectWorkflowSessionDelivery(
      currentSession,
      currentSession,
      member,
      event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('run-a'), stopReason: 'completed' } }, 2),
    )
    expect(completed?.get('run-a')).toMatchObject({ status: 'completed', agentsStarted: 1 })
  })

  it('rejects a subagent Session stream even when its run id collides with the current projection', () => {
    const parentId = SessionId('workflow-parent')
    const childId = SessionId('workflow-child')
    const parent = Session.create(parentId)
    const child = Session.create(childId, undefined, {
      version: SESSION_FORMAT_VERSION,
      id: childId,
      createdAt: 2,
      isSeeded: false,
      origin: 'subagent',
      parentSession: parentId,
      delegationDepth: 1,
    })
    const current = applyWorkflowSessionEvent(
      createWorkflowProjection(),
      event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-shared'), name: 'parent-run' } }),
    )
    expect(projectWorkflowSessionDelivery(
      parent,
      child,
      current,
      event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-shared'), name: 'child-run' } }),
    )).toBeNull()
    expect(current.get('run-shared')?.name).toBe('parent-run')
  })

  it('resets a new Session and reconstructs a resumed Session from durable history only', () => {
    const history = [
      event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('run-a'), name: 'audit' } }, 1),
      event({ type: 'tool-workflow/agent-start', data: { runId: WorkflowRunId('run-a'), seq: 1, phase: '', label: 'one', childId: SessionId('child') } }, 2),
      event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId('run-a'), stopReason: 'completed' } }, 3),
    ]
    const old = foldWorkflowSessionEvents(history)
    expect(old.size).toBe(1)
    expect(createWorkflowProjection().size).toBe(0)
    expect(foldWorkflowSessionEvents(history).get('run-a')).toEqual({
      id: 'run-a', name: 'audit', status: 'completed', phase: '', agentsStarted: 1,
    })
  })
})

it('retains active runs while bounding 2000 completed workflows identically on replay', () => {
  const events: SessionEvent[] = [event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId('still-running'), name: 'active' } })]
  for (let id = 0; id < 2000; id++) {
    events.push(event({ type: 'tool-workflow/run-start', data: { runId: WorkflowRunId(String(id)), name: '中文🙂' } }))
    events.push(event({ type: 'tool-workflow/run-end', data: { runId: WorkflowRunId(String(id)), stopReason: id % 2 ? 'completed' : 'cancelled' } }))
  }
  let live = createWorkflowProjection()
  for (const entry of events) {
    live = applyWorkflowSessionEvent(live, entry)
    expect(live.size).toBeLessThanOrEqual(MAX_COMPLETED_WORKFLOW_ROWS + 2)
    expect(live.get('still-running')?.status).toBe('running')
  }
  expect(live.size).toBe(MAX_COMPLETED_WORKFLOW_ROWS + 1)
  expect(live.has('0')).toBe(false)
  expect(live.get('1999')?.status).toBe('completed')
  expect(foldWorkflowSessionEvents(events)).toEqual(live)
})
