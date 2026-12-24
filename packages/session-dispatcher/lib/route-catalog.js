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
