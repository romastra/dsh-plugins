import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, name } from '../index.js'

function fakeHost(overrides = {}) {
  const tools = new Map()
  const writes = []
  const restarts = []
  const probes = []
  const state = {
    current: structuredClone(overrides.current ?? {
      servers: {
        demo: { transport: 'stdio', command: 'demo.exe', args: ['--x'], cwd: 'C:/work', enabled: true },
      },
    }),
    inherited: structuredClone(overrides.inherited ?? {
      servers: {
        base: { transport: 'stdio', command: 'base.exe', enabled: true },
      },
    }),
  }
  const views = overrides.views ?? [
    { name: 'demo', configured: true, status: { state: 'ready' } },
    { name: 'base', configured: true, status: { state: 'connecting', attempt: 1 } },
    { name: 'ssh', configured: true, status: { state: 'ready' } },
    { name: 'gone', configured: false, status: { state: 'failed', reason: 'cleanup' } },
  ]
  const ctx = {
    effect(fn) { return fn() },
    tools: {
      register(definition) {
        if (tools.has(definition.name)) throw new Error('duplicate tool ' + definition.name)
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    configEditor: {
      documentPath: 'C:/fake/profile/cordis.patch.yml',
      configuration() {
        return [{
          entry: { options: { id: 'mcp-manager', name: '@deepseek-ai/dsh-mcp-manager' } },
          inherited: structuredClone(state.inherited),
          override: structuredClone(state.current),
        }]
      },
      async edit(entry, change) {
        const next = change(structuredClone(state.current), structuredClone(state.inherited))
        state.current = structuredClone(next)
        writes.push(structuredClone(next))
      },
    },
    mcpManager: {
      list() { return overrides.views === null ? [] : structuredClone(views) },
      async restart(server) { restarts.push(server) },
      async probe(server) {
        probes.push(server)
        return { ok: true, toolNames: ['echo'], truncated: false, durationMs: 1, closeConfirmed: true }
      },
      ...overrides.manager,
    },
  }
  return { ctx, tools, state, writes, restarts, probes }
}

test('plugin exports the expected identity and registers five tools', () => {
  assert.equal(name, 'mcp-servers-admin')
  const host = fakeHost()
  apply(host.ctx, { entryId: 'mcp-manager' })
  assert.deepEqual([...host.tools.keys()].sort(), [
    'mcp_servers_list',
    'mcp_servers_probe',
    'mcp_servers_remove',
    'mcp_servers_restart',
    'mcp_servers_save',
  ])
  for (const definition of host.tools.values()) {
    assert.equal(definition.parameters.type, 'object')
    assert.equal(definition.output.schema.type, 'object')
    assert.equal(typeof definition.execute, 'function')
  }
})

test('list merges configured and registered servers with runtime status', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const result = await host.tools.get('mcp_servers_list').execute({}, { signal: new AbortController().signal })
  assert.deepEqual(result.servers.map((row) => [row.name, row.source]), [
    ['base', 'config'],
    ['demo', 'config'],
    ['ssh', 'registered'],
    ['gone', 'retained'],
  ])
  assert.deepEqual(result.servers.find((row) => row.name === 'demo').status, { state: 'ready' })
  assert.equal(result.documentPath, 'C:/fake/profile/cordis.patch.yml')
})

test('save persists through the fake editor and preserves inherited servers', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const tool = host.tools.get('mcp_servers_save')

  const added = await tool.execute({
    name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer x' },
  }, { signal: new AbortController().signal })
  assert.deepEqual(added, {
    ok: true,
    name: 'remote',
    persisted: true,
    action: 'added',
    entryId: 'mcp-manager',
    documentPath: 'C:/fake/profile/cordis.patch.yml',
  })
  assert.equal(host.writes.length, 1)
  assert.deepEqual(Object.keys(host.state.current.servers), ['base', 'demo', 'remote'])

  const updated = await tool.execute({ name: 'demo', transport: 'stdio', command: 'demo2.exe' }, { signal: new AbortController().signal })
  assert.equal(updated.action, 'updated')
  assert.equal(host.state.current.servers.demo.command, 'demo2.exe')
  assert.deepEqual(host.state.current.servers.demo.args, ['--x'])
})

test('save validation failures do not reach a write', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const tool = host.tools.get('mcp_servers_save')
  await assert.rejects(tool.execute({ name: 'bad name', transport: 'stdio', command: 'x' }, { signal: new AbortController().signal }), /Server name must match/)
  await assert.rejects(tool.execute({ name: 'remote', transport: 'streamable-http' }, { signal: new AbortController().signal }), /url must not be empty/)
  assert.equal(host.writes.length, 0)
})

test('remove requires confirm:true and never writes on refusal', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const tool = host.tools.get('mcp_servers_remove')
  await assert.rejects(tool.execute({ name: 'demo', confirm: false }, { signal: new AbortController().signal }), /confirm:true/)
  assert.equal(host.writes.length, 0)

  const result = await tool.execute({ name: 'demo', confirm: true }, { signal: new AbortController().signal })
  assert.deepEqual(result, {
    ok: true,
    name: 'demo',
    removed: true,
    entryId: 'mcp-manager',
    documentPath: 'C:/fake/profile/cordis.patch.yml',
  })
  assert.deepEqual(Object.keys(host.state.current.servers), ['base'])
})

test('remove refuses plugin-registered servers', async () => {
  const host = fakeHost({ current: { servers: {} }, inherited: { servers: {} } })
  apply(host.ctx, {})
  await assert.rejects(
    host.tools.get('mcp_servers_remove').execute({ name: 'ssh', confirm: true }, { signal: new AbortController().signal }),
    /registered by a plugin/,
  )
  assert.equal(host.writes.length, 0)
})

test('restart and probe call the manager services', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const restart = await host.tools.get('mcp_servers_restart').execute({ name: 'demo' }, { signal: new AbortController().signal })
  assert.deepEqual(restart, { ok: true, name: 'demo', available: true })
  assert.deepEqual(host.restarts, ['demo'])

  const probe = await host.tools.get('mcp_servers_probe').execute({ name: 'demo' }, { signal: new AbortController().signal })
  assert.equal(probe.ok, true)
  assert.equal(probe.available, true)
  assert.deepEqual(probe.status.toolNames, ['echo'])
  assert.deepEqual(host.probes, ['demo'])
})

test('probe reports honestly when the manager has no probe method', async () => {
  const host = fakeHost({ manager: { probe: undefined } })
  apply(host.ctx, {})
  const result = await host.tools.get('mcp_servers_probe').execute({ name: 'demo' }, { signal: new AbortController().signal })
  assert.deepEqual(result, {
    ok: false,
    name: 'demo',
    available: false,
    message: 'ctx.mcpManager.probe is not available in this DSH version; use mcp_servers_list for status or mcp_servers_restart for recovery.',
  })
})

test('the tool registry disposes cleanly through ctx.effect', () => {
  const disposers = []
  const registered = new Map()
  const ctx = fakeHost().ctx
  ctx.effect = (fn) => {
    const dispose = fn()
    disposers.push(dispose)
    return dispose
  }
  ctx.tools.register = (definition) => {
    registered.set(definition.name, definition)
    return () => registered.delete(definition.name)
  }
  apply(ctx, {})
  assert.equal(registered.size, 5)
  for (const dispose of disposers) dispose()
  assert.equal(registered.size, 0)
})
