# search-sessions-fulltext

Use **Search** at the foot of the left sidebar. It searches titles, human messages and completed replies. Select a text result to load the matching message while retaining the query and results. One row per matching message; up to 20 rows. Archived and subagent sessions are not shown. The first text search can take longer while the host builds its in-memory index.

This plugin does not replace boot artifacts. When its sidebar control mounts, it visually hides the built-in search button in DSH 0.2.2-rc.5 and 0.3.0-rc.1 (see the DSH 0.3.0 section). Disabling the plugin restores that button.

## DSH 0.3.0

Version 1.1.1 declares DSH **0.3.0-rc.1** (`engines.dsh: "0.3.0-rc.1"`; was `0.2.2-rc.5`). It fixes the two 0.3.0 gaps recorded by 1.1.0 while keeping the 0.2.2 code path working.

**Fixed in 1.1.1.**

- **Native search button hiding.** The 0.2.2 CSS-module fingerprint `.GAkraW_searchButton` is no longer the only selector: the rule now lists `.GAkraW_searchButton` (0.2.2), `.bhn1Oq_searchButton` (0.3.0-rc.1, from `dsh-client-ui-workspace/lib/client.js` `WorkspaceBrowser.module.css`) and a hash-agnostic `button[class*="_searchButton"]` attribute selector on the same sidebar button. Any future CSS-module hash still matches while its own inline `sft-*` controls in the same sidebar footer do not. `SearchSessionsFulltext.status().nativeHidden` probes the same three selectors.
- **Locale selection.** DSH 0.3.0 `locale.getSnapshot()` returns `{ active, locales, revision }`, where `active` is the locale id string (e.g. `"ru"`). The panel now reads `local?.active ?? local?.id ?? local?.locale ?? navigator.language`, so the Russian/English label dictionaries follow `Settings → General → Language` on 0.3.0 and still work on 0.2.2 (which exposes `id`/`locale`).

**What changed in DSH 0.3.0.** Sessions are split into store/data layers, but the APIs this plugin uses keep their names and shapes: host `ctx.sessions`/`sessionQuery`/`sessionPersistence`/`sessionController`; client `sessions.search`, `sessions.using(..., { source: 'workspaceOperation' })`, `binding.session.loadThrough(seq)`, `sessions.retainInfo(...).getSnapshot().retainedBy.mainView`; slot `sidebar.footer.action`; jump anchors `[data-chat-node-key]`, `[data-chat-group-part]`, `[data-turn-process-hidden]`.

**Known remaining 0.3.0 gaps (not patched in this release).**

- It still patches the private `ctx.sessionController.listState.search` (declared `private`; works today, but is not a public contract); `observation.events` is deprecated in 0.3.0 (still returned by `observeSession`).
- The audit plan also suggests evaluating the native `session-persistence-sqlite` + full-text util as a replacement for this plugin.

**What was checked.** Static: 0.3.0-rc.1 class names and the locale snapshot shape were read from the installed `dsh030-run/node_modules`; `node --check` passes for `client.js`, `index.js` and `search.js`. No automated test suite exists for this plugin.

**What is not verified.** Live 0.3.0 run: text search, result jump, Cyrillic/Latin queries, native-button hiding and ru/en dictionary choice need the isolated 0.3.0 bench.

## DSH 0.3.0-rc.4

Version 1.1.2 replaces the exact `engines.dsh` `0.3.0-rc.1` with the range `>=0.3.0-rc.1 <0.4.0`; code unchanged. No API used by this plugin changed in rc.2–rc.4 (`ctx.sessions`, `sessionQuery`, `sessionPersistence`, `sessionController.listState.search`, `locale.getSnapshot`, slot `sidebar.footer.action`).

Checked: `node --check client.js index.js search.js` — ok; `package.json` valid JSON without BOM; there is no automated test suite for this plugin; live run not performed.
