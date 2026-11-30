/**
 * Shift+Tab file-policy cycling. Legacy terminals emit CSI Z without an event
 * phase; Kitty can emit press, repeat, and release reports. Only an accepted
 * press changes policy, and that change completes before a following Enter.
 * @module @deepseek-ai/dsh-tui/src/permission-cycle
 */

export interface PermissionKey {
  readonly shift?: boolean
  readonly tab?: boolean
  readonly return?: boolean
  readonly eventType?: 'press' | 'repeat' | 'release'
}

export function isPermissionCycleKey(input: string, key: PermissionKey): boolean {
  if (key.return || input.includes('\r') || input.includes('\n')) return false
  if (key.eventType === 'release' || key.eventType === 'repeat') return false
  return (key.shift === true && key.tab === true) || input === '\x1b[Z'
}

/**
 * One cycle per accepted Shift+Tab press. Kitty release/repeat reports are
 * rejected by {@link isPermissionCycleKey}; each separate legacy CSI-Z is a
 * distinct key press. The action runs synchronously so a following Enter
 * cannot cancel or defer an already accepted permission change.
 */
export class PermissionCycleGate {
  request(input: string, key: PermissionKey, cycle: () => void): boolean {
    if (!isPermissionCycleKey(input, key)) return false
    cycle()
    return true
  }
}
