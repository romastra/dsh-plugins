// Host half of session-dispatcher: per-session tool mask, pinned subagent
// route, custom presets, Agent Teamwork toggle, and an orchestration nudge.
//
// The plugin owns one store (lib/store.js), one registry surface wrapper and
// per-agent guards (lib/surface.js), one system-prompt section, and one
// Typert Remote namespace (`sessionDispatcher`) whose methods answer with
// snapshots or `{ ok: false, error }` failures. Every optional host service
// is resolved defensively: absence degrades a feature, never activation.

import {
  BUILTIN_PRESETS,
  PACKAGE_NAME,
  REMOTE_NAMESPACE,
  parseBoolean,
  parsePresetInput,
  parseRecord,
  parseRevision,
  parseSessionId,
  parseSessionPatch,
  createDescriptors,
} from './src/protocol.js'
import { createStore } from './lib/store.js'
import {
  authorizeConfiguredRoutes,
  inspectPinnedEffort,
  pinnedEffortConflictMessage,
} from './lib/route-catalog.js'
import {
  installGuard,
  installSurface,
  isDelegatedChild,
  normalizeAllowedRoutes,
  routeIsAllowed,
} from './lib/surface.js'

export const name = PACKAGE_NAME
export const inject = ['tools', 'agents', 'sessions']

const CORDIS_ORIGINAL = Symbol.for('cordis.original')
const GUIDANCE_TEXT =
  'Prefer delegating independent or substantial work to `subagent` rather than doing everything yourself. ' +
  'Use other tools mainly for coordination, quick checks, and integrating results. ' +
  'Before calling `subagent` with an explicit `provider`, `model`, or `reasoning_effort`, call `list_subagent_models` first (with provider and model when checking reasoning efforts) and use only the advertised values. ' +
  'If session-dispatcher has pinned this session\'s subagent route, call `subagent` without `provider`, `model`, or `reasoning_effort`; the pinned route is applied automatically and conflicting fields are rejected. ' +
  'Change a pinned route or effort only through the session-dispatcher UI/API (the dispatch button), never by editing storage or JSON files by hand. ' +
  'If you get `UNSUPPORTED_REASONING_EFFORT` or `ACP_CONFIG_UNSUPPORTED`, do not retry blindly and do not silently switch to another model or effort: fix the pinned effort/setting through the dispatcher or report the exact error to the user. ' +
  'When a `run_code` program passes a long prompt or script, never place unescaped backticks (`) or `${...}` inside a template literal: escape ` as \\` and `${` as `\\${`, or build the text from an array of single-quoted lines joined with newlines, or read it from a file (String.raw still terminates at an unescaped backtick). ' +
  'If `run_code` fails with `Expected a semicolon`, that is a syntax error in your own run_code program (most often an unescaped backtick in a template literal), not a failure of the subagent or tool: fix the escaping and retry. ' +
  'Use `send_message` to continue an existing subagent that already has suitable context instead of creating duplicates; verify subagent results before relying on them, and when only waiting for subagents to finish remains, end your turn instead of polling.'
const PROMPT_SECTION_NAME = 'session-dispatcher:orchestration'
const WEB_SEARCH_PROMPT_NAME = 'session-dispatcher:web-search'
const WEB_SEARCH_REMINDER_TEXT =
  'When a question may depend on current or external information, use `web_search` before answering from memory. ' +
  'Do not search when the available context already answers the question.'
const PROMPT_ORDER_FALLBACK = 500

const failure = (code, message) => ({ ok: false, error: { code, message } })
const errorMessage = (error) => (typeof error?.message === 'string' ? error.message : String(error))
const isMissingCode = (error) =>
  ['SESSION_QUERY_SESSION_NOT_FOUND', 'not-found', 'session-not-found'].includes(error?.code)

function optionalService(ctx, serviceName) {
  try {
    return ctx.get?.(serviceName) ?? ctx[serviceName]
  } catch {
    return undefined
  }
}

function definitionProperties(definition) {
  const parameters = definition?.parameters
  if (parameters !== null && typeof parameters === 'object') {
    if (parameters.properties !== null && typeof parameters.properties === 'object') {
      return parameters.properties
    }
    if (Object.hasOwn(parameters, 'provider') || Object.hasOwn(parameters, 'model')) return parameters
  }
  for (const key of ['inputSchema', 'schema']) {
    const schema = definition?.[key]
    if (schema !== null && typeof schema === 'object' &&
        schema.properties !== null && typeof schema.properties === 'object') {
      return schema.properties
    }
  }
  return undefined
}

export function apply(ctx, config) {
  const warn = (message) => {
    try { ctx.logger?.warn?.(`session-dispatcher: ${message}`) } catch { /* logging must not break hooks */ }
  }
  const background = (operation) => { void Promise.resolve(operation).catch((error) => warn(errorMessage(error))) }

  let disposed = false
  const disposers = []
  const remember = (handle) => {
    if (typeof handle === 'function') disposers.push(handle)
    else if (typeof handle?.[Symbol.dispose] === 'function') disposers.push(() => handle[Symbol.dispose]())
    else if (typeof handle?.dispose === 'function') disposers.push(() => handle.dispose())
  }
  const legacyEffects = typeof ctx.get !== 'function'
  const own = (setup, label) => {
    try {
      if (legacyEffects && typeof ctx.effect === 'function') ctx.effect(setup, label)
      else remember(setup())
    } catch (error) {
      warn(`cannot install ${label}: ${errorMessage(error)}`)
    }
  }
  const listen = (...args) => {
    try {
      const handle = ctx.on(...args)
      if (!legacyEffects) remember(handle)
      return handle
    } catch (error) {
      warn(`cannot listen: ${errorMessage(error)}`)
      return undefined
    }
  }
  const runDisposers = async () => {
    const pending = []
    while (disposers.length > 0) {
      try {
        const result = disposers.pop()()
        if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
          pending.push(result.catch((error) => warn(`cleanup failed: ${errorMessage(error)}`)))
        }
      } catch (error) {
        warn(`cleanup failed: ${errorMessage(error)}`)
      }
    }
    await Promise.all(pending)
  }

  const store = createStore({ ctx, logger: ctx.logger })
  background(store.ready)

  const agentsService = () => optionalService(ctx, 'agents') ?? ctx.agents
  const getAgent = (sessionId) => {
    try {
      return agentsService()?.get?.(sessionId)
    } catch {
      return undefined
    }
  }
  const listAgents = () => {
    try {
      const agents = agentsService()
      if (typeof agents?.list === 'function') return [...agents.list()]
      if (typeof agents?.values === 'function') return [...agents.values()]
      if (typeof agents?.[Symbol.iterator] === 'function') return [...agents]
    } catch (error) {
      warn(`cannot list agents: ${errorMessage(error)}`)
    }
    return []
  }

  // --- subagent model selection (optional service, resolved live) ----------
  const readSubagentRoutes = async () => {
    try {
      const service = optionalService(ctx, 'subagentModelSelection')
      if (service === undefined || service === null) {
        return { available: false, reason: 'subagentModelSelection service is unavailable', routes: [] }
      }
      if (service.allowedRoutes === undefined) {
        return { available: false, reason: 'subagentModelSelection.allowedRoutes is unavailable', routes: [] }
      }
      const raw = typeof service.allowedRoutes === 'function'
        ? await service.allowedRoutes()
        : service.allowedRoutes
      const normalized = normalizeAllowedRoutes(raw)
      // The Host allowlist is authoritative. `llm.listModels()` is a cached
      // picker probe (temporary cwd for ACP providers) and is not proof that a
      // configured route is unauthorized; see lib/route-catalog.js.
      const configured = authorizeConfiguredRoutes(normalized.routes)
      return {
        ...normalized,
        routes: configured.routes,
        unavailable: configured.unavailable,
        liveChecked: false,
      }
    } catch (error) {
      return { available: false, reason: errorMessage(error), routes: [], unavailable: [], liveChecked: false }
    }
  }

  const checkPinnedEffort = (route) => inspectPinnedEffort(route, optionalService(ctx, 'llm'))

  // --- tool surface (installed once, globally) ------------------------------
  let surface
  try {
    surface = installSurface({
      tools: ctx.tools ?? optionalService(ctx, 'tools'),
      getRecord: (sessionId) => store.getRecord(sessionId),
      getAllowedRoutes: async () => {
        const live = await readSubagentRoutes()
        return live.available ? live.routes : undefined
      },
      getEffortStatus: checkPinnedEffort,
      getTimeline: () => optionalService(ctx, 'timeline'),
    })
    remember(() => surface.dispose())
  } catch (error) {
    warn(`cannot install tool surface: ${errorMessage(error)}`)
    surface = { dispose: () => {}, catalog: () => [] }
  }

  const rawToolList = (scope) => {
    const toolsService = ctx.tools ?? optionalService(ctx, 'tools')
    if (toolsService === undefined || toolsService === null) return []
    const target = toolsService[CORDIS_ORIGINAL] ?? toolsService
    try {
      if (typeof target.definitions === 'function') return target.definitions(scope) ?? []
      if (typeof target.registrations?.getAll === 'function') return target.registrations.getAll(scope) ?? []
      if (typeof target.getAll === 'function') return target.getAll(scope) ?? []
    } catch (error) {
      warn(`cannot read tool catalog: ${errorMessage(error)}`)
    }
    return []
  }

  // --- per-agent guards -------------------------------------------------------
  const guards = new Map()
  const unregisterGuard = (agent) => {
    const id = agent?.id
    if (typeof id !== 'string') return
    const entry = guards.get(id)
    if (entry === undefined || (agent !== undefined && entry.agent !== agent)) return
    guards.delete(id)
    try { entry.dispose() } catch (error) { warn(`cannot lift guard for ${id}: ${errorMessage(error)}`) }
  }
  const registerGuard = (agent) => {
    if (disposed || agent === undefined || agent === null || isDelegatedChild(agent)) return
    if (typeof agent.id !== 'string' || agent.id === '') return
    const existing = guards.get(agent.id)
    if (existing?.agent === agent) return
    if (existing !== undefined) unregisterGuard(existing.agent)
    try {
      const dispose = installGuard({
        agent,
        getRecord: (sessionId) => store.getRecord(sessionId),
      })
      guards.set(agent.id, { agent, dispose })
    } catch (error) {
      warn(`cannot install guard for ${agent.id}: ${errorMessage(error)}`)
    }
  }

  listen('agent/created', async (payload) => {
    const agent = payload?.agent ?? payload
    try {
      await store.ready
      if (disposed) return
      registerGuard(agent)
    } catch (error) {
      warn(`cannot register guard: ${errorMessage(error)}`)
    }
  })
  listen('agent/disposed', (payload) => {
    try {
      unregisterGuard(payload?.agent ?? payload)
    } catch (error) {
      warn(`cannot unregister guard: ${errorMessage(error)}`)
    }
  })
  background(store.ready.then(() => {
    if (disposed) return
    for (const agent of listAgents()) registerGuard(agent)
  }))

  // --- snapshot ---------------------------------------------------------------
  const agentTeamSnapshot = async (sessionId, liveAgent) => {
    const unavailable = (reason) => ({ available: false, enabled: false, reason })
    const service = optionalService(ctx, 'agentTeams')
    if (service === undefined || service === null) return unavailable('agentTeams service is unavailable')
    if (liveAgent === undefined || liveAgent === null) return unavailable('agent is not live')
    if (isDelegatedChild(liveAgent)) return unavailable('agent is not a root agent')
    if (typeof service.isEnabled !== 'function') return unavailable('agentTeams.isEnabled is unavailable')
    try {
      const enabled = await service.isEnabled(liveAgent)
      return { available: true, enabled: enabled === true, reason: null }
    } catch (error) {
      return unavailable(errorMessage(error))
    }
  }

  const snapshot = async (sessionId) => {
    await store.ready
    const record = store.getRecord(sessionId)
    const liveAgent = getAgent(sessionId)

    let definitions
    if (liveAgent !== undefined && liveAgent !== null) {
      try {
        const cataloged = surface.catalog(liveAgent)
        definitions = Array.isArray(cataloged) ? cataloged : rawToolList(liveAgent)
      } catch {
        definitions = rawToolList(liveAgent)
      }
    } else {
      definitions = rawToolList(undefined)
    }

    const seen = new Set()
    const tools = []
    let subagentRouteCapable = false
    let subagentDefinition
    for (const definition of definitions ?? []) {
      const toolName = definition?.name
      if (typeof toolName !== 'string' || toolName === '' || seen.has(toolName)) continue
      seen.add(toolName)
      tools.push({
        name: toolName,
        description: typeof definition.description === 'string' ? definition.description : '',
      })
      if (toolName === 'subagent' && subagentDefinition === undefined) subagentDefinition = definition
    }
    if (subagentDefinition !== undefined) {
      const properties = definitionProperties(subagentDefinition)
      subagentRouteCapable = properties !== undefined &&
        Object.hasOwn(properties, 'provider') && Object.hasOwn(properties, 'model')
    }

    const routes = await readSubagentRoutes()
    const pinnedRoute = record?.subagent ?? null
    const pinnedUnavailable = pinnedRoute && routes.available && !routeIsAllowed(pinnedRoute, routes.routes)
      ? {
          provider: pinnedRoute.provider,
          model: pinnedRoute.model,
          reason: (routes.unavailable ?? []).find(
            (entry) => entry.provider === pinnedRoute.provider && entry.model === pinnedRoute.model,
          )?.reason ?? `subagent route ${pinnedRoute.provider}/${pinnedRoute.model} is not currently authorized`,
        }
      : null
    // Pinned-effort diagnostics for existing records: inspect live exact-route
    // metadata but never rewrite the stored pin here. Only a non-empty
    // advertised list that excludes the pin is reported as incompatible.
    const pinnedEffortCheck = pinnedRoute?.reasoningEffort
      ? await checkPinnedEffort(pinnedRoute)
      : { status: 'none', pinnedEffort: '', available: [] }
    const pinnedEffortMessage = pinnedEffortCheck.status === 'invalid'
      ? pinnedEffortConflictMessage(pinnedRoute, pinnedEffortCheck, 'use')
      : null
    const pinnedEffortUnavailable = pinnedEffortMessage === null
      ? null
      : {
          provider: pinnedRoute.provider,
          model: pinnedRoute.model,
          pinnedEffort: pinnedEffortCheck.pinnedEffort,
          available: [...pinnedEffortCheck.available],
          ...(pinnedEffortCheck.defaultEffort === undefined ? {} : { defaultEffort: pinnedEffortCheck.defaultEffort }),
          message: pinnedEffortMessage,
        }
    const presets = [
      ...BUILTIN_PRESETS.map((preset) => ({
        id: preset.id,
        name: preset.name,
        builtin: true,
        tools: [...preset.tools],
        guidance: preset.guidance === true,
        webSearchReminder: preset.webSearchReminder === true,
      })),
      ...store.listCustomPresets().map((preset) => ({
        id: preset.id,
        name: preset.name,
        builtin: false,
        tools: [...preset.tools],
        guidance: preset.guidance === true,
        webSearchReminder: preset.webSearchReminder === true,
      })),
    ]

    return {
      sessionId,
      record: record === null ? null : parseRecord(record),
      revision: store.revisionOf(sessionId),
      storageReady: store.storageReady(),
      tools,
      presets,
      presetsRevision: store.presetsRevision(),
      subagentRoutes: {
        available: routes.available,
        reason: routes.reason,
        routes: routes.routes.map((route) => ({ provider: route.provider, model: route.model })),
        unavailable: (routes.unavailable ?? []).map((entry) => ({
          provider: entry.provider,
          model: entry.model,
          reason: entry.reason,
        })),
        liveChecked: routes.liveChecked === true,
      },
      subagentRouteUnavailable: pinnedUnavailable,
      subagentEffort: {
        status: pinnedEffortCheck.status,
        pinnedEffort: pinnedEffortCheck.pinnedEffort ? pinnedEffortCheck.pinnedEffort : null,
        available: [...(pinnedEffortCheck.available ?? [])],
        ...(pinnedEffortCheck.defaultEffort === undefined ? {} : { defaultEffort: pinnedEffortCheck.defaultEffort }),
        ...(pinnedEffortMessage === null ? {} : { message: pinnedEffortMessage }),
      },
      subagentEffortUnavailable: pinnedEffortUnavailable,
      agentTeam: await agentTeamSnapshot(sessionId, liveAgent),
      subagentRouteCapable,
    }
  }

  // A live lookup wins; when no registry can answer definitively the session
  // id alone is enough (cold sessions are validated by their durable id).
  const validateSessionExists = async (sessionId) => {
    try {
      const liveAgent = getAgent(sessionId)
      if (liveAgent !== undefined && liveAgent !== null) return null
      const sessions = optionalService(ctx, 'sessions') ?? ctx.sessions
      const liveLookup = typeof sessions?.get === 'function' || typeof sessions?.has === 'function'
      if (liveLookup) {
        const found = typeof sessions.get === 'function'
          ? await sessions.get(sessionId)
          : await sessions.has(sessionId)
        if (found) return null
      }
      const query = optionalService(ctx, 'sessionQuery')
      if (typeof query?.inspectSession === 'function') {
        try {
          return await query.inspectSession(sessionId, () => true)
            ? null
            : failure('SESSION_NOT_FOUND', 'Session does not exist')
        } catch (error) {
          if (isMissingCode(error)) return failure('SESSION_NOT_FOUND', 'Session does not exist')
          warn(`session lookup failed: ${errorMessage(error)}`)
          return null
        }
      }
      return liveLookup ? failure('SESSION_NOT_FOUND', 'Session does not exist') : null
    } catch (error) {
      warn(`session lookup failed: ${errorMessage(error)}`)
      return null
    }
  }

  const parseCall = (parse) => {
    try {
      return { value: parse() }
    } catch (error) {
      return { error: failure('INVALID_ARGUMENT', errorMessage(error)) }
    }
  }

  const remote = {
    async get(sessionId) {
      const parsed = parseCall(() => parseSessionId(sessionId))
      if (parsed.error) return parsed.error
      const invalid = await validateSessionExists(parsed.value)
      if (invalid) return invalid
      return snapshot(parsed.value)
    },

    async set(sessionId, patch, expectedRevision) {
      const parsedSession = parseCall(() => parseSessionId(sessionId))
      if (parsedSession.error) return parsedSession.error
      const parsedPatch = parseCall(() => parseSessionPatch(patch))
      if (parsedPatch.error) return parsedPatch.error
      const parsedRevision = parseCall(() => parseRevision(expectedRevision))
      if (parsedRevision.error) return parsedRevision.error
      const invalid = await validateSessionExists(parsedSession.value)
      if (invalid) return invalid
      if (Object.hasOwn(parsedPatch.value, 'subagent') && parsedPatch.value.subagent !== null) {
        const route = parsedPatch.value.subagent
        const authorization = await readSubagentRoutes()
        const label = `${route.provider}/${route.model}`
        if (!authorization.available) {
          return failure(
            'INVALID_ARGUMENT',
            `subagent route ${label} cannot be saved: ${authorization.reason ?? 'model selection is unavailable'}`,
          )
        }
        if (!routeIsAllowed(route, authorization.routes)) {
          const unavailable = (authorization.unavailable ?? []).find(
            (entry) => entry.provider === route.provider && entry.model === route.model,
          )
          return failure(
            'INVALID_ARGUMENT',
            unavailable === undefined
              ? `subagent route ${label} is not in the allowed routes`
              : `subagent route ${label} cannot be saved: ${unavailable.reason}`,
          )
        }
        // Validate a pinned reasoning effort only when DSH advertises a
        // non-empty effort list. Missing/stale metadata is unknown and allowed;
        // DSH then performs the final effort validation at call time.
        if (route.reasoningEffort) {
          const effort = await checkPinnedEffort(route)
          if (effort.status === 'invalid') {
            return failure('INVALID_ARGUMENT', pinnedEffortConflictMessage(route, effort, 'save'))
          }
        }
      }
      const result = await store.setRecord(parsedSession.value, parsedPatch.value, parsedRevision.value)
      if (result.ok === false) return result
      return snapshot(parsedSession.value)
    },

    async clear(sessionId, expectedRevision) {
      const parsedSession = parseCall(() => parseSessionId(sessionId))
      if (parsedSession.error) return parsedSession.error
      const parsedRevision = parseCall(() => parseRevision(expectedRevision))
      if (parsedRevision.error) return parsedRevision.error
      const invalid = await validateSessionExists(parsedSession.value)
      if (invalid) return invalid
      const result = await store.clearRecord(parsedSession.value, parsedRevision.value)
      if (result.ok === false) return result
      return snapshot(parsedSession.value)
    },

    async savePreset(sessionId, preset, expectedRevision) {
      const parsedSession = parseCall(() => parseSessionId(sessionId))
      if (parsedSession.error) return parsedSession.error
      const parsedPreset = parseCall(() => parsePresetInput(preset))
      if (parsedPreset.error) return parsedPreset.error
      const parsedRevision = parseCall(() => parseRevision(expectedRevision))
      if (parsedRevision.error) return parsedRevision.error
      const invalid = await validateSessionExists(parsedSession.value)
      if (invalid) return invalid
      const result = await store.savePreset(parsedSession.value, parsedPreset.value, parsedRevision.value)
      if (result.ok === false) return result
      return snapshot(parsedSession.value)
    },

    async deletePreset(sessionId, id, expectedRevision) {
      const parsedSession = parseCall(() => parseSessionId(sessionId))
      if (parsedSession.error) return parsedSession.error
      const parsedId = parseCall(() => {
        if (typeof id !== 'string' || id.trim() === '') throw new TypeError('presetId must be a non-empty string')
        return id
      })
      if (parsedId.error) return parsedId.error
      const parsedRevision = parseCall(() => parseRevision(expectedRevision))
      if (parsedRevision.error) return parsedRevision.error
      const invalid = await validateSessionExists(parsedSession.value)
      if (invalid) return invalid
      const result = await store.deletePreset(parsedSession.value, parsedId.value, parsedRevision.value)
      if (result.ok === false) return result
      return snapshot(parsedSession.value)
    },

    async setAgentTeam(sessionId, enabled) {
      const parsedSession = parseCall(() => parseSessionId(sessionId))
      if (parsedSession.error) return parsedSession.error
      const parsedEnabled = parseCall(() => parseBoolean(enabled, 'enabled'))
      if (parsedEnabled.error) return parsedEnabled.error
      const service = optionalService(ctx, 'agentTeams')
      if (service === undefined || service === null || typeof service.setEnabled !== 'function') {
        return failure('AGENT_TEAM_UNAVAILABLE', 'agentTeams service is unavailable')
      }
      const agent = getAgent(parsedSession.value)
      if (agent === undefined || agent === null) {
        return failure('AGENT_TEAM_UNAVAILABLE', 'agent is not live')
      }
      if (isDelegatedChild(agent)) {
        return failure('AGENT_TEAM_UNAVAILABLE', 'agent is not a root agent')
      }
      try {
        await service.setEnabled(agent, parsedEnabled.value)
      } catch (error) {
        return failure('AGENT_TEAM_FAILED', errorMessage(error))
      }
      return { agentTeam: { available: true, enabled: parsedEnabled.value } }
    },
  }

  // --- Typert Remote namespace --------------------------------------------------
  const mountRemote = () => {
    const typert = optionalService(ctx, 'typert')
    if (typeof ctx.provide !== 'function' || typeof typert?.register !== 'function') {
      warn('Typert Remote is unavailable; session-dispatcher remote calls will not be served')
      return
    }
    // Remote methods always resolve: unexpected failures become failure objects.
    const guarded = (fn) => async (...args) => {
      try {
        return await fn(...args)
      } catch (error) {
        return failure('INTERNAL_ERROR', errorMessage(error))
      }
    }
    const service = {
      get: guarded(remote.get),
      set: guarded(remote.set),
      clear: guarded(remote.clear),
      savePreset: guarded(remote.savePreset),
      deletePreset: guarded(remote.deletePreset),
      setAgentTeam: guarded(remote.setAgentTeam),
    }
    // The gateway checks the ordinary public property and the original object's identity.
    service.typertRemote = Object.freeze({
      service,
      serviceKey: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
    })
    let unprovide
    let unregister
    try {
      unprovide = ctx.provide(REMOTE_NAMESPACE, service)
      unregister = typert.register({
        package: PACKAGE_NAME,
        face: 'host',
        schemas: [],
        model: { services: [], events: [], objects: [] },
        invocations: createDescriptors(),
      })
    } catch (error) {
      warn(`cannot mount Typert Remote: ${errorMessage(error)}`)
      // Release whichever half mounted before the failure.
      try { if (typeof unregister === 'function') unregister() } catch { /* already failing */ }
      try { if (typeof unprovide === 'function') unprovide() } catch { /* already failing */ }
      return
    }
    remember(async () => {
      const settle = (handle) => {
        try { return Promise.resolve(typeof handle === 'function' ? handle() : handle?.dispose?.()) }
        catch (error) { return Promise.reject(error) }
      }
      await Promise.allSettled([settle(unregister), settle(unprovide)])
    })
  }
  own(mountRemote, 'session-dispatcher: remote')

  // --- system prompt section -----------------------------------------------------
  const promptText = (context) => {
    try {
      const sessionId = context?.session?.id ??
        context?.scope?.session?.id ??
        context?.scope?.id ??
        context?.agent?.session?.id ??
        context?.agent?.id
      if (typeof sessionId !== 'string' || sessionId === '') return ''
      const agent = context?.agent ?? getAgent(sessionId)
      const subject = agent ?? context?.scope ?? context?.session
      if (subject !== undefined && subject !== null && isDelegatedChild(subject)) return ''
      if (agent === undefined || agent === null) {
        // Without a live agent the scope/session header is the only depth signal.
        if (isDelegatedChild(context?.scope) || isDelegatedChild(context?.session)) return ''
      }
      const record = store.getRecord(sessionId)
      return record?.guidance === true ? GUIDANCE_TEXT : ''
    } catch {
      return ''
    }
  }
  const webSearchPromptText = (context) => {
    try {
      const sessionId = context?.session?.id ??
        context?.scope?.session?.id ??
        context?.scope?.id ??
        context?.agent?.session?.id ??
        context?.agent?.id
      if (typeof sessionId !== 'string' || sessionId === '') return ''
      const agent = context?.agent ?? getAgent(sessionId)
      const subject = agent ?? context?.scope ?? context?.session
      if (subject !== undefined && subject !== null && isDelegatedChild(subject)) return ''
      if (agent === undefined || agent === null) {
        if (isDelegatedChild(context?.scope) || isDelegatedChild(context?.session)) return ''
      }
      const record = store.getRecord(sessionId)
      if (record?.webSearchReminder !== true) return ''
      if (record.toolsMask?.enabled === true) {
        const allowed = Array.isArray(record.toolsMask.allowed) ? record.toolsMask.allowed : []
        if (!allowed.includes('web_search')) return ''
      }
      if (agent !== undefined && agent !== null) {
        try {
          const catalog = surface.catalog(agent)
          if (Array.isArray(catalog) && catalog.length > 0 &&
              !catalog.some((definition) => definition?.name === 'web_search')) return ''
        } catch { /* tool availability is advisory here */ }
      }
      return WEB_SEARCH_REMINDER_TEXT
    } catch {
      return ''
    }
  }
  const installPrompt = () => {
    const systemPrompt = optionalService(ctx, 'systemPrompt')
    if (systemPrompt === undefined || systemPrompt === null) return
    let order = PROMPT_ORDER_FALLBACK
    try {
      const resolved = systemPrompt.getSectionOrder?.('SUBAGENT_DELEGATION') ??
        systemPrompt.getContextOrder?.('SUBAGENT_DELEGATION')
      if (typeof resolved === 'number' && Number.isFinite(resolved)) order = resolved
    } catch {
      order = PROMPT_ORDER_FALLBACK
    }
    const install = (name, sectionOrder, text) => {
      try {
        if (typeof systemPrompt.section === 'function') {
          remember(systemPrompt.section({ name, order: sectionOrder, text }))
        } else if (typeof systemPrompt.context === 'function') {
          remember(systemPrompt.context({
            name,
            order: sectionOrder,
            interpolate: false,
            text,
          }))
        }
      } catch (error) {
        warn(`cannot install system prompt section ${name}: ${errorMessage(error)}`)
      }
    }
    install(PROMPT_SECTION_NAME, order, promptText)
    install(WEB_SEARCH_PROMPT_NAME, order + 1, webSearchPromptText)
  }
  own(installPrompt, 'session-dispatcher: system prompt')

  // --- lifecycle ------------------------------------------------------------------
  let cleanupPromise
  const cleanupAll = () => {
    if (cleanupPromise) return cleanupPromise
    disposed = true
    cleanupPromise = (async () => {
      for (const entry of [...guards.values()]) {
        try { entry.dispose() } catch { /* best effort */ }
      }
      guards.clear()
      await runDisposers()
      await store.close().catch((error) => warn(`cannot close store: ${errorMessage(error)}`))
    })()
    return cleanupPromise
  }
  if (typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => cleanupAll, 'session-dispatcher: lifecycle')
    } catch (error) {
      warn(`cannot register lifecycle effect: ${errorMessage(error)}`)
    }
  }
  own(() => () => {
    for (const entry of [...guards.values()]) {
      try { entry.dispose() } catch { /* best effort */ }
    }
    guards.clear()
  }, 'session-dispatcher: guards')
}
