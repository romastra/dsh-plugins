/**
 * MCP servers admin: host tools over the live mcp-manager configuration.
 *
 * Every write goes through ctx.configEditor.edit(entry, change) for the Loader
 * row that owns mcp-manager. Nothing here edits profile YAML directly, and no
 * tool mutates an entry it cannot see in ctx.configEditor.configuration().
 *
 * @module @local/mcp-servers-admin
 */
import Schema from '@deepseek-ai/schemastery'
import {
  ConfigValidationError,
  DEFAULT_ENTRY_ID,
  applyRemove,
  applySave,
  effectiveServers,
  registeredViews,
  serverViews,
  validateName,
} from './lib/config.js'

export const name = 'mcp-servers-admin'
export const inject = ['tools', 'mcpManager', 'configEditor', 'loader']

/** Loader entry id and a future-proof place for admin-only options. */
export const Config = Schema.object({
  entryId: Schema.string().default(DEFAULT_ENTRY_ID),
})

const jsonOutput = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
}

const nameProperty = {
  type: 'string',
  description: 'Server key (1-32 letters, digits, "_" or "-"); also the tool namespace.',
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{entryId?: string}} config
 */
export function apply(ctx, config) {
  const entryId = config?.entryId || DEFAULT_ENTRY_ID

  /** The one profile row that owns mcp-manager's Config.servers map. */
  const managerRow = () => {
    const rows = ctx.configEditor.configuration()
    const row = rows.find((candidate) => candidate?.entry?.options?.id === entryId)
    if (row === undefined) {
      const available = rows.map((candidate) => candidate?.entry?.options?.id).filter(Boolean).join(', ')
      throw new Error(`No configurable Loader entry "${entryId}" was found. Available entries: ${available || '(none)'}.`)
    }
    return row
  }

  const managerList = () => {
    try {
      return { views: ctx.mcpManager.list(), warning: undefined }
    } catch (error) {
      return { views: [], warning: `mcpManager.list() failed: ${String(error?.message ?? error)}` }
    }
  }

  ctx.effect(() => ctx.tools.register({
    name: 'mcp_servers_list',
    description: 'List MCP servers from the live mcp-manager configuration and runtime status. Read-only; includes plugin-registered servers that this admin cannot edit.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: jsonOutput,
    isConcurrencySafe: () => true,
    async execute() {
      const row = managerRow()
      const servers = effectiveServers(row.override, row.inherited)
      const { views, warning } = managerList()
      const statuses = new Map(views.map((view) => [view.name, view.status]))
      return {
        servers: [
          ...serverViews(servers, statuses),
          ...registeredViews(views, new Set(Object.keys(servers))),
        ],
        entryId,
        documentPath: ctx.configEditor.documentPath,
        ...(warning === undefined ? {} : { warning }),
      }
    },
  }), 'mcp-servers-admin:list')

  ctx.effect(() => ctx.tools.register({
    name: 'mcp_servers_save',
    description: 'Add or update one MCP server in the live profile mcp-manager entry. Persists atomically through configEditor.edit; omitted fields keep their existing values when the transport is unchanged.',
    parameters: {
      type: 'object',
      properties: {
        name: nameProperty,
        transport: { type: 'string', enum: ['stdio', 'streamable-http'], description: 'Connection transport.' },
        command: { type: 'string', description: 'stdio: executable to start. Required for stdio.' },
        args: { type: 'array', items: { type: 'string' }, description: 'stdio: arguments, passed without shell interpolation.' },
        cwd: { type: 'string', description: 'stdio: working directory.' },
        env: { type: 'object', additionalProperties: true, description: 'stdio: extra environment variables (string values).' },
        url: { type: 'string', description: 'streamable-http: absolute http(s) MCP endpoint. Required for http.' },
        headers: { type: 'object', additionalProperties: true, description: 'streamable-http: extra request headers (string values).' },
        enabled: { type: 'boolean', description: 'Durable intent to run the server. Defaults to true for new entries.' },
      },
      required: ['name', 'transport'],
      additionalProperties: false,
    },
    output: jsonOutput,
    isConcurrencySafe: () => false,
    async execute(args) {
      const row = managerRow()
      let outcome
      await ctx.configEditor.edit(row.entry, (current, inherited) => {
        outcome = applySave(current, inherited, args)
        return outcome.config
      })
      return {
        ok: true,
        name: outcome.name,
        persisted: true,
        action: outcome.action,
        entryId,
        documentPath: ctx.configEditor.documentPath,
      }
    },
  }), 'mcp-servers-admin:save')

  ctx.effect(() => ctx.tools.register({
    name: 'mcp_servers_remove',
    description: 'Remove one profile-configured MCP server. Requires confirm:true; plugin-registered servers cannot be removed here.',
    parameters: {
      type: 'object',
      properties: {
        name: nameProperty,
        confirm: { type: 'boolean', description: 'Must be exactly true to authorize deletion.' },
      },
      required: ['name', 'confirm'],
      additionalProperties: false,
    },
    output: jsonOutput,
    isConcurrencySafe: () => false,
    async execute(args) {
      const key = validateName(args.name)
      if (args.confirm !== true) {
        throw new ConfigValidationError(`Refusing to remove "${key}" without confirm:true.`, 'CONFIRMATION_REQUIRED')
      }
      const row = managerRow()
      if (!Object.hasOwn(effectiveServers(row.override, row.inherited), key)) {
        const { views } = managerList()
        const view = views.find((candidate) => candidate.name === key)
        if (view !== undefined && view.configured !== false) {
          throw new Error(`"${key}" is registered by a plugin, not by the mcp-manager profile entry; disable that plugin instead.`)
        }
        if (view !== undefined) {
          throw new Error(`"${key}" is only a retained cleanup record; restart DSH Host to clear it.`)
        }
        throw new Error(`Unknown MCP server "${key}".`)
      }
      await ctx.configEditor.edit(row.entry, (current, inherited) => {
        return applyRemove(current, inherited, key, true).config
      })
      return { ok: true, name: key, removed: true, entryId, documentPath: ctx.configEditor.documentPath }
    },
  }), 'mcp-servers-admin:remove')

  ctx.effect(() => ctx.tools.register({
    name: 'mcp_servers_restart',
    description: 'Rebuild one configured or registered MCP server instance with a fresh reconnect budget through ctx.mcpManager.restart(name).',
    parameters: {
      type: 'object',
      properties: { name: nameProperty },
      required: ['name'],
      additionalProperties: false,
    },
    output: jsonOutput,
    isConcurrencySafe: () => false,
    async execute(args) {
      const key = validateName(args.name)
      if (typeof ctx.mcpManager.restart !== 'function') {
        return { ok: false, name: key, available: false, message: 'ctx.mcpManager.restart is not available in this DSH version.' }
      }
      await ctx.mcpManager.restart(key)
      return { ok: true, name: key, available: true }
    },
  }), 'mcp-servers-admin:restart')

  ctx.effect(() => ctx.tools.register({
    name: 'mcp_servers_probe',
    description: 'Probe one configured MCP server without touching its live instance: connect, list tools, close. Reports when this DSH build has no probe method.',
    parameters: {
      type: 'object',
      properties: { name: nameProperty },
      required: ['name'],
      additionalProperties: false,
    },
    output: jsonOutput,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const key = validateName(args.name)
      if (typeof ctx.mcpManager.probe !== 'function') {
        return {
          ok: false,
          name: key,
          available: false,
          message: 'ctx.mcpManager.probe is not available in this DSH version; use mcp_servers_list for status or mcp_servers_restart for recovery.',
        }
      }
      const status = await ctx.mcpManager.probe(key, { signal: exec.signal })
      return { ok: status?.ok === true, name: key, available: true, status }
    },
  }), 'mcp-servers-admin:probe')
}
