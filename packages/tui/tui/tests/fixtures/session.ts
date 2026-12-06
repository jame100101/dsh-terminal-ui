import { buildSessionHeader, checkSessionLog, type SessionHeaderMeta, type SessionId } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

export function createTestSession(id: SessionId, meta?: SessionHeaderMeta): Session {
  const log = checkSessionLog(id, buildSessionHeader(id, meta), undefined, undefined, 'snapshot')
  return Session.fromData(new ArraySessionData(log), { mode: 'create' })
}
