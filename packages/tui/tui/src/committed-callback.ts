import { useLayoutEffect, useRef } from 'react'

/**
 * Event handler with a stable identity and only the latest committed closure.
 * Keep the forwarding closure outside the component's lexical scope: interleaved
 * useCallback dependencies can otherwise chain old render contexts indefinitely.
 * Only use for events, never for values computed during render.
 */
export function useCommittedCallback<Args extends unknown[], Result>(handler: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  const forward = useRef<((...args: Args) => Result) | null>(null)
  if (forward.current === null) forward.current = (...args) => latest.current(...args)
  return forward.current
}
