// Authorization of configured subagent routes.
//
// `subagentModelSelection.allowedRoutes()` (the Host's `allowedModels` setting)
// is the authorization ceiling. It is deliberately NOT intersected with
// `llm.listModels(provider)`:
//
//   - for ACP providers that catalog is a ModelPicker probe cached for up to
//     ten minutes and started in a disposable temporary working directory;
//   - OpenCode's provider catalog / active provider mode is workspace-scoped,
//     so a probe in a temp directory can legitimately advertise only the bundled
//     `opencode/*` models while the session's own working directory advertises
//     the configured `opencode-go/*` models (and vice versa);
//   - the probe also races OpenCode's configuration load and may first return
//     a partial fallback catalog that is replaced seconds later.
//
// Treating such a catalog as an authorization oracle caused false
// "subagent route ... is not currently authorized" blocks of pinned routes.
// Real model validity is enforced where the model is actually used: DSH passes
// the route to the subagent runtime, and the ACP adapter reconciles it against
// the real session's advertised `configOptions` before any prompt is sent.
//
// This module therefore validates only the configured route shape. It never
// substitutes another route and reports malformed entries instead of dropping
// them silently.

/**
 * Validate configured routes without consulting any live catalog.
 *
 * @param {readonly object[]} routes Configured allowed routes.
 * @returns {{ routes: object[], unavailable: {provider: string, model: string, reason: string}[], checked: false }}
 */
export function authorizeConfiguredRoutes(routes) {
  if (!Array.isArray(routes) || routes.length === 0) {
    return { routes: [], unavailable: [], checked: false }
  }
  const valid = []
  const unavailable = []
  for (const route of routes) {
    const providerId = route?.provider
    const modelId = route?.model
    if (typeof providerId !== 'string' || providerId === '' ||
        typeof modelId !== 'string' || modelId === '') {
      unavailable.push({
        provider: String(providerId ?? ''),
        model: String(modelId ?? ''),
        reason: 'subagent route has no provider or model',
      })
      continue
    }
    valid.push(route)
  }
  return { routes: valid, unavailable, checked: false }
}

/**
 * @deprecated Use {@link authorizeConfiguredRoutes}. Kept as a compatible
 * export; the `llm` argument is intentionally ignored and never awaited.
 */
export function filterLiveRoutes(routes, _llm) {
  return authorizeConfiguredRoutes(routes)
}

// ---------------------------------------------------------------------------
// Pinned reasoning effort vs. the model's advertised efforts
// ---------------------------------------------------------------------------
//
// A route may pin `reasoningEffort`. DSH validates that effort against the
// model's advertised reasoning metadata and rejects an unsupported value with
// UNSUPPORTED_REASONING_EFFORT. The metadata is optional and may be incomplete
// while an ACP catalog is still loading or cached from a fallback probe, so:
//
//   - a NON-EMPTY advertised list that excludes the pinned effort is evidence
//     of an incompatible dispatcher pin (not a verdict about the model);
//   - absent/empty metadata is UNKNOWN: we never block or rewrite a legacy pin
//     solely because metadata is missing; DSH performs the final validation
//     and a rejection is translated into an actionable dispatcher message;
//   - model selection metadata is read per exact route via
//     `llm.resolveModelInfo()` (with a listModels fallback for compatibility);
//     listModels is never used as a route authorization oracle.

const errorMessage = (error) => (typeof error?.message === 'string' ? error.message : String(error))

function uniqueEffortIds(reasoning) {
  if (reasoning === null || typeof reasoning !== 'object' || !Array.isArray(reasoning.efforts)) return []
  const ids = []
  for (const entry of reasoning.efforts) {
    const raw = typeof entry === 'string' ? entry : entry?.id
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (id !== '' && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * Extract advertised reasoning efforts from an LlmResolvedModelInfo-shaped
 * object. Returns null when metadata is absent or empty (unknown), never an
 * empty "supported efforts" list.
 */
export function advertisedReasoningEfforts(modelInfo) {
  const efforts = uniqueEffortIds(modelInfo?.reasoning)
  if (efforts.length === 0) return null
  const defRaw = modelInfo?.reasoning?.defaultEffort
  const defaultEffort = typeof defRaw === 'string' && defRaw.trim() !== '' ? defRaw.trim() : undefined
  return { efforts, ...(defaultEffort === undefined ? {} : { defaultEffort }) }
}

/** Classify one pinned effort against model metadata that is already available. */
export function classifyPinnedEffort(pinnedEffort, modelInfo) {
  const pinned = typeof pinnedEffort === 'string' ? pinnedEffort.trim() : ''
  if (pinned === '') return { status: 'none', pinnedEffort: '', available: [] }
  const advertised = advertisedReasoningEfforts(modelInfo)
  if (advertised === null) {
    return {
      status: 'unknown',
      pinnedEffort: pinned,
      available: [],
      reason: 'DSH advertised no reasoning efforts for this model (metadata may be incomplete or stale)',
    }
  }
  const base = {
    pinnedEffort: pinned,
    available: advertised.efforts,
    ...(advertised.defaultEffort === undefined ? {} : { defaultEffort: advertised.defaultEffort }),
  }
  if (advertised.efforts.includes(pinned)) return { status: 'valid', ...base }
  return {
    status: 'invalid',
    ...base,
    reason: `pinned reasoningEffort "${pinned}" is not among the efforts currently advertised by DSH: ` +
      `${advertised.efforts.join(', ')}`,
  }
}

/**
 * Read exact-route reasoning metadata from the live DSH LLM service and compare
 * the pinned effort with it. Never rejects a route at this layer: callers
 * decide between a clear save/use error (status "invalid") and passing through
 * to DSH (status "unknown").
 */
export async function inspectPinnedEffort(route, llm) {
  const pinnedEffort = typeof route?.reasoningEffort === 'string' ? route.reasoningEffort.trim() : ''
  if (pinnedEffort === '') return { status: 'none', pinnedEffort: '', available: [] }
  const provider = route?.provider
  const model = route?.model
  if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') {
    return { status: 'unknown', pinnedEffort, available: [], reason: 'route has no provider or model' }
  }
  let lastReason
  let lastError
  if (llm !== null && llm !== undefined && typeof llm.resolveModelInfo === 'function') {
    try {
      const info = await llm.resolveModelInfo(provider, model)
      const classified = classifyPinnedEffort(pinnedEffort, info)
      if (classified.status !== 'unknown') return classified
      lastReason = classified.reason
    } catch (error) {
      lastError = error
    }
  }
  if (llm !== null && llm !== undefined && typeof llm.listModels === 'function') {
    try {
      const listed = await llm.listModels(provider)
      const entry = Array.isArray(listed) ? listed.find((candidate) => candidate?.id === model) : undefined
      if (entry !== undefined) {
        const classified = classifyPinnedEffort(pinnedEffort, entry)
        if (classified.status !== 'unknown') return classified
        lastReason = classified.reason
      }
    } catch (error) {
      lastError ??= error
    }
  }
  return {
    status: 'unknown',
    pinnedEffort,
    available: [],
    reason: lastReason ?? (lastError === undefined
      ? 'DSH advertised no reasoning metadata for this model'
      : `reasoning metadata could not be read: ${errorMessage(lastError)}`),
  }
}

function effortSummary(effortInfo) {
  const available = Array.isArray(effortInfo?.available) && effortInfo.available.length > 0
    ? effortInfo.available.join(', ')
    : 'none advertised'
  const defaultEffort = typeof effortInfo?.defaultEffort === 'string' && effortInfo.defaultEffort !== ''
    ? `; adapter default: ${effortInfo.defaultEffort}`
    : ''
  return `${available}${defaultEffort}`
}

/** Actionable message for a pinned effort the current DSH metadata does not offer. */
export function pinnedEffortConflictMessage(route, effortInfo, phase = 'use') {
  const label = `${route?.provider ?? '?'}/${route?.model ?? '?'}`
  const pinned = effortInfo?.pinnedEffort ?? route?.reasoningEffort ?? '?'
  const action = 'Open the dispatcher (dispatch) for this session and choose an advertised effort or ' +
    '"Adapter default" to clear the effort pin.'
  if (phase === 'save') {
    return `subagent route ${label} cannot be saved with pinned reasoningEffort "${pinned}": ` +
      `DSH currently advertises these efforts for this model: ${effortSummary(effortInfo)}. ` +
      'This is a session-dispatcher pinned-setting conflict, not a model failure. ' + action
  }
  return `session-dispatcher: pinned reasoningEffort "${pinned}" for ${label} is not compatible with the ` +
    `efforts currently advertised by DSH (${effortSummary(effortInfo)}). ` +
    'This is the pinned session-dispatcher setting, not a model failure; the model was not substituted. ' + action
}

/**
 * Message used when DSH itself rejected the pinned effort at call time. This is
 * the safe path when metadata was missing/stale and therefore not pre-blocked.
 */
export function runtimePinnedEffortErrorMessage(route, effortInfo) {
  const label = `${route?.provider ?? '?'}/${route?.model ?? '?'}`
  const pinned = effortInfo?.pinnedEffort ?? route?.reasoningEffort ?? '?'
  const advertised = Array.isArray(effortInfo?.available) && effortInfo.available.length > 0
    ? `DSH currently advertises: ${effortSummary(effortInfo)}.`
    : 'DSH currently advertises no reasoning metadata for this model; the catalog may be incomplete or stale.'
  return `session-dispatcher: subagent ${label} was rejected with the pinned reasoningEffort "${pinned}" ` +
    `(pinned in session-dispatcher settings, not a model verdict). ${advertised} ` +
    'No model or effort was substituted. Open the dispatcher (dispatch) for this session and clear the effort pin ' +
    '("Adapter default") or choose an advertised effort, then retry.'
}

/** Whether a runtime failure is the reasoning-effort rejection this guard explains. */
export function isPinnedEffortRejection(error) {
  const code = error?.code
  const message = errorMessage(error)
  if (code === 'UNSUPPORTED_REASONING_EFFORT') return true
  if (code === 'ACP_CONFIG_UNSUPPORTED' && /reasoning|effort/i.test(message)) return true
  return /UNSUPPORTED_REASONING_EFFORT|does not support reasoning effort|does not allow reasoning effort/i.test(message)
}
