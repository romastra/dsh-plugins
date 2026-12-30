// Timeline delegation reference helpers.
//
// Reads the live Timeline projection through the public `timeline` service
// (`stateOf(session)`) and builds the concise reference line managers must pass
// to delegated workers. No DSH runtime dependency: callers inject the service.

export const TIMELINE_WORKER_GUIDANCE =
  'The timeline_* tools are manager-only; report progress, blockers, and results to your parent via normal agent message/send_message.'

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const TIMELINE_REFERENCE = /Timeline:\s*tree=[^\s;]+;\s*tasks=/

/** Whether an id can be safely embedded in the comma-separated prompt line. */
export function isSafeTimelineId(value) {
  return typeof value === 'string' && SAFE_ID.test(value)
}

/** Whether a prompt already carries an explicit manager-supplied Timeline line. */
export function hasTimelineReference(prompt) {
  return typeof prompt === 'string' && TIMELINE_REFERENCE.test(prompt)
}

/** Build the one-line Timeline reference for a resolved active tree. */
export function timelineReferenceLine(treeId, taskIds) {
  return `Timeline: tree=${treeId}; tasks=${taskIds.join(',')}`
}

function requiredLine(treeId, taskIds) {
  const tree = isSafeTimelineId(treeId) ? treeId : '<tree-id>'
  const tasks = Array.isArray(taskIds) && taskIds.length > 0 && taskIds.every(isSafeTimelineId)
    ? taskIds.join(',')
    : '<comma-separated task ids>'
  return `Timeline: tree=${tree}; tasks=${tasks}`
}

function blocked(detail, line, extra = '') {
  const followUp = extra === ''
    ? 'Read the current tree with timeline_read or timeline_tasks, then retry with the exact line (or an explicit Timeline reference for the assigned IDs).'
    : extra
  return {
    status: 'blocked',
    line,
    message: `session-dispatcher: ${detail} Add this line to the subagent prompt and retry: ${line} ${followUp}`,
  }
}

/**
 * Resolve the active Timeline tree and its task ids for one session.
 *
 * @param {object | undefined | null} service - live `timeline` service.
 * @param {object | undefined | null} session - calling manager's Session.
 * @returns {{ status: 'inactive' } | { status: 'ok', treeId: string, taskIds: string[], line: string } |
 *   { status: 'blocked', line: string, message: string }}
 *   `inactive` means no Timeline plugin or no active tree; callers leave the prompt untouched.
 */
export function resolveActiveTimeline(service, session) {
  if (service === undefined || service === null) return { status: 'inactive' }
  if (typeof service.stateOf !== 'function') {
    return blocked(
      'Timeline is active but its session state reader (timeline.stateOf) is unavailable.',
      requiredLine(),
    )
  }
  if (session === undefined || session === null || typeof session !== 'object') {
    return blocked(
      'Timeline is active but the calling session is unavailable, so its state cannot be determined safely.',
      requiredLine(),
    )
  }

  let state
  try {
    state = service.stateOf(session)
  } catch (error) {
    const reason = typeof error?.message === 'string' ? error.message : String(error)
    return blocked(`Timeline state for this session could not be read (${reason}).`, requiredLine())
  }
  if (state === null || state === undefined || typeof state !== 'object') {
    return blocked('Timeline returned no readable state for this session.', requiredLine())
  }
  const view = state.view
  if (view === null || view === undefined || typeof view !== 'object' || !Array.isArray(view.trees)) {
    return blocked('Timeline state has no readable task tree view.', requiredLine())
  }

  const activeTreeId = view.activeTreeId
  if (activeTreeId === null) return { status: 'inactive' }
  if (activeTreeId === undefined) {
    if (view.trees.length === 0) return { status: 'inactive' }
    return blocked('Timeline state lists task trees but does not identify the active tree.', requiredLine())
  }
  if (!isSafeTimelineId(activeTreeId)) {
    return blocked('The active Timeline tree id is missing or contains unsafe characters.', requiredLine())
  }

  const tree = view.trees.find((item) => item !== null && typeof item === 'object' && item.id === activeTreeId)
  if (tree === undefined) {
    return blocked(
      `The active Timeline tree "${activeTreeId}" was not found in this session's Timeline state.`,
      requiredLine(activeTreeId),
    )
  }
  if (!Array.isArray(tree.tasks)) {
    return blocked(
      `The active Timeline tree "${activeTreeId}" has no readable task list.`,
      requiredLine(activeTreeId),
    )
  }

  const taskIds = []
  const seen = new Set()
  for (const task of tree.tasks) {
    if (task === null || typeof task !== 'object') {
      return blocked(
        `The active Timeline tree "${activeTreeId}" contains an unreadable task entry.`,
        requiredLine(activeTreeId),
      )
    }
    if (task.status === 'retired') continue
    if (!isSafeTimelineId(task.id)) {
      return blocked(
        `The active Timeline tree "${activeTreeId}" contains a task id that is missing or unsafe to inject.`,
        requiredLine(activeTreeId),
      )
    }
    if (!seen.has(task.id)) {
      seen.add(task.id)
      taskIds.push(task.id)
    }
  }
  if (taskIds.length === 0) {
    return blocked(
      `The active Timeline tree "${activeTreeId}" has no active task ids to reference.`,
      requiredLine(activeTreeId),
      'Add tasks with timeline_tasks or include an explicit Timeline reference with the assigned IDs, then retry.',
    )
  }

  const line = timelineReferenceLine(activeTreeId, taskIds)
  return { status: 'ok', treeId: activeTreeId, taskIds, line }
}

/** Append the reference line and worker-report guidance once, preserving the original prompt. */
export function appendTimelineReference(prompt, line) {
  return `${prompt}${prompt === '' ? '' : '\n\n'}${line}\n${TIMELINE_WORKER_GUIDANCE}`
}
