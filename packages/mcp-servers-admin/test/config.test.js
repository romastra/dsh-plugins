import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ConfigValidationError,
  applyRemove,
  applySave,
  effectiveServers,
  mergeConfigLayers,
  normalizeSave,
  registeredViews,
  removeServer,
  serverViews,
  upsertServer,
  validateName,
  validateTransport,
} from '../lib/config.js'

const stdio = {
  name: 'demo',
  transport: 'stdio',
  command: 'C:/tools/demo.exe',
  args: ['--stdio'],
  cwd: 'C:/work',
  env: { DEMO: '1' },
}

test('server names follow the manager pattern', () => {
  assert.equal(validateName('demo-1_A'), 'demo-1_A')
  for (const bad of ['', 'has space', 'x'.repeat(33), 'semi;colon', 42, null]) {
    assert.throws(() => validateName(bad), ConfigValidationError)
  }
})

test('transport is limited to stdio and streamable-http', () => {
  assert.equal(validateTransport('stdio'), 'stdio')
  assert.equal(validateTransport('streamable-http'), 'streamable-http')
  for (const bad of ['sse', 'http', '', undefined]) {
    assert.throws(() => validateTransport(bad), ConfigValidationError)
  }
})

test('stdio add fills defaults and keeps provided fields', () => {
  const entry = normalizeSave(stdio)
  assert.deepEqual(entry, {
    transport: 'stdio',
    command: 'C:/tools/demo.exe',
    args: ['--stdio'],
    env: { DEMO: '1' },
    cwd: 'C:/work',
    enabled: true,
  })
})

test('stdio without command is refused', () => {
  assert.throws(() => normalizeSave({ name: 'demo', transport: 'stdio' }), /command must not be empty/)
  assert.throws(() => normalizeSave({ name: 'demo', transport: 'stdio', command: '' }), /command must not be empty/)
})

test('http add requires an absolute http(s) url', () => {
  const entry = normalizeSave({ name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp' })
  assert.deepEqual(entry, { transport: 'streamable-http', url: 'https://example.test/mcp', headers: {}, enabled: true })
  assert.throws(() => normalizeSave({ name: 'remote', transport: 'streamable-http' }), /url must not be empty/)
  assert.throws(() => normalizeSave({ name: 'remote', transport: 'streamable-http', url: 'not a url' }), /absolute http/)
  assert.throws(() => normalizeSave({ name: 'remote', transport: 'streamable-http', url: 'ftp://example.test' }), /http or https/)
})

test('cross-transport fields are refused before a write', () => {
  assert.throws(() => normalizeSave({ ...stdio, url: 'https://example.test/mcp' }), /not a stdio field/)
  assert.throws(() => normalizeSave({ ...stdio, headers: { Authorization: 'x' } }), /not a stdio field/)
  assert.throws(() => normalizeSave({
    name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp', command: 'demo',
  }), /not a streamable-http field/)
  assert.throws(() => normalizeSave({
    name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp', args: ['--x'],
  }), /not a streamable-http field/)
  assert.throws(() => normalizeSave({
    name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp', env: { A: '1' },
  }), /not a streamable-http field/)
  assert.throws(() => normalizeSave({
    name: 'remote', transport: 'streamable-http', url: 'https://example.test/mcp', cwd: 'C:/x',
  }), /not a streamable-http field/)
})

test('update keeps omitted fields and manager-owned extras', () => {
  const existing = {
    transport: 'stdio',
    command: 'old.exe',
    args: ['--old'],
    cwd: 'C:/old',
    env: { OLD: '1' },
    enabled: true,
    startupTimeoutMs: 45000,
    reconnect: { maxAttempts: 5 },
  }
  const entry = normalizeSave({ name: 'demo', transport: 'stdio' }, existing)
  assert.equal(entry.command, 'old.exe')
  assert.deepEqual(entry.args, ['--old'])
  assert.equal(entry.cwd, 'C:/old')
  assert.deepEqual(entry.env, { OLD: '1' })
  assert.equal(entry.startupTimeoutMs, 45000)
  assert.deepEqual(entry.reconnect, { maxAttempts: 5 })
})

test('update can clear args, disable, and change transport', () => {
  const existing = { transport: 'stdio', command: 'old.exe', args: ['--old'], env: { A: '1' }, cwd: 'C:/old' }
  const cleared = normalizeSave({ name: 'demo', transport: 'stdio', args: [], enabled: false }, existing)
  assert.deepEqual(cleared.args, [])
  assert.equal(cleared.enabled, false)

  const http = normalizeSave({ name: 'demo', transport: 'streamable-http', url: 'http://127.0.0.1:9000/mcp' }, existing)
  assert.equal(http.transport, 'streamable-http')
  assert.equal(http.url, 'http://127.0.0.1:9000/mcp')
  assert.equal('command' in http, false)
  assert.equal('args' in http, false)
  assert.equal('env' in http, false)
  assert.equal('cwd' in http, false)
})

test('upsert adds and updates without mutating the input map', () => {
  const original = { keep: { transport: 'stdio', command: 'keep.exe' } }
  const snapshot = structuredClone(original)
  const added = upsertServer(original, stdio)
  assert.equal(added.action, 'added')
  assert.deepEqual(Object.keys(added.servers), ['keep', 'demo'])
  assert.deepEqual(original, snapshot)

  const updated = upsertServer(added.servers, { name: 'keep', transport: 'stdio', command: 'new.exe' })
  assert.equal(updated.action, 'updated')
  assert.equal(updated.servers.keep.command, 'new.exe')
  assert.equal(added.servers.keep.command, 'keep.exe', 'previous map is untouched')
})

test('remove refuses without confirm:true and never mutates', () => {
  const servers = { demo: normalizeSave(stdio) }
  const snapshot = structuredClone(servers)
  for (const confirm of [undefined, false, 'true', 1]) {
    assert.throws(() => removeServer(servers, 'demo', confirm), (error) => {
      assert.equal(error.code, 'CONFIRMATION_REQUIRED')
      return true
    })
  }
  assert.deepEqual(servers, snapshot)

  const result = removeServer(servers, 'demo', true)
  assert.deepEqual(result.servers, {})
  assert.deepEqual(servers, snapshot)
})

test('remove rejects unknown names', () => {
  assert.throws(() => removeServer({}, 'missing', true), /Unknown MCP server/)
})

test('effectiveServers merges inherited then profile values', () => {
  const inherited = { servers: { base: { transport: 'stdio', command: 'base.exe' }, shared: { transport: 'stdio', command: 'old.exe' } } }
  const current = { servers: { shared: { transport: 'stdio', command: 'new.exe' } } }
  const merged = effectiveServers(current, inherited)
  assert.deepEqual(Object.keys(merged), ['base', 'shared'])
  assert.equal(merged.shared.command, 'new.exe')
  assert.deepEqual(inherited.servers.shared, { transport: 'stdio', command: 'old.exe' })
})

test('applySave works against a fake entry current/inherited pair', () => {
  const current = {
    entryId: 'mcp-manager',
    servers: { demo: { transport: 'stdio', command: 'old.exe', args: ['--old'], enabled: true } },
    unrelated: { keep: true },
  }
  const inherited = {
    servers: { base: { transport: 'stdio', command: 'base.exe', enabled: true } },
    inheritedOnly: 7,
  }
  const before = structuredClone(current)
  const outcome = applySave(current, inherited, { name: 'demo', transport: 'stdio', command: 'new.exe' })

  assert.equal(outcome.action, 'updated')
  assert.equal(outcome.config.servers.demo.command, 'new.exe')
  assert.deepEqual(outcome.config.servers.demo.args, ['--old'])
  assert.deepEqual(outcome.config.servers.base, inherited.servers.base)
  assert.deepEqual(outcome.config.unrelated, { keep: true })
  assert.equal(outcome.config.inheritedOnly, 7)
  assert.deepEqual(current, before, 'current stays untouched')

  const added = applySave(current, inherited, { name: 'fresh', transport: 'streamable-http', url: 'https://example.test/mcp' })
  assert.equal(added.action, 'added')
  assert.equal(added.config.servers.fresh.url, 'https://example.test/mcp')
})

test('a fake editor sees a failed save throw before any write', async () => {
  let written = 0
  const fakeEditor = {
    async edit(_entry, change) {
      const next = change({ servers: {} }, {})
      written += 1
      return next
    },
  }
  await assert.rejects(async () => {
    await fakeEditor.edit({ options: { id: 'mcp-manager' } }, (current, inherited) => {
      return applySave(current, inherited, { name: 'bad name', transport: 'stdio', command: 'x' }).config
    })
  }, /Server name must match/)
  assert.equal(written, 0)
})

test('applyRemove deletes only after confirm and keeps other layers', () => {
  const current = { servers: { demo: { transport: 'stdio', command: 'demo.exe' } }, keep: 1 }
  const inherited = { servers: { base: { transport: 'stdio', command: 'base.exe' } }, extra: 2 }
  assert.throws(() => applyRemove(current, inherited, 'demo', false), (error) => error.code === 'CONFIRMATION_REQUIRED')
  const outcome = applyRemove(current, inherited, 'demo', true)
  assert.deepEqual(Object.keys(outcome.config.servers), ['base'])
  assert.equal(outcome.config.keep, 1)
  assert.equal(outcome.config.extra, 2)
})

test('mergeConfigLayers keeps non-server keys and replaces servers', () => {
  const config = mergeConfigLayers({ b: 2 }, { a: 1, b: 0 }, { demo: { transport: 'stdio', command: 'x' } })
  assert.deepEqual(config, { a: 1, b: 2, servers: { demo: { transport: 'stdio', command: 'x' } } })
})

test('serverViews projects required fields and omits env/headers secrets', () => {
  const servers = {
    local: { transport: 'stdio', command: 'x.exe', args: ['--a'], cwd: 'C:/x', env: { TOKEN: 'secret' }, enabled: true },
    remote: { transport: 'streamable-http', url: 'https://example.test/mcp', headers: { Authorization: 'secret' }, enabled: false },
  }
  const rows = serverViews(servers, new Map([['local', { state: 'ready' }]]))
  assert.deepEqual(rows[0], {
    name: 'local',
    transport: 'stdio',
    command: 'x.exe',
    args: ['--a'],
    cwd: 'C:/x',
    url: null,
    enabled: true,
    status: { state: 'ready' },
    source: 'config',
  })
  assert.equal(rows[1].enabled, false)
  assert.equal(rows[1].status.state, 'unknown')
  assert.equal('env' in rows[0], false)
  assert.equal('headers' in rows[1], false)
})

test('registeredViews marks plugin registrations and retained records', () => {
  const rows = registeredViews([
    { name: 'ssh', configured: true, status: { state: 'ready' } },
    { name: 'gone', configured: false, status: { state: 'failed' } },
  ], new Set(['local']))
  assert.deepEqual(rows.map((row) => [row.name, row.source, row.transport]), [
    ['ssh', 'registered', null],
    ['gone', 'retained', null],
  ])
})
