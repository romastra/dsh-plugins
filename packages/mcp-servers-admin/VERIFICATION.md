# Verification

Date: 2026-11-29. Host: DSH 0.2.2-rc.5 (app.asar). No live profile was modified.

## API facts checked in the shipped sources

| Fact | Source |
| --- | --- |
| Loader entry id is `mcp-manager` | `@deepseek-ai/dsh-web-app/cordis.patch.yml` line 154 |
| `ConfigEditor.edit(entry, change)` receives `(current, inherited)` and validates before persisting | `@deepseek-ai/dsh-config-editor/src/index.ts` lines 87-153 |
| `mcpManager.list()` returns `{name, configured, status}[]`, `restart(name)`, `probe(name, options)` | `@deepseek-ai/dsh-mcp-manager/src/index.ts` lines 269-403 |
| Manager accepts `stdio` / `streamable-http`, name pattern `^[A-Za-z0-9_-]{1,32}$` | `@deepseek-ai/dsh-mcp-manager/src/index.ts` lines 87-165 |
| Patch overrides replace an entry's `config` key wholesale | `@deepseek-ai/cordis-plugin-include/src/patch.ts` lines 102-105 |
| `ctx.tools.register` needs `parameters` and canonical `output` | `@deepseek-ai/dsh-tools/src/index.ts`, `contracts.ts`; pattern taken from `mcp-task-bridge/index.js` |

## Commands run

### Syntax

```text
PS> node --check index.js
exit code 0
```

### Unit + fake-Host tests

```text
PS> node --test test/*.test.js
✔ server names follow the manager pattern
✔ transport is limited to stdio and streamable-http
✔ stdio add fills defaults and keeps provided fields
✔ stdio without command is refused
✔ http add requires an absolute http(s) url
✔ cross-transport fields are refused before a write
✔ update keeps omitted fields and manager-owned extras
✔ update can clear args, disable, and change transport
✔ upsert adds and updates without mutating the input map
✔ remove refuses without confirm:true and never mutates
✔ remove rejects unknown names
✔ effectiveServers merges inherited then profile values
✔ applySave works against a fake entry current/inherited pair
✔ a fake editor sees a failed save throw before any write
✔ applyRemove deletes only after confirm and keeps other layers
✔ mergeConfigLayers keeps non-server keys and replaces servers
✔ serverViews projects required fields and omits env/headers secrets
✔ registeredViews marks plugin registrations and retained records
✔ plugin exports the expected identity and registers five tools
✔ list merges configured and registered servers with runtime status
✔ save persists through the fake editor and preserves inherited servers
✔ save validation failures do not reach a write
✔ remove requires confirm:true and never writes on refusal
✔ remove refuses plugin-registered servers
✔ restart and probe call the manager services
✔ probe reports honestly when the manager has no probe method
✔ the tool registry disposes cleanly through ctx.effect
ℹ tests 27
ℹ pass 27
ℹ fail 0
```

The fake Host in `test/plugin.test.js` uses a fake `configEditor` row with
`current` and `inherited` objects, a fake `mcpManager` and a fake
`ctx.tools` registry. It never opens the desktop profile.

### Isolated bundle install

A throwaway DSH home was created under `.verify-home`, then:

```text
PS> $env:DSH_HOME='...\mcp-servers-admin\.verify-home'
PS> dsh plugin --profile verify add link:<path-to-mcp-servers-admin>
dsh: initialized profile verify at ...\.verify-home\profiles\verify
+ @local/mcp-servers-admin 0.1.0 <- ..\..\..

PS> dsh --profile verify --dump-config | Select-String 'mcp-servers-admin|mcp-manager'
# == @local/mcp-servers-admin
- id: local-mcp-servers-admin
  name: '@local/mcp-servers-admin'
```

This proves the package manifest, dependency install and `cordis.patch.yml`
insert are accepted by the plugin manager and config composer.

## Not verified

- Applying the patch to the live `desktop` profile. That was explicitly out of
  scope; no file under `%USERPROFILE%\.dsh\profiles\desktop` was changed.
- Registering the five tools in a running Host and hot-reloading after a write.
  The fake Host covers handler logic, not the real Loader journal.
- A real MCP handshake through `mcp_servers_probe` and a real instance rebuild
  through `mcp_servers_restart`.
- The Settings / Built-in plugins UI. This package is host-only and does not add
  a card or form; it exposes tools.
