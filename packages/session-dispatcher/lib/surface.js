// Model-facing tool surface: per-session tool masking and subagent route pinning.
//
// The registry source is wrapped in place (legacy `definitions` or the current
// `registrations.getAll`, plus the `registered`/`get` lookup), the same way the
// orchestrator tool surface does it, so native and PTC roots both see the
// filtered list without any `tools/change` event. Filtering only applies to a
// root agent with a stored record; delegated children are never filtered here.
// When the record pins a subagent route, the `subagent` definition is replaced
// (in the returned list only) by a projected clone whose parameters no longer
// offer provider/model/reasoning_effort and whose execute injects the pinned
// route after re-validating it against the live model-selection service.

import {
  isPinnedEffortRejection,
  pinnedEffortConflictMessage,
  runtimePinnedEffortErrorMessage,
} from './route-catalog.js'
import { augmentRunCodeBatchResult, augmentRunCodeError } from './ptc-diagnostics.js'
import {
  appendTimelineReference,
  hasTimelineReference,
  resolveActiveTimeline,
} from './timeline.js'

const CORDIS_ORIGINAL = Symbol.for('cordis.original')
const SURFACE = Symbol.for('session-dispatcher.toolSurface')
const PRIOR_SURFACE = Symbol.for('dsh-orchestrator.toolSurface')
const ROUTE_KEYS = new Set(['provider', 'model', 'reasoning_effort'])

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const errorMessage = (error) => (typeof error?.message === 'string' ? error.message : String(error))

/** Whether the subject is a delegated child (persisted header depth or live subagent depth). */
export function isDelegatedChild(subject) {
  if (subject === null || subject === undefined || typeof subject === 'string') return false
  const persisted = subject?.session?.header?.delegationDepth ?? subject?.header?.delegationDepth
  const runtime = subject?.options?.subagentDepth
  const floor = Number.isSafeInteger(persisted) && persisted > 0 ? persisted : 0
  const live = Number.isSafeInteger(runtime) && runtime > 0 ? runtime : 0
  return Math.max(floor, live) > 0
}

/** Root agents are gated; delegated children never are. */
export function isRootAgent(subject) {
  return !isDelegatedChild(subject)
}

export function sessionIdOf(scope) {
  if (typeof scope === 'string') return scope === '' ? undefined : scope
  return scope?.session?.id ?? scope?.sessionId ?? scope?.id ?? undefined
}

/**
 * Resolve the stored record for a scope. `getRecord` may key by session id
 * (the store) or by agent object (test fakes); try the id first, then the
 * subject itself, and never let a resolver throw break tool listing.
 */
export function recordForScope(getRecord, scope) {
  if (typeof getRecord !== 'function' || scope === undefined || scope === null) return null
  const attempts = []
  const sessionId = sessionIdOf(scope)
  if (sessionId !== undefined) attempts.push(sessionId)
  if (scope !== sessionId) attempts.push(scope)
  for (const attempt of attempts) {
    try {
      const record = getRecord(attempt)
      if (record !== null && record !== undefined) return record
    } catch {
      // A resolver that only understands the other shape may throw; try the next.
    }
  }
  return null
}

function createResolvers(getRecord, isRootFn) {
  const rootOf = (scope) => {
    if (typeof isRootFn === 'function') {
      try {
        return isRootFn(scope) === true
      } catch {
        // fall through to the built-in depth check
      }
    }
    return isRootAgent(scope)
  }
  const recordOf = (scope) => recordForScope(getRecord, scope)
  return { rootOf, recordOf }
}

function normalizeRouteEntry(entry) {
  if (entry === null || typeof entry !== 'object') return null
  const provider = typeof entry.provider === 'string' ? entry.provider.trim() : ''
  const model = typeof entry.model === 'string' ? entry.model.trim() : ''
  if (provider === '' || model === '') return null
  const effortRaw = entry.reasoningEffort ?? entry.reasoning_effort
  const reasoningEffort = typeof effortRaw === 'string' ? effortRaw.trim() : ''
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

/**
 * Normalize whatever `subagentModelSelection.allowedRoutes()` returns into
 * `{ available, reason, routes }` with detached route objects. Accepts a bare
 * array, `{ routes }`, `{ allowedRoutes }`, or an explicit availability flag.
 */
export function normalizeAllowedRoutes(raw) {
  const unavailable = (reason) => ({ available: false, reason, routes: [] })
  if (raw === null || raw === undefined || raw === false) {
    return unavailable('subagent model selection is unavailable or disabled')
  }
  if (Array.isArray(raw)) {
    return { available: true, reason: null, routes: normalizeRouteList(raw) }
  }
  if (typeof raw === 'object') {
    if (raw.available === false || raw.enabled === false) {
      const reason = typeof raw.reason === 'string' && raw.reason !== ''
        ? raw.reason
        : 'subagent model selection is disabled'
      return unavailable(reason)
    }
    const list = raw.routes ?? raw.allowedRoutes ?? raw.allowed
    if (Array.isArray(list)) return { available: true, reason: null, routes: normalizeRouteList(list) }
    return unavailable('subagent model selection did not return any routes')
  }
  return unavailable('subagent model selection is unavailable or disabled')
}

function normalizeRouteList(list) {
  const seen = new Set()
  const routes = []
  for (const entry of list) {
    const route = normalizeRouteEntry(entry)
    if (route === null) continue
    const key = `${route.provider}\0${route.model}\0${route.reasoningEffort ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    routes.push(route)
  }
  return routes
}

/**
 * Whether a pinned route is currently authorized. Provider and model must
 * match an allowed entry; a reasoning effort constrains the match only when
 * both the pinned route and the allowed entry name one.
 */
export function routeIsAllowed(route, routes) {
  if (route === null || typeof route !== 'object' || !route.provider || !route.model) return false
  if (!Array.isArray(routes)) return false
  return routes.some((allowed) =>
    allowed.provider === route.provider && allowed.model === route.model &&
    (!allowed.reasoningEffort || !route.reasoningEffort ||
      allowed.reasoningEffort === route.reasoningEffort))
}

function stripRouteSchema(schema) {
  if (schema === null || typeof schema !== 'object') return schema
  if (isPlainObject(schema.properties)) {
    const properties = { ...schema.properties }
    for (const key of ROUTE_KEYS) delete properties[key]
    const stripped = { ...schema, properties }
    if (Array.isArray(schema.required)) {
      stripped.required = schema.required.filter((key) => !ROUTE_KEYS.has(key))
    }
    return stripped
  }
  // The parameters value itself may be the properties map.
  if (!Object.hasOwn(schema, 'properties') &&
      (Object.hasOwn(schema, 'provider') || Object.hasOwn(schema, 'model')) &&
      Object.values(schema).every((value) => value !== null && typeof value === 'object')) {
    const properties = { ...schema }
    for (const key of ROUTE_KEYS) delete properties[key]
    return properties
  }
  return schema
}

function nameOf(definition) {
  return typeof definition?.name === 'string' ? definition.name : ''
}

/**
 * Install the masked tool surface on the host registry.
 *
 * @param {object} [options]
 * @param {object} [options.tools] Host tools service (patched via its Cordis original).
 * @param {(sessionId: string) => object | null} [options.getRecord] Live record lookup.
 * @param {(scope: object) => boolean} [options.isRootAgent] Root test; defaults to the depth check.
 * @param {() => unknown} [options.getAllowedRoutes] Live raw allowed-routes source for execute checks.
 * @param {() => object} [options.getSubagentModelSelection] Live model-selection service getter.
 * @param {object} [options.subagentModelSelection] Model-selection service (or bare routes value).
 * @param {unknown} [options.allowedRoutes] Bare allowed-routes value or getter.
 * @param {(route: object) => Promise<object>} [options.getEffortStatus] Live reasoning-effort metadata check for a pinned route.
 * @param {() => object | undefined} [options.getTimeline] Live Timeline service getter (`stateOf(session)` reader).
 * @param {object} [options.timeline] Timeline service (or fake) when not resolved live.
 * @param {object} [options.ctx] Host context used to resolve the model-selection and Timeline services.
 * @returns {{ dispose: () => void, catalog: (scope: object) => object[], guardFor: (agent: object) => Function }}
 */
export function installSurface(options = {}) {
  const {
    tools,
    getRecord,
    isRootAgent: isRootFn,
    getAllowedRoutes,
    getSubagentModelSelection,
    subagentModelSelection,
    allowedRoutes: allowedRoutesOption,
    getEffortStatus,
    getTimeline,
    timeline: timelineOption,
    ctx,
  } = options
  const { rootOf, recordOf } = createResolvers(getRecord, isRootFn)

  const effortStatusFor = async (route) => {
    const unknown = {
      status: 'unknown',
      pinnedEffort: route?.reasoningEffort ?? '',
      available: [],
      reason: 'reasoning-effort metadata is unavailable',
    }
    if (typeof getEffortStatus !== 'function') return unknown
    try {
      const result = await getEffortStatus(route)
      if (result !== null && typeof result === 'object' && typeof result.status === 'string') return result
      return unknown
    } catch (error) {
      return { ...unknown, reason: `reasoning metadata could not be read: ${errorMessage(error)}` }
    }
  }

  const resolveSelectionService = () => {
    if (typeof getSubagentModelSelection === 'function') {
      try { return getSubagentModelSelection() } catch { return undefined }
    }
    if (subagentModelSelection !== undefined) return subagentModelSelection
    if (ctx !== undefined && ctx !== null) {
      try { return ctx.get?.('subagentModelSelection') ?? ctx.subagentModelSelection } catch { return undefined }
    }
    return undefined
  }

  const rawAllowedRoutes = async () => {
    if (typeof getAllowedRoutes === 'function') return getAllowedRoutes()
    if (allowedRoutesOption !== undefined && typeof getSubagentModelSelection !== 'function' &&
        subagentModelSelection === undefined && ctx === undefined) {
      return typeof allowedRoutesOption === 'function' ? allowedRoutesOption() : allowedRoutesOption
    }
    const service = resolveSelectionService()
    if (service === undefined || service === null) return undefined
    if (Array.isArray(service)) return service
    const exposed = service.allowedRoutes
    if (exposed === undefined) return undefined
    return typeof exposed === 'function' ? exposed.call(service) : exposed
  }

  const authorizeRoute = async (route) => {
    let raw
    try {
      raw = await rawAllowedRoutes()
    } catch (error) {
      return { available: false, reason: errorMessage(error), routes: [] }
    }
    return normalizeAllowedRoutes(raw)
  }

  const timelineConfigured = typeof getTimeline === 'function' || timelineOption !== undefined ||
    (ctx !== undefined && ctx !== null)

  const resolveTimelineService = () => {
    if (typeof getTimeline === 'function') {
      try { return getTimeline() } catch { return undefined }
    }
    if (timelineOption !== undefined) return timelineOption
    if (ctx !== undefined && ctx !== null) {
      try { return ctx.get?.('timeline') ?? ctx.timeline } catch { return undefined }
    }
    return undefined
  }

  // Apply Timeline delegation context to the outgoing subagent args. An
  // explicit manager-supplied reference is preserved untouched; an active tree
  // with unreadable/incomplete state blocks the call before any launch.
  const augmentTimelinePrompt = (callArgs, exec) => {
    if (!timelineConfigured) return callArgs
    const prompt = callArgs?.prompt
    if (typeof prompt !== 'string' || hasTimelineReference(prompt)) return callArgs
    const service = resolveTimelineService()
    if (service === undefined || service === null) return callArgs
    const session = exec?.agent?.session ?? exec?.session
    const resolution = resolveActiveTimeline(service, session)
    if (resolution.status === 'inactive') return callArgs
    if (resolution.status === 'blocked') throw new Error(resolution.message)
    return { ...callArgs, prompt: appendTimelineReference(prompt, resolution.line) }
  }

  const projectSubagent = (definition, route) => {
    const pinned = route === null || route === undefined
      ? null
      : {
          provider: route.provider,
          model: route.model,
          ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
        }
    const originalExecute = definition.execute
    const descriptors = Object.getOwnPropertyDescriptors(definition)
    if (pinned !== null) {
      const parameters = Object.hasOwn(descriptors, 'parameters') || 'parameters' in definition
        ? stripRouteSchema(definition.parameters)
        : undefined
      if (parameters !== undefined && parameters !== definition.parameters) {
        descriptors.parameters = { value: parameters, enumerable: true, configurable: true }
      }
      for (const key of ['inputSchema', 'schema']) {
        const value = definition[key]
        if (value !== null && typeof value === 'object' && isPlainObject(value.properties)) {
          const stripped = stripRouteSchema(value)
          if (stripped !== value) descriptors[key] = { value: stripped, enumerable: true, configurable: true }
        }
      }
    }
    if (typeof originalExecute === 'function') {
      descriptors.execute = {
        value: async (args, exec) => {
          const callArgs = args ?? {}
          let merged = callArgs
          if (pinned !== null) {
            const routeLabel = `${pinned.provider}/${pinned.model}`
            const authorization = await authorizeRoute(pinned)
            if (!authorization.available) {
              throw new Error(
                `session-dispatcher: subagent route ${routeLabel} is not currently authorized: ` +
                `${authorization.reason ?? 'subagent model selection is unavailable'}`)
            }
            if (!routeIsAllowed(pinned, authorization.routes)) {
              throw new Error(`session-dispatcher: subagent route ${routeLabel} is not currently authorized`)
            }
            // Never rewrite or drop a pinned effort here. Only a non-empty,
            // currently advertised effort list that excludes the pin blocks
            // early; missing/stale metadata passes through to DSH and a runtime
            // UNSUPPORTED_REASONING_EFFORT is translated below into an actionable
            // dispatcher-setting message.
            if (pinned.reasoningEffort) {
              const effort = await effortStatusFor(pinned)
              if (effort.status === 'invalid') throw new Error(pinnedEffortConflictMessage(pinned, effort, 'use'))
            }
            const check = (key, expected) => {
              if (callArgs[key] !== undefined && String(callArgs[key] ?? '').trim() !== expected) {
                throw new Error(
                  `session-dispatcher: subagent route is pinned to ${routeLabel}; ` +
                  `conflicting ${key} "${String(callArgs[key])}" was rejected`)
              }
            }
            check('provider', pinned.provider)
            check('model', pinned.model)
            const pinnedEffort = pinned.reasoningEffort ?? ''
            check('reasoning_effort', pinnedEffort)
            check('reasoningEffort', pinnedEffort)
            merged = {
              ...callArgs,
              provider: pinned.provider,
              model: pinned.model,
              ...(pinned.reasoningEffort ? { reasoning_effort: pinned.reasoningEffort } : {}),
            }
          }
          merged = augmentTimelinePrompt(merged, exec)
          try {
            return await originalExecute.call(definition, merged, exec)
          } catch (error) {
            if (pinned?.reasoningEffort && isPinnedEffortRejection(error)) {
              const effort = await effortStatusFor(pinned)
              throw new Error(runtimePinnedEffortErrorMessage(pinned, effort))
            }
            throw error
          }
        },
        enumerable: true,
        configurable: true,
        writable: true,
      }
    }
    return Object.defineProperties(Object.create(Object.getPrototypeOf(definition)), descriptors)
  }

  // Wrap run_code so a TypeScript-stripping syntax error carries the line,
  // code frame and caret that DSH rc.5 drops from the tool result. The clone
  // delegates to the original execute unchanged; only the thrown diagnostic is
  // augmented, and only for parser errors (runtime errors pass through).
  const runCodeProjections = new WeakMap()
  const projectRunCode = (definition) => {
    const cached = runCodeProjections.get(definition)
    if (cached !== undefined) return cached
    const originalExecute = definition.execute
    const descriptors = Object.getOwnPropertyDescriptors(definition)
    if (typeof originalExecute === 'function') {
      descriptors.execute = {
        value: async (args, exec) => {
          try {
            return await originalExecute.call(definition, args, exec)
          } catch (error) {
            throw augmentRunCodeError(error, args)
          }
        },
        enumerable: true,
        configurable: true,
        writable: true,
      }
    }
    const clone = Object.defineProperties(Object.create(Object.getPrototypeOf(definition)), descriptors)
    runCodeProjections.set(definition, clone)
    return clone
  }

  // Stable projections: one clone per definition + mask/route key, so the host's
  // declaration reference checks keep holding while a record is unchanged.
  const projections = new WeakMap()
  const projectCached = (definition, route, maskKey = '') => {
    const routeKey = route === null || route === undefined
      ? 'route:none'
      : `${route.provider}/${route.model}/${route.reasoningEffort ?? ''}`
    const key = `${maskKey}|${routeKey}`
    let byKey = projections.get(definition)
    if (byKey === undefined) projections.set(definition, byKey = new Map())
    let tool = byKey.get(key)
    if (tool === undefined) byKey.set(key, tool = projectSubagent(definition, route ?? null))
    return tool
  }

  const filterList = (scope, list) => {
    if (!Array.isArray(list)) return list
    if (scope === undefined || scope === null) return list
    // run_code diagnostics benefit every scoped agent (roots and delegated
    // children) and do not filter or mask any tool.
    let visible = list
    for (let i = 0; i < visible.length; i += 1) {
      const definition = visible[i]
      if (nameOf(definition) !== 'run_code') continue
      const projected = projectRunCode(definition)
      if (projected !== definition) {
        if (visible === list) visible = list.slice()
        visible[i] = projected
      }
    }
    if (!rootOf(scope)) return visible
    const record = recordOf(scope)
    if (record?.toolsMask?.enabled === true) {
      const allowed = new Set(Array.isArray(record.toolsMask.allowed) ? record.toolsMask.allowed : [])
      visible = visible.filter((definition) => {
        const name = nameOf(definition)
        return name === '' || name === 'run_code' || allowed.has(name)
      })
    }
    const pinnedRoute = record?.subagent
    const route = pinnedRoute !== null && pinnedRoute !== undefined &&
      typeof pinnedRoute.provider === 'string' && pinnedRoute.provider !== '' &&
      typeof pinnedRoute.model === 'string' && pinnedRoute.model !== ''
      ? pinnedRoute
      : null
    if (route !== null || timelineConfigured) {
      const allowed = Array.isArray(record?.toolsMask?.allowed) ? record.toolsMask.allowed : []
      const maskKey = record?.toolsMask?.enabled === true ? `mask:${allowed.join('\0')}` : 'mask:off'
      visible = visible.map((definition) =>
        nameOf(definition) === 'subagent' ? projectCached(definition, route, maskKey) : definition)
    }
    return visible
  }

  const target = tools?.[CORDIS_ORIGINAL] ?? tools
  const noop = { dispose: () => {}, catalog: () => [], guardFor: (agent) => installGuard({ agent, getRecord, isRootAgent: isRootFn }) }
  if (target === undefined || target === null) return noop
  const installed = target[SURFACE]
  if (installed !== undefined && typeof installed?.dispose === 'function') {
    return {
      dispose: installed.dispose,
      catalog: typeof installed.catalog === 'function' ? installed.catalog : () => [],
      guardFor: (agent) => installGuard({ agent, getRecord, isRootAgent: isRootFn }),
    }
  }

  const legacy = typeof target.definitions === 'function'
  const source = !legacy && typeof target.registrations?.getAll === 'function' ? target.registrations : target
  const listKey = legacy ? 'definitions' : 'getAll'
  const original = source[listKey]
  if (typeof original !== 'function') return noop

  const priorUnfiltered = target[PRIOR_SURFACE]?.unfiltered
  const unfiltered = (scope) => original.call(source, scope)
  const originalTargetGetAll = typeof target.getAll === 'function' ? target.getAll : undefined

  let disposed = false
  const restore = []
  // PTC root entries (e.g. run_code) are resolved with exact identity from
  // ToolStep.declarations, so a clone would fail `declares()`. Patch the
  // entry's execute method in place instead; its identity and schema stay
  // unchanged, and the original descriptor is restored on dispose. This makes
  // the augmented error materialize in the pipeline BEFORE tool/result is
  // committed to the session, so both the durable log and the next model step
  // receive the line/caret diagnostic.
  const patchedRunCodeEntries = new WeakSet()
  const restoreRunCodeEntries = []
  const patchRunCodeEntry = (entry) => {
    if (entry === null || typeof entry !== 'object' || typeof entry.execute !== 'function' ||
        patchedRunCodeEntries.has(entry)) return
    const originalEntryExecute = entry.execute
    const descriptor = Object.getOwnPropertyDescriptor(entry, 'execute')
    const wrapped = async (args, exec) => {
      try {
        return await originalEntryExecute.call(entry, args, exec)
      } catch (error) {
        throw augmentRunCodeError(error, args)
      }
    }
    try {
      Object.defineProperty(entry, 'execute', {
        value: wrapped,
        configurable: descriptor?.configurable ?? true,
        enumerable: descriptor?.enumerable ?? true,
        writable: descriptor?.writable ?? true,
      })
    } catch {
      return
    }
    patchedRunCodeEntries.add(entry)
    restoreRunCodeEntries.push(() => {
      try {
        if (Object.getOwnPropertyDescriptor(entry, 'execute')?.value !== wrapped) return
        if (descriptor === undefined) delete entry.execute
        else Object.defineProperty(entry, 'execute', descriptor)
      } catch { /* best effort */ }
    })
  }
  const patchRunCodeEntries = (entries) => {
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (nameOf(entry) === 'run_code') patchRunCodeEntry(entry)
      }
    }
    return entries
  }
  const wrap = (owner, key, method) => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key)
    Object.defineProperty(owner, key, {
      value: method,
      configurable: descriptor?.configurable ?? true,
      enumerable: descriptor?.enumerable ?? true,
      writable: descriptor?.writable ?? true,
    })
    restore.push(() => {
      if (Object.getOwnPropertyDescriptor(owner, key)?.value !== method) return
      if (descriptor === undefined) delete owner[key]
      else Object.defineProperty(owner, key, descriptor)
    })
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    try {
      for (const undo of restore.reverse()) undo()
      for (const undo of restoreRunCodeEntries.reverse()) undo()
    } finally {
      if (target[SURFACE]?.dispose === dispose) delete target[SURFACE]
    }
  }

  const catalog = (scope) => {
    const read = typeof priorUnfiltered === 'function' ? priorUnfiltered : unfiltered
    try {
      const list = read.call(source, scope)
      return Array.isArray(list) ? list : []
    } catch {
      try {
        const list = unfiltered(scope)
        return Array.isArray(list) ? list : []
      } catch {
        return []
      }
    }
  }

  try {
    wrap(source, listKey, function (scope, ...args) {
      const receiver = this ?? source
      const list = original.call(receiver, scope, ...args)
      return disposed ? list : filterList(scope, list)
    })

    let owner
    let lookupKey
    if (!legacy && source !== target && typeof target.registered === 'function') {
      owner = target
      lookupKey = 'registered'
    } else if (typeof source.get === 'function') {
      owner = source
      lookupKey = 'get'
    } else if (source !== target && typeof target.get === 'function') {
      owner = target
      lookupKey = 'get'
    }
    if (owner !== undefined) {
      const lookup = owner[lookupKey]
      wrap(owner, lookupKey, function (name, scope) {
        const tool = lookup.call(this ?? owner, name, scope)
        if (disposed || scope === undefined || scope === null || !tool) return tool
        return filterList(scope, [tool])[0]
      })
    }
    // Real rc.5 ToolsService paths: a PTC root resolves top-level `run_code`
    // from its own entry, not from registrations.getAll/get, so the definition
    // clone above never runs. Patch the root entry in place when getAll returns
    // it (tool declaration time), and again before execute as a safety net.
    if (originalTargetGetAll !== undefined) {
      wrap(target, 'getAll', function (scope, ...args) {
        const list = originalTargetGetAll.call(this ?? target, scope, ...args)
        if (disposed) return list
        return patchRunCodeEntries(list)
      })
    }
    if (typeof target.execute === 'function') {
      const executeBatch = target.execute
      wrap(target, 'execute', function (input, ...args) {
        const receiver = this ?? target
        if (originalTargetGetAll !== undefined) {
          try { patchRunCodeEntries(originalTargetGetAll.call(receiver, input?.agent)) } catch { /* original execute reports root errors */ }
        }
        const outcome = executeBatch.call(receiver, input, ...args)
        // Safety net for callers that reach a root not listed by target.getAll:
        // the returned ToolBatchResult is still augmented, while the in-place
        // entry patch above normally already updated the committed tool/result.
        const augment = (batch) => (disposed ? batch : augmentRunCodeBatchResult(batch, input))
        if (outcome !== null && typeof outcome === 'object' && typeof outcome.then === 'function') {
          return outcome.then(augment)
        }
        return augment(outcome)
      })
    }
    target[SURFACE] = { dispose, catalog, unfiltered }
  } catch (error) {
    dispose()
    throw error
  }

  return {
    dispose,
    catalog,
    guardFor: (agent) => installGuard({ agent, getRecord, isRootAgent: isRootFn }),
  }
}

/**
 * Install the execution-time mask guard on one root agent. For a root agent
 * whose record enables the tools mask, every tool outside the allowed list is
 * denied except `run_code` (the PTC transport; nested calls re-enter this same
 * guard under their own names). Delegated children are never denied.
 *
 * @returns {Function} Disposer (also carries a `.dispose` alias).
 */
export function installGuard(options = {}) {
  const { agent, getRecord, isRootAgent: isRootFn } = options
  const { rootOf, recordOf } = createResolvers(getRecord, isRootFn)
  let guardDispose
  let disposed = false
  const disposer = () => {
    if (disposed) return
    disposed = true
    if (typeof guardDispose === 'function') guardDispose()
  }
  disposer.dispose = disposer
  try {
    if (agent === undefined || agent === null || typeof agent?.ctx?.tools?.guard !== 'function') return disposer
    guardDispose = agent.ctx.tools.guard((exec) => {
      const tool = exec?.name
      if (typeof tool !== 'string' || tool === '') return undefined
      const caller = exec?.agent ?? agent
      if (!rootOf(caller)) return undefined
      const record = recordOf(caller)
      if (record?.toolsMask?.enabled !== true) return undefined
      if (tool === 'run_code') return undefined
      const allowed = Array.isArray(record.toolsMask.allowed) ? record.toolsMask.allowed : []
      if (allowed.includes(tool)) return undefined
      return `session-dispatcher: tool "${tool}" is not allowed for this session. ` +
        'Use one of the currently allowed tools.'
    })
  } catch {
    return disposer
  }
  return disposer
}

export { SURFACE }
