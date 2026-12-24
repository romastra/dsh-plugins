/**
 * Pure decision rules for giving one Session its Workspace's default
 * permission mode. Kept free of Cordis and I/O so the behaviour is testable.
 */

/**
 * Whether a Session has never started a conversation.
 *
 * The Host's `sessionListMetadata` projection is authoritative: it turns
 * `blank` false on the first `turn/start`. Compositions without that unit fall
 * back to the header, where genuinely fresh Sessions are the only unseeded,
 * un-forked, non-inheriting ones.
 *
 * @param header - the Session header.
 * @param inheritedEventCount - events inherited from a fork prefix.
 * @param listMetadata - `sessionListMetadata` value, when available.
 * @returns true when the Session has not started a turn.
 */
export function isBlankSession(header, inheritedEventCount, listMetadata) {
  if (header?.origin === 'subagent') return false
  if (listMetadata !== undefined && listMetadata !== null && typeof listMetadata.blank === 'boolean') {
    return listMetadata.blank
  }
  return header?.isSeeded !== true
    && header?.parentSession === undefined
    && Number(inheritedEventCount ?? 0) === 0
}

/**
 * Decide whether one Agent creation should receive the Workspace's default mode.
 *
 * @param input - Session facts, the resolved Workspace, and the saved mode.
 * @returns `{ apply: true, preset }` or `{ apply: false, reason }`.
 */
export function decideWorkspaceMode({
  header, inheritedEventCount, listMetadata, workspaceId, savedPreset, availablePresets,
}) {
  if (header?.origin === 'subagent') return { apply: false, reason: 'subagent' }
  if (!isBlankSession(header, inheritedEventCount, listMetadata)) return { apply: false, reason: 'conversation-started' }
  if (typeof workspaceId !== 'string' || workspaceId === '') return { apply: false, reason: 'no-workspace' }
  if (typeof savedPreset !== 'string' || savedPreset === '') return { apply: false, reason: 'workspace-default-unset' }
  if (!Array.isArray(availablePresets) || !availablePresets.includes(savedPreset)) {
    return { apply: false, reason: 'preset-unavailable' }
  }
  return { apply: true, reason: 'workspace-default', preset: savedPreset }
}
