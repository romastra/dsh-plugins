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
 * @param {object} [options.ctx] Host context used to resolve the model-selection service.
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

  const projectSubagent = (definition, route) => {
    const pinned = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
    }
    const originalExecute = definition.execute
    const descriptors = Object.getOwnPropertyDescriptors(definition)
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
    if (typeof originalExecute === 'function') {
      descriptors.execute = {
        value: async (args, exec) => {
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
          const callArgs = args ?? {}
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
          const merged = {
            ...callArgs,
            provider: pinned.provider,
            model: pinned.model,
            ...(pinned.reasoningEffort ? { reasoning_effort: pinned.reasoningEffort } : {}),
          }
          try {
            return await originalExecute.call(definition, merged, exec)
          } catch (error) {
            if (pinned.reasoningEffort && isPinnedEffortRejection(error)) {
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

  // Stable projections: one clone per definition + mask/route key, so the host's
  // declaration reference checks keep holding while a record is unchanged.
  const projections = new WeakMap()
  const projectCached = (definition, route, maskKey = '') => {
    const key = `${maskKey}|${route.provider}/${route.model}/${route.reasoningEffort ?? ''}`
    let byKey = projections.get(definition)
    if (byKey === undefined) projections.set(definition, byKey = new Map())
    let tool = byKey.get(key)
    if (tool === undefined) byKey.set(key, tool = projectSubagent(definition, route))
    return tool
  }

  const filterList = (scope, list) => {
    if (!Array.isArray(list)) return list
    if (scope === undefined || scope === null) return list
    if (!rootOf(scope)) return list
    const record = recordOf(scope)
    if (record === null || record === undefined) return list
    let visible = list
    if (record.toolsMask?.enabled === true) {
      const allowed = new Set(Array.isArray(record.toolsMask.allowed) ? record.toolsMask.allowed : [])
      visible = list.filter((definition) => {
        const name = nameOf(definition)
        return name === '' || name === 'run_code' || allowed.has(name)
      })
    }
    if (record.subagent !== null && record.subagent !== undefined) {
      const route = record.subagent
      if (typeof route.provider === 'string' && route.provider !== '' &&
          typeof route.model === 'string' && route.model !== '') {
        const allowed = Array.isArray(record.toolsMask?.allowed) ? record.toolsMask.allowed : []
        const maskKey = record.toolsMask?.enabled === true ? `mask:${allowed.join('\0')}` : 'mask:off'
        visible = visible.map((definition) =>
          nameOf(definition) === 'subagent' ? projectCached(definition, route, maskKey) : definition)
      }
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

  let disposed = false
  const restore = []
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
