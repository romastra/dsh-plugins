# MCP servers admin (local DSH plugin)

Host-side tools for adding, changing, removing, restarting and probing MCP
servers in the **live DSH profile**. It is a headless capability: it does not add
a settings page. A GUI can later call the same operations.

The plugin never edits profile YAML itself. Every write goes through
`ctx.configEditor.edit(entry, change)` for the Loader row that owns
`mcp-manager`, so Loader reconciliation, validation and rollback stay in DSH.

## Layout

```text
mcp-servers-admin/
  package.json          @local/mcp-servers-admin, dsh.bundle.patch
  cordis.patch.yml      insert id: local-mcp-servers-admin
  index.js              plugin exports + five ctx.tools.register calls
  lib/config.js         pure validation / add-update-remove transforms
  test/config.test.js   pure transform + fake entry/current tests
  test/plugin.test.js   fake Host: tool handlers, editor, manager
  scripts/asar.mjs      dev-only read-only app.asar inspector
```

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `mcp_servers_list` | none | `{servers:[{name,transport,command,args,cwd,url,enabled,status,source}], entryId, documentPath}` |
| `mcp_servers_save` | `name`, `transport`, optional `command`, `args`, `cwd`, `env`, `url`, `headers`, `enabled` | `{ok:true,name,persisted:true,action:'added'|'updated',entryId,documentPath}` |
| `mcp_servers_remove` | `name`, `confirm` (must be `true`) | `{ok:true,name,removed:true,entryId,documentPath}` |
| `mcp_servers_restart` | `name` | `{ok:true,name,available:true}` |
| `mcp_servers_probe` | `name` | `{ok,name,available,status}` or an honest `available:false` message |

### Save semantics

- `name` must match `/^[A-Za-z0-9_-]{1,32}$/` (the manager's own pattern).
- `transport` is exactly `stdio` or `streamable-http`.
- `stdio` requires a non-empty `command`; `url` and `headers` are refused.
- `streamable-http` requires an absolute `http(s)` `url`; `command`, `args`,
  `env` and `cwd` are refused.
- Omitted fields keep their existing value when the transport is unchanged.
  Changing transport drops the old transport's fields.
- Manager-owned extras on an existing entry (`startupTimeoutMs`,
  `toolCallTimeoutMs`, `closeTimeoutMs`, `reconnect`) are preserved.
- `env`, `headers` and the other maps must have string values.
- `remove` demands `confirm:true` and refuses plugin-registered servers.
- A failed validation or a rejected Loader reconciliation happens before the
  profile patch is committed; `configEditor.edit` also rolls back a failed
  post-write reconciliation.

`mcp_servers_list` deliberately omits `env` and `headers` so tool output does
not echo credentials. Updating a server without those fields keeps existing
values; passing them replaces the whole map.

## Enabling the plugin

The live profile is **not** modified by this package. Choose one path:

### A. CLI install (recommended)

Fully quit DeepSeek Harness Desktop first (the desktop profile is locked while
it runs), then from PowerShell:

```powershell
dsh plugin --profile desktop add link:<path-to-mcp-servers-admin>
```

The plugin manager installs the dependency and activates its bundle. Start
Desktop again. This is the same flow used for the other `@local/*` plugins.

### B. Manual profile entry

Only if you manage `%USERPROFILE%\.dsh\profiles\desktop\package.json` yourself:

1. Add to `dependencies`:
   ```json
   "@local/mcp-servers-admin": "link:<path-to-mcp-servers-admin>"
   ```
2. Add `"@local/mcp-servers-admin"` to `dsh.profile.bundles`.
3. Run `pnpm install` in the profile directory (or let the plugin manager do it).
4. Restart Desktop.

After either path, the five tools appear to agents in a new or refreshed
session. The plugin has no Settings page; ask the agent to call the tools.

## Configuration

The only option is the Loader entry id, default `mcp-manager`:

```yaml
- id: local-mcp-servers-admin
  name: '@local/mcp-servers-admin'
  config:
    entryId: mcp-manager
```

The plugin injects `tools`, `mcpManager`, `configEditor` and `loader`.

## Tests

```powershell
cd <path-to-mcp-servers-admin>
node --test test/*.test.js
```

`test/config.test.js` covers pure add/update/remove, validation, transport
switches, confirmation refusal and non-mutation. `test/plugin.test.js` applies
the real plugin to a fake Host with a fake `configEditor` entry/current object,
fake `mcpManager` and fake tool registry; no live profile is touched.

## Known limits

- Depends on DSH 0.3.x host services (`mcpManager`, `configEditor`, `loader`,
  `tools`; tested against `0.3.0-rc.4`). If any of them differs in another build,
  tools fail loudly rather than guessing.
- `mcp_servers_probe` uses `ctx.mcpManager.probe(name, {signal})` when present
  and reports `available:false` when it is not.
- Plugin-registered MCP servers (for example a bridge's own server) are listed
  but cannot be edited or removed here; disable the owning plugin instead.
- Runtime restart/probe were exercised against fakes, not a live MCP process.

## DSH 0.3.0

Version 1.0.0 targets DSH **0.3.0-rc.1** (`engines.dsh: "0.3.0-rc.1"`; was `0.2.2-rc.5`). The major bump is a product decision, not an API break: **the five host tools stay, the MCP UI stays native.** DSH 0.3.0 ships a user-facing MCP surface — the experimental Connectors page (`@deepseek-ai/dsh-client-ui-connectors`, an official connector bundle) imports and serves MCP servers, and the manager exposes `restart`/`probe`/`watch` to a management surface. This package deliberately adds no settings page and no duplicate UI; it remains the headless capability that an agent (or a future surface) can call.

**Verified in the 0.3.0-rc.1 sources.**

- `ctx.mcpManager.list()`, `restart(name)`, `probe(name, { signal })` — present (`mcp-manager/src/index.ts:163,264,295`); `probe` is also exposed as the `probe` Remote.
- `ctx.configEditor.configuration()`, `edit(entry, change)`, `documentPath` — present (`boot/config-editor/src/index.ts:81,136,62`); writes still go through Loader reconciliation with rollback.
- `ctx.loader` entry lookup by `entryId` (default `mcp-manager`) and `ctx.tools.register` are unchanged.

**Not verified.** The plugin was skipped by `engines` in the isolated 0.3.0 profile and has not been loaded live after this bump. Live `list/save/remove/restart/probe` against a real MCP process, and a profile-patch write on 0.3.0, still need the bench. Unit tests are unchanged and were not run against the 0.3.0 runtime.

## DSH 0.3.0-rc.4

Version 1.0.1 replaces the exact `engines.dsh` `0.3.0-rc.1` with the range `>=0.3.0-rc.1 <0.4.0`; code unchanged. None of the host services this plugin uses (`mcpManager`, `configEditor`, `loader`, `tools`, and the `configEditor` entry lookup) changed in rc.2–rc.4; the rc.2–rc.4 changes (`agent-loop.agents`, `tool-registry-native.allow`, `working-directory-context.required`, CUA, user-questions deadline, `plugins.item.control`) do not touch it.

Checked: `node --test test/*.test.js` — 27/27 (fake Host, no live profile); `package.json` valid JSON without BOM. Live `mcp_servers_*` against a real 0.3.0-rc.4 profile not performed.
