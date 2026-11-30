/** Read a restored immutable cut through the public observation API. */
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionQueryEngine, SessionLogSnapshot } from '@deepseek-ai/dsh-session-query'

/** A restored fork includes its inherited prefix and subsequent events. Detach both before releasing the observation. */
export async function readTuiSession(query: Pick<SessionQueryEngine, 'observeSession'>, id: SessionId): Promise<SessionLogSnapshot> {
  const cut = await query.observeSession(id, { projectionMode: 'none' })
  try {
    return { session: structuredClone(cut.header), events: structuredClone([...cut.events]), inheritedEventCount: cut.inheritedEventCount }
  } finally {
    cut[Symbol.dispose]()
  }
}
