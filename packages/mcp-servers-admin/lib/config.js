/**
 * Pure configuration transforms for the MCP servers admin plugin.
 *
 * The plugin never edits profile YAML itself. These functions turn the raw
 * mcp-manager config into the next raw config that ctx.configEditor.edit()
 * persists; index.js owns the service calls. Keeping the transforms here makes
 * validation, add/update/remove and refusal paths testable without a Host.
 *
 * @module @local/mcp-servers-admin/config
 */

/** Server keys accepted by dsh-mcp-manager (SERVER_NAME_PATTERN). */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/** Transports accepted by dsh-mcp-manager. */
export const TRANSPORTS = Object.freeze(['stdio', 'streamable-http'])

/** Default Loader entry id that owns the mcp-manager Config.servers map. */
export const DEFAULT_ENTRY_ID = 'mcp-manager'

/** A validation refusal that must happen before any profile write. */
export class ConfigValidationError extends Error {
  /**
   * @param {string} message Human-readable refusal.
   * @param {string} [code] Stable machine code for tests and callers.
   */
  constructor(message, code = 'INVALID_MCP_SERVER') {
    super(message)
    this.name = 'ConfigValidationError'
    this.code = code
  }
}

/** @param {string} message @param {string} [code] @returns {never} */
function fail(message, code) {
  throw new ConfigValidationError(message, code)
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Detached copy; config values are JSON-shaped YAML nodes. */
function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function requireString(value, field, { allowEmpty = true } = {}) {
  if (typeof value !== 'string') fail(`${field} must be a string.`)
  if (!allowEmpty && value.length === 0) fail(`${field} must not be empty.`)
  return value
}

function stringArray(value, field) {
  if (!Array.isArray(value)) fail(`${field} must be an array of strings.`)
  return value.map((item, index) => requireString(item, `${field}[${index}]`))
}

function stringRecord(value, field) {
  if (!isPlainObject(value)) fail(`${field} must be an object with string values.`)
  const result = {}
  for (const [key, item] of Object.entries(value)) {
    if (key.length === 0) fail(`${field} keys must not be empty.`)
    result[key] = requireString(item, `${field}.${key}`)
  }
  return result
}

/**
 * Validate a server key against the manager's own name pattern.
 * @param {unknown} name
 * @returns {string}
 */
export function validateName(name) {
  if (typeof name !== 'string' || !SERVER_NAME_PATTERN.test(name)) {
    fail(`Server name must match ${String(SERVER_NAME_PATTERN)}: 1-32 letters, digits, "_" or "-".`)
  }
  return name
}

/**
 * Validate one transport value.
 * @param {unknown} transport
 * @returns {'stdio' | 'streamable-http'}
 */
export function validateTransport(transport) {
  if (transport !== 'stdio' && transport !== 'streamable-http') {
    fail('transport must be "stdio" or "streamable-http".')
  }
  return transport
}

function assertHttpUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    fail('url must be an absolute http(s) URL.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('url must use the http or https scheme.')
  }
  return url
}

/**
 * Merge one save request over an existing entry.
 *
 * Omitted fields keep the existing value when the transport is unchanged.
 * A transport change drops fields that belong to the old transport instead of
 * carrying them into an entry the manager would reject. Unknown manager fields
 * (timeouts, reconnect policy, headers) are preserved on update.
 *
 * @param {Record<string, unknown>} input Tool arguments.
 * @param {Record<string, unknown>} [existing] Current configured entry.
 * @returns {Record<string, unknown>} Complete next entry.
 */
export function normalizeSave(input, existing) {
  if (!isPlainObject(input)) fail('save input must be an object.')
  const name = validateName(input.name)
  const transport = validateTransport(input.transport)
  const prior = isPlainObject(existing) ? clone(existing) : undefined
  const sameTransport = prior !== undefined && prior.transport === transport
  const entry = sameTransport ? prior : {}

  if (transport === 'stdio') {
    entry.command = requireString(
      input.command === undefined ? (sameTransport ? prior.command ?? '' : '') : input.command,
      'command',
      { allowEmpty: false },
    )
    entry.args = stringArray(input.args === undefined ? (sameTransport ? prior.args ?? [] : []) : input.args, 'args')
    entry.env = stringRecord(input.env === undefined ? (sameTransport ? prior.env ?? {} : {}) : input.env, 'env')
    entry.cwd = requireString(input.cwd === undefined ? (sameTransport ? prior.cwd ?? '' : '') : input.cwd, 'cwd')
    delete entry.url
    delete entry.headers
  } else {
    entry.url = assertHttpUrl(requireString(
      input.url === undefined ? (sameTransport ? prior.url ?? '' : '') : input.url,
      'url',
      { allowEmpty: false },
    ))
    entry.headers = stringRecord(input.headers === undefined ? (sameTransport ? prior.headers ?? {} : {}) : input.headers, 'headers')
    delete entry.command
    delete entry.args
    delete entry.env
    delete entry.cwd
  }
  entry.transport = transport
  entry.enabled = input.enabled === undefined
    ? (prior !== undefined ? prior.enabled !== false : true)
    : (typeof input.enabled === 'boolean' ? input.enabled : fail('enabled must be a boolean.'))

  rejectCrossTransport(input, transport)
  validateServerEntry(name, entry)
  return entry
}

/**
 * Refuse fields that do not belong to the selected transport. This mirrors
 * dsh-mcp-manager.validateEntries so a save fails before Loader reconciliation.
 */
function rejectCrossTransport(input, transport) {
  if (transport === 'stdio') {
    if (input.url !== undefined && input.url !== '') {
      fail('"url" is not a stdio field: remove it or set transport: streamable-http.')
    }
    if (input.headers !== undefined && isPlainObject(input.headers) && Object.keys(input.headers).length > 0) {
      fail('"headers" is not a stdio field: remove it or set transport: streamable-http.')
    }
    return
  }
  if (input.command !== undefined && input.command !== '') fail('"command" is not a streamable-http field: remove it or set transport: stdio.')
  if (input.args !== undefined && Array.isArray(input.args) && input.args.length > 0) fail('"args" is not a streamable-http field: remove it or set transport: stdio.')
  if (input.env !== undefined && isPlainObject(input.env) && Object.keys(input.env).length > 0) fail('"env" is not a streamable-http field: remove it or set transport: stdio.')
  if (input.cwd !== undefined && input.cwd !== '') fail('"cwd" is not a streamable-http field: remove it or set transport: stdio.')
}

/**
 * Validate a complete entry the way the manager does for its core fields.
 * @param {string} name
 * @param {Record<string, unknown>} entry
 */
export function validateServerEntry(name, entry) {
  validateName(name)
  if (!isPlainObject(entry)) fail(`servers.${name} must be an object.`)
  const transport = validateTransport(entry.transport)
  if (transport === 'stdio') {
    if (typeof entry.command !== 'string' || entry.command.length === 0) fail(`servers.${name}: a stdio server requires "command".`)
    if (entry.url !== undefined && entry.url !== '') fail(`servers.${name}: "url" is not a stdio field.`)
    if (entry.headers !== undefined && isPlainObject(entry.headers) && Object.keys(entry.headers).length > 0) {
      fail(`servers.${name}: "headers" is not a stdio field.`)
    }
    if (entry.args !== undefined) stringArray(entry.args, `servers.${name}.args`)
    if (entry.env !== undefined) stringRecord(entry.env, `servers.${name}.env`)
  } else {
    if (typeof entry.url !== 'string' || entry.url.length === 0) fail(`servers.${name}: a streamable-http server requires "url".`)
    assertHttpUrl(entry.url)
    if (entry.command !== undefined && entry.command !== '') fail(`servers.${name}: "command" is not a streamable-http field.`)
    if (Array.isArray(entry.args) && entry.args.length > 0) fail(`servers.${name}: "args" is not a streamable-http field.`)
    if (isPlainObject(entry.env) && Object.keys(entry.env).length > 0) fail(`servers.${name}: "env" is not a streamable-http field.`)
    if (entry.cwd !== undefined && entry.cwd !== '') fail(`servers.${name}: "cwd" is not a streamable-http field.`)
    if (entry.headers !== undefined) stringRecord(entry.headers, `servers.${name}.headers`)
  }
}

/** @param {unknown} servers @returns {Record<string, unknown>} */
export function normalizeServersMap(servers) {
  if (servers === undefined || servers === null) return {}
  if (!isPlainObject(servers)) fail('servers must be an object keyed by server name.')
  return { ...servers }
}

/**
 * Add or update one entry without mutating the input map.
 * @param {Record<string, unknown>} servers Current servers map.
 * @param {Record<string, unknown>} input Tool arguments.
 * @returns {{servers: Record<string, unknown>, action: 'added' | 'updated', entry: Record<string, unknown>}}
 */
export function upsertServer(servers, input) {
  const map = normalizeServersMap(servers)
  const name = input?.name
  const existing = typeof name === 'string' && Object.hasOwn(map, name) ? map[name] : undefined
  const entry = normalizeSave(input, existing)
  return {
    servers: { ...map, [name]: entry },
    action: existing === undefined ? 'added' : 'updated',
    entry,
  }
}

/**
 * Remove one entry. Destructive only with an explicit confirm:true.
 * @param {Record<string, unknown>} servers Current servers map.
 * @param {string} name Server key.
 * @param {boolean} confirm Must be exactly true.
 * @returns {{servers: Record<string, unknown>, name: string}}
 */
export function removeServer(servers, name, confirm) {
  const key = validateName(name)
  if (confirm !== true) {
    fail(`Refusing to remove "${key}" without confirm:true.`, 'CONFIRMATION_REQUIRED')
  }
  const map = normalizeServersMap(servers)
  if (!Object.hasOwn(map, key)) {
    fail(`Unknown MCP server "${key}".`, 'UNKNOWN_SERVER')
  }
  const next = { ...map }
  delete next[key]
  return { servers: next, name: key }
}

function layerServers(layer) {
  return isPlainObject(layer) && isPlainObject(layer.servers) ? layer.servers : {}
}

/**
 * Effective configured servers: inherited layers first, profile overrides last.
 * @param {Record<string, unknown>} current Raw profile config.
 * @param {Record<string, unknown>} inherited Composed inherited config.
 * @returns {Record<string, unknown>}
 */
export function effectiveServers(current, inherited) {
  return { ...layerServers(inherited), ...layerServers(current) }
}

/**
 * Build the complete raw config written through configEditor.edit().
 * Non-server keys from both layers are preserved, profile values winning.
 * @param {Record<string, unknown>} current Raw profile config.
 * @param {Record<string, unknown>} inherited Composed inherited config.
 * @param {Record<string, unknown>} servers Next servers map.
 * @returns {Record<string, unknown>}
 */
export function mergeConfigLayers(current, inherited, servers) {
  const base = isPlainObject(inherited) ? clone(inherited) : {}
  const over = isPlainObject(current) ? clone(current) : {}
  return { ...base, ...over, servers: clone(normalizeServersMap(servers)) }
}

/**
 * Apply a save to a fake or live config pair. This is the exact transform the
 * configEditor.edit() callback returns.
 * @param {Record<string, unknown>} current
 * @param {Record<string, unknown>} inherited
 * @param {Record<string, unknown>} input
 */
export function applySave(current, inherited, input) {
  const before = effectiveServers(current, inherited)
  const result = upsertServer(before, input)
  return {
    config: mergeConfigLayers(current, inherited, result.servers),
    servers: result.servers,
    action: result.action,
    entry: result.entry,
    name: input.name,
  }
}

/**
 * Apply a removal to a fake or live config pair.
 * @param {Record<string, unknown>} current
 * @param {Record<string, unknown>} inherited
 * @param {string} name
 * @param {boolean} confirm
 */
export function applyRemove(current, inherited, name, confirm) {
  const before = effectiveServers(current, inherited)
  const result = removeServer(before, name, confirm)
  return {
    config: mergeConfigLayers(current, inherited, result.servers),
    servers: result.servers,
    name: result.name,
  }
}

/**
 * Stable list rows for configured servers.
 * @param {Record<string, unknown>} servers
 * @param {Map<string, unknown> | Array<{name: string, status?: unknown}>} statuses
 */
export function serverViews(servers, statuses) {
  const map = statuses instanceof Map ? statuses : new Map((statuses ?? []).map((row) => [row.name, row.status]))
  return Object.entries(normalizeServersMap(servers)).map(([name, raw]) => {
    const entry = isPlainObject(raw) ? raw : {}
    return {
      name,
      transport: entry.transport ?? null,
      command: entry.command ?? null,
      args: Array.isArray(entry.args) ? [...entry.args] : [],
      cwd: entry.cwd ?? null,
      url: entry.url ?? null,
      enabled: entry.enabled !== false,
      status: map.get(name) ?? { state: 'unknown' },
      source: 'config',
    }
  })
}

/**
 * Manager-visible servers that are not configured through the profile row.
 * These are plugin registrations or retained cleanup records and are read-only
 * through this admin.
 * @param {Array<{name: string, configured?: boolean, status?: unknown}>} views
 * @param {Set<string>} configuredNames
 */
export function registeredViews(views, configuredNames) {
  return (views ?? []).filter((view) => !configuredNames.has(view.name)).map((view) => ({
    name: view.name,
    transport: null,
    command: null,
    args: [],
    cwd: null,
    url: null,
    enabled: view.configured !== false,
    status: view.status ?? { state: 'unknown' },
    source: view.configured === false ? 'retained' : 'registered',
  }))
}
