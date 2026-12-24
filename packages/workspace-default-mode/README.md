# Workspace defaults

Each Workspace can name two defaults for its conversations, independent of the DSH-wide settings:

- **Default mode** / **Режим по умолчанию** — the permission mode (sandbox + approval), for example Read only or Full access;
- **Session mode** / **Режим сессии** — the agent preset the conversation runs, for example Standard, PTC Mode, Minimal or Creator Mode.

Right-click a Workspace header, or open its **…** menu, then the item. Each parent item shows the saved value (`Default mode · Full access`, `Session mode · PTC Mode`). Pick an entry, or **Follow DSH default** to follow the DSH-wide setting in Settings.

## What the choices do

Both defaults are applied when a conversation in that Workspace is created or reopened before its first message. Changing a default also applies it immediately to the blank conversation that is open in that Workspace, so the composer reflects the choice without starting a new conversation.

Once a conversation has received its first message, both modes belong to that Session's log and no longer follow the Workspace. Sessions created outside a registered Workspace, and subagents, are not touched; subagents keep their parent's composition and permissions.

The session mode uses the same switch as the composer's preset picker: it rebinds the blank Agent to the selected preset revision, which may briefly reload that Agent's preset plugins (for example its tool set). A conversation that has already started is refused by the Host (`agent-preset/locked`) and is left unchanged.

Only presets the pickers currently offer can be saved: the configured permission presets, **Auto review** while its official plugin is loaded, and every registered agent preset. Auto review is experimental — it runs without a sandbox and adds a same-model review before each tool call — and the composer never persists it as a DSH-wide default; a Workspace may still pin it. If the Auto review plugin is later unloaded, a saved Auto default is skipped and shown as unavailable. A saved value whose preset disappears from the profile is likewise ignored at creation.

Labels come from the same locale dictionaries as the composer and the session header (`permission.access`, `settings.agentPreset`), so the menu shows **Creator mode** where the header shows Creator mode, and a Host-supplied preset name wins over the built-in label.

## Persistence and plumbing

The Host stores `workspaceId → { preset }` records through `storageDomain` in two domains, `local_workspace_default_mode` and `local_workspace_session_mode`. Pages read and write through authenticated, owner-only Connection routes (`/api/workspace-default-mode/operate`, `/api/workspace-session-mode/operate`); there is no localStorage, no profile-patch rewrite, and no background scan.

The optional `workspace_default_mode` agent tool lists Workspaces and both modes, and calls the same Host operations as the menus. `kind` selects `permission` or `session`; `preset: null` follows the DSH default, and an optional `expectedPreset` compare-and-set guard rejects stale changes.

## Known limitations

- A blank conversation follows its Workspace defaults each time it is created or reopened, so a one-off mode or preset picked in a blank conversation is replaced when that conversation is reopened.
- Switching the session mode recomposes the blank Agent. The composer updates immediately, but any tools or context contributed by the previous preset are replaced at that moment.
- Removing a Workspace leaves its saved records in the domains; adding the same directory again starts a new Workspace and does not reuse the old choices.
- The context menus are the shipped Web menu, including inside Desktop; there is no native operating-system menu entry.

## Development

`node build.mjs` builds the ModuleLoader artifact `client.js` with React as its only runtime import. `node --test test/*.test.mjs` covers the creation decision rules, both shared Host operations (conflicts, validation, failures, the post-save blank sweep) and both menu shapes. Tests do not emulate React or the DOM.

The read-only Client Inspect provider `WorkspaceDefaultMode.status` reports menu registration and snapshot health per kind; the Host provider of the same name reports saved defaults, both live catalogs and the last creation decisions.

## DSH 0.3.0-rc.4 — 1.3.1

Version 1.3.1 widens `engines.dsh` to `>=0.3.0-rc.1 <0.4.0`. No API changes are required; the plugin logic is unchanged. Internal `VERSION` (Host) and Client Inspect `status.version` were synchronized to `1.3.1`, and `client.js` was rebuilt. Verification: `node build.mjs`; `node --check client.js`; `node --test test/*.test.mjs` — **49/49** tests. Live run in 0.3.0-rc.4 was not performed.

## DSH 0.3.0

Version 1.3.0 declares DSH **0.3.0-rc.1** (`engines.dsh: "0.3.0-rc.1"`; was `0.2.2-rc.5`). Only the declaration and this section changed.

**What changed in DSH 0.3.0.** Declarative `config.agents` was removed and agent creation moved behind `ctx.agents.create/resume/createFromData`. This plugin creates no agents: it reads and switches presets and permission presets on existing sessions. Context-menu registration, both Host routes (`/api/workspace-default-mode/operate`, `/api/workspace-session-mode/operate`), the `workspace_default_mode` tool and the read-only Inspect providers keep their contracts.

**Checked against 0.3.0-rc.1 sources.** All 23 APIs used are present: `storageDomain.open/table` (both v1 domains unchanged, so saved records survive), `workspaceRegistry.get`, `connection.fetch.register`, `tools.register`, `permissionPresets.catalog/current/set/defaultPreset`, `agentPresets.list/resolve/presetForSession/select`, `agents.list`, `sessionProjections.snapshot`, `contextMenus.register`, `contextMenu.icon`. One note: `ctx.sessionProjections.snapshot(session, keys)` is deprecated in 0.3.0 (it works today; the modern form is `getProjections()`).

**Not verified.** The plugin was skipped by `engines` in the isolated 0.3.0 profile and has not been loaded after this bump. The bench must confirm session split behaviour (blank conversation created/reopened, preset applied before the first message, `agent-preset/locked` on an already started one) and the hard `uiSession.sessionStatus` inject contract: 0.3.0 requires an explicit `inject` to read session status. This plugin does not read the status itself, but the surrounding session flows must be verified in that context. Web context menus and the Auto review gating also need a live pass.
