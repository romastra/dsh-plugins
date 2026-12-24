// Shared Host/Client contract for session-dispatcher. Pure ESM, no imports.

export const PACKAGE_NAME = '@local/session-dispatcher'
export const REMOTE_NAMESPACE = 'sessionDispatcher'
export const REMOTE_INJECT = `remote.${REMOTE_NAMESPACE}`
export const DOMAIN_NAME = 'session_dispatcher'
export const SESSION_TABLE = 'sessions'
export const PRESET_TABLE = 'presets'

export const BUILTIN_PRESETS = Object.freeze([
  Object.freeze({
    id: 'coordinator',
    name: 'Coordinator',
    builtin: true,
    tools: Object.freeze([
      'subagent', 'list_agents', 'send_message', 'todo_write', 'ask_user_question',
      'exit_plan_mode', 'web_search',
    ]),
    guidance: true,
    webSearchReminder: false,
  }),
  Object.freeze({
    id: 'researcher',
    name: 'Researcher',
    builtin: true,
    tools: Object.freeze([
      'subagent', 'read', 'glob', 'grep', 'web_search', 'web_fetch',
      'todo_write', 'ask_user_question', 'exit_plan_mode',
    ]),
    guidance: false,
    webSearchReminder: true,
  }),
  Object.freeze({
    id: 'read-only',
    name: 'Read-only',
    builtin: true,
    tools: Object.freeze([
      'read', 'glob', 'grep', 'web_search', 'web_fetch',
      'todo_write', 'ask_user_question', 'exit_plan_mode',
    ]),
    guidance: false,
    webSearchReminder: false,
  }),
])

export function emptyRecord(sessionId) {
  return {
    sessionId,
    revision: 0,
    updatedAt: 0,
    toolsMask: { enabled: false, allowed: [] },
    subagent: null,
    guidance: false,
    webSearchReminder: false,
  }
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function nonEmpty(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${field} must be a non-empty string`)
  }
  return value
}

export function parseSessionId(value) {
  return nonEmpty(value, 'sessionId')
}

export function parseBoolean(value, field) {
  if (typeof value !== 'boolean') throw new TypeError(`${field} must be a boolean`)
  return value
}

export function parseRevision(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError('revision must be a non-negative safe integer')
  }
  return value
}

export function parseToolNames(value, field = 'allowed') {
  if (!Array.isArray(value)) throw new TypeError(`${field} must be an array`)
  const seen = new Set()
  for (const item of value) {
    const name = nonEmpty(item, 'tool name').trim()
    if (seen.has(name)) throw new TypeError(`duplicate tool name: ${name}`)
    seen.add(name)
  }
  return [...seen]
}

export function parseRoute(value, field = 'route') {
  if (value === null) return null
  if (!isPlainObject(value)) throw new TypeError(`${field} must be an object or null`)
  for (const key of Object.keys(value)) {
    if (!['provider', 'model', 'reasoningEffort'].includes(key)) {
      throw new TypeError(`${field} has unknown field: ${key}`)
    }
  }
  const provider = nonEmpty(value.provider, `${field}.provider`).trim()
  const model = nonEmpty(value.model, `${field}.model`).trim()
  if (Object.hasOwn(value, 'reasoningEffort') && typeof value.reasoningEffort !== 'string') {
    throw new TypeError(`${field}.reasoningEffort must be a string`)
  }
  const reasoningEffort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort.trim() : ''
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

export function parseSessionPatch(value) {
  if (!isPlainObject(value)) throw new TypeError('patch must be an object')
  const patch = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === 'toolsMask') {
      if (!isPlainObject(item)) throw new TypeError('toolsMask must be an object')
      for (const field of Object.keys(item)) {
        if (!['enabled', 'allowed'].includes(field)) throw new TypeError(`toolsMask has unknown field: ${field}`)
      }
      patch.toolsMask = {
        enabled: item.enabled === undefined ? false : parseBoolean(item.enabled, 'toolsMask.enabled'),
        allowed: item.allowed === undefined ? [] : parseToolNames(item.allowed, 'toolsMask.allowed'),
      }
    } else if (key === 'subagent') {
      patch.subagent = parseRoute(item, 'subagent')
    } else if (key === 'guidance') {
      patch.guidance = parseBoolean(item, 'guidance')
    } else if (key === 'webSearchReminder') {
      patch.webSearchReminder = parseBoolean(item, 'webSearchReminder')
    } else {
      throw new TypeError(`unknown patch field: ${key}`)
    }
  }
  return patch
}

export function parseRecord(value) {
  if (!isPlainObject(value)) throw new TypeError('record must be an object')
  const sessionId = parseSessionId(value.sessionId)
  parseRevision(value.revision)
  if (!Number.isFinite(value.updatedAt) || value.updatedAt < 0) {
    throw new TypeError('updatedAt must be a non-negative number')
  }
  if (!isPlainObject(value.toolsMask)) throw new TypeError('toolsMask must be an object')
  const toolsMask = {
    enabled: parseBoolean(value.toolsMask.enabled, 'toolsMask.enabled'),
    allowed: parseToolNames(value.toolsMask.allowed, 'toolsMask.allowed'),
  }
  return {
    sessionId,
    revision: value.revision,
    updatedAt: value.updatedAt,
    toolsMask,
    subagent: parseRoute(value.subagent, 'subagent'),
    guidance: value.guidance === undefined ? false : parseBoolean(value.guidance, 'guidance'),
    webSearchReminder: value.webSearchReminder === undefined
      ? false
      : parseBoolean(value.webSearchReminder, 'webSearchReminder'),
  }
}

export function parsePresetInput(value) {
  if (!isPlainObject(value)) throw new TypeError('preset must be an object')
  const name = nonEmpty(value.name, 'preset.name').trim()
  if (name.length > 80) throw new TypeError('preset.name must be at most 80 characters')
  const tools = parseToolNames(value.tools ?? [], 'preset.tools')
  let id
  if (value.id !== undefined) {
    if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value.id)) {
      throw new TypeError('preset.id must match [a-z0-9][a-z0-9-]{0,63}')
    }
    id = value.id
  }
  const guidance = value.guidance === undefined ? false : parseBoolean(value.guidance, 'preset.guidance')
  const webSearchReminder = value.webSearchReminder === undefined
    ? false
    : parseBoolean(value.webSearchReminder, 'preset.webSearchReminder')
  for (const key of Object.keys(value)) {
    if (!['id', 'name', 'tools', 'guidance', 'webSearchReminder'].includes(key)) {
      throw new TypeError(`preset has unknown field: ${key}`)
    }
  }
  return { ...(id === undefined ? {} : { id }), name, tools, guidance, webSearchReminder }
}

export function parsePresetRecord(value) {
  if (!isPlainObject(value)) throw new TypeError('preset record must be an object')
  const preset = parsePresetInput({
    id: value.id, name: value.name, tools: value.tools,
    ...(value.guidance === undefined ? {} : { guidance: value.guidance }),
    ...(value.webSearchReminder === undefined ? {} : { webSearchReminder: value.webSearchReminder }),
  })
  if (!preset.id) throw new TypeError('preset.id is required for a stored preset')
  if (!Number.isFinite(value.updatedAt) || value.updatedAt < 0) {
    throw new TypeError('preset.updatedAt must be a non-negative number')
  }
  return { ...preset, updatedAt: value.updatedAt }
}

export function parseSnapshot(value) {
  if (!isPlainObject(value)) throw new TypeError('snapshot must be an object')
  if (value.ok === false) {
    if (!isPlainObject(value.error) || typeof value.error.code !== 'string' ||
        typeof value.error.message !== 'string') {
      throw new TypeError('failure must have error.code and error.message')
    }
    return value
  }
  parseSessionId(value.sessionId)
  if (typeof value.storageReady !== 'boolean') throw new TypeError('storageReady must be a boolean')
  parseRevision(value.revision)
  parseRevision(value.presetsRevision)
  if (!Array.isArray(value.tools)) throw new TypeError('tools must be an array')
  if (!Array.isArray(value.presets)) throw new TypeError('presets must be an array')
  if (!isPlainObject(value.subagentRoutes) || !Array.isArray(value.subagentRoutes.routes)) {
    throw new TypeError('subagentRoutes must be an object with routes')
  }
  if (!isPlainObject(value.agentTeam) || typeof value.agentTeam.available !== 'boolean' ||
      typeof value.agentTeam.enabled !== 'boolean') {
    throw new TypeError('agentTeam must be an object with available/enabled')
  }
  if (value.record !== null) parseRecord(value.record)
  return value
}

export function parseAgentTeamResult(value) {
  if (!isPlainObject(value)) throw new TypeError('result must be an object')
  if (value.ok === false) {
    if (!isPlainObject(value.error) || typeof value.error.code !== 'string' ||
        typeof value.error.message !== 'string') {
      throw new TypeError('failure must have error.code and error.message')
    }
    return value
  }
  if (!isPlainObject(value.agentTeam) || typeof value.agentTeam.available !== 'boolean' ||
      typeof value.agentTeam.enabled !== 'boolean') {
    throw new TypeError('result must contain agentTeam')
  }
  return value
}

const codec = (typeSymbol, parse) => ({ mode: 'strict', typeSymbol, create: () => ({ parse }) })
const parameter = (name, typeSymbol, parse) => ({
  name, wire: name, source: 'json', codec: codec(typeSymbol, parse),
})

export function createDescriptors() {
  const session = parameter('sessionId', 'SessionId', parseSessionId)
  const patch = parameter('patch', 'SessionDispatcherPatch', parseSessionPatch)
  const revision = parameter('expectedRevision', 'SessionDispatcherRevision', parseRevision)
  const preset = parameter('preset', 'SessionDispatcherPreset', parsePresetInput)
  const presetId = parameter('presetId', 'SessionDispatcherPresetId', value => nonEmpty(value, 'presetId'))
  const enabled = parameter('enabled', 'SessionDispatcherEnabled', value => parseBoolean(value, 'enabled'))
  const result = codec('SessionDispatcherSnapshot', parseSnapshot)
  const teamResult = codec('SessionDispatcherAgentTeamResult', parseAgentTeamResult)
  const methods = [
    ['get', [session], result],
    ['set', [session, patch, revision], result],
    ['clear', [session, revision], result],
    ['savePreset', [session, preset, revision], result],
    ['deletePreset', [session, presetId, revision], result],
    ['setAgentTeam', [session, enabled], teamResult],
  ]
  return methods.map(([method, parameters, resultCodec]) => ({
    id: `${PACKAGE_NAME}/${REMOTE_NAMESPACE}/${method}`,
    service: REMOTE_NAMESPACE,
    namespace: REMOTE_NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters,
    result: resultCodec,
  }))
}
