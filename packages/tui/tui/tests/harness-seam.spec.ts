import { describe, expect, it } from 'vitest'
import { jobsChangeVisibleTo } from '../src/jobs-projection'
import { recordedPreset } from '../src/preset-lifecycle'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'

describe('Harness integration seam', () => {
  it('exposes recordedPreset as header fallback then latest agent-preset/selected', () => {
    const header = { agentPreset: 'standard' }
    expect(recordedPreset(header, [])).toBe('standard')
    expect(recordedPreset(header, [{ type: 'agent-preset/selected', seq: SessionSeq(0), time: 1, data: { agentPreset: 'minimal' } }])).toBe('minimal')
  })

  it('exposes owner-scoped jobs visibility', () => {
    const current = { id: SessionId('current') }
    const foreign = { id: SessionId('foreign') }
    expect(jobsChangeVisibleTo(undefined, current)).toBe(true)
    expect(jobsChangeVisibleTo(current.id, current)).toBe(true)
    expect(jobsChangeVisibleTo(foreign.id, current)).toBe(false)
  })
})
