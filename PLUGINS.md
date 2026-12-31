# DSH plugin sources and update map

This repository is the release/index copy for local DSH plugins. It is not the
working source for every plugin. This file is the single map of where each
plugin comes from, how it gets into the live profile, and how to update it
without letting an old copy reappear after a DSH upgrade.

Use these paths relative to the machine's DSH workspace and `$DSH_HOME`.

## `@local/session-dispatcher`

- **Working source of truth:** `<workspace>/session-dispatcher` (linked into
  the live profile as `@local/session-dispatcher`).
- **Release copy:** `packages/session-dispatcher` in this repository. The
  release files are `index.js`, `lib/`, `src/`, `client.js`, `package.json`,
  `cordis.patch.yml`, `locale/`, `docs/`, `icon.svg`, `README.md`. Tests stay
  in the working source and are not part of the npm package.
- **Current line:** `version: 1.0.1`, `engines.dsh:
  ">=0.4.0-rc.1 <0.5.0-0"`, verified with DSH `0.4.0-rc.2`.
- **Update:** edit the working source, run `node --test test/*.test.mjs` and
  `node build.mjs` when the client changes, then copy only the release files
  into `packages/session-dispatcher`. Run `node scripts/check-packages.mjs`,
  commit the package, run `node scripts/build-index.mjs`, commit `index.json`,
  and push a topic branch.
- **Never** edit a profile `node_modules` copy of this plugin as the source:
  the profile link already points at the working source.

### Timeline delegation context

When Timeline is active for a root session, `session-dispatcher` reads the
live `timeline.stateOf(session)` service and automatically adds the manager's
active tree reference to a `subagent` prompt if the prompt does not already
contain an explicit `Timeline: tree=...; tasks=...` line. The added line lists
the tree's non-retired task IDs and reminds the worker that `timeline_*` tools
are manager-only, so it should report progress, blockers, and results to its
parent through normal agent messages or `send_message`.

The auto-added reference is intentionally limited to the `subagent` tool on
root agents. Workers still do not receive Timeline planning tools; the
Timeline plugin denies those tools by design for sessions with
`origin: "subagent"`. If Timeline is active but its state is unreadable or
incomplete, the wrapper blocks the call before launching a worker and returns
the exact `Timeline: tree=...; tasks=...` line to add. With no active tree the
prompt is left untouched.

## `@zaimokuza/dsh-acp-adapter`

- **Package origin:** upstream npm `@zaimokuza/dsh-acp-adapter`; the profile
  currently installs `0.4.0-rc.2.1`, which declares
  `engines.dsh: "0.4.0-rc.2"`.
- **Canonical local patch worktree:** `<workspace>/opencode-orchestrator/
  dsh-acp-adapter-04-questions` on branch `fix/opencode-questions-0.4`.
  It is based on the current fork main (`a81e8696`) and carries both the
  observed live workspace catalog (`e4f57c4a`, formatted in `aafad0b2`, merged
  by PR #1) and the managed OpenCode question relay (`24033af7`, merged by
  PR #2). The older `dsh-acp-adapter-04-live-catalog` worktree is superseded.
- **Live workspace catalog patch:** a real ACP session's `session/new` config
  options and `config_option_update` become more authoritative than the
  disposable temp-directory probe for `listModels` / `resolveModelInfo`. This
  is required because OpenCode exposes a workspace-scoped provider catalog and
  its probe can see only the fallback `opencode/*` catalog. The 0.4
  `ModelDiscoveryQueue` / `waitForModel` readiness mechanism is preserved.
- **Managed OpenCode question relay:** a verified `question` from a managed
  OpenCode child stays pending, is delivered to the tree root as a native
  subagent message with an opaque request ID, and is answered once through
  `answer_acp_question`. The root may answer from context or ask the owner
  first; permissions and ordinary non-managed questions keep the native path.
  The relay uses generic DSH `ctx.agents` / `ctx.subagents`, not
  `@sshirkit/dsh-orchestrator`. If `session-dispatcher` tool mask is enabled,
  add `answer_acp_question` to its allowed list.
- **Build:** use the project-pinned Node `24.22.3` (the system Node may be
  newer and fail the engines check), run `pnpm install --frozen-lockfile`,
  tests, `pnpm build`, and `pnpm verify`.
- **Install the fork's runtime patch:** after building the tagged worktree,
  copy the changed runtime files from `lib/` into the profile's
  `node_modules/@zaimokuza/dsh-acp-adapter/lib/` (live-catalog trio plus the
  relay's `host/composition`, `domain/policy`, `client/data/feedback` and
  rebuilt `client.js` files). Do not hand-edit these files as a permanent
  source: the worktree above is the source. Reload the plugin with
  `plugin_manager` `set_bundle` false/true only when no sessions are active;
  ACP restart requires all DSH sessions stopped and separate user approval.
- **After a DSH/adapter upgrade:** install the release matching the DSH
  runtime first (`engines.dsh` must match), then port both local patches
  (live catalog and question relay) onto the new upstream tag in a fresh
  worktree and rebuild. A DSH upgrade reinstalls the registry package and
  overwrites an in-place fork. Do not run the old 0.3.0-rc.5.1 adapter on DSH
  0.4.x. The old probe-recovery commit `7f3414a9` is deliberately not ported:
  DSH 0.4 already publishes catalog changes with `llm/models-updated` via
  `onModelsChanged`.
- **Historical 0.3 patch:** the earlier `fix/provider-readiness-rc51` /
  `2a8da72` worktree was a 0.3.0-rc5.1 line; its live-catalog idea was carried
  into `e4f57c4a` and the old worktree was removed.

## DSH 0.4 subagent preset workaround

DSH `0.4.0-rc.2` ships `@deepseek-ai/dsh-progress-updates`, which adds
`"Send the user a 1–2 sentence update before starting..."` to a preset's
system prompt. With DeepSeek Flash through ACP/PTC this can make a subagent
finish a turn after only the progress update, without calling `run_code`.

The profile currently overrides this at profile level in
`$DSH_HOME/profiles/<profile>/cordis.patch.yml`:

- it inserts a `ptc-subagent` preset — a full copy of built-in `ptc` with
  `progress-updates.disabled: true`;
- it overrides `preset-ptc` so that its `tool-subagent` defaults to
  `agentPreset: ptc-subagent`, while root `ptc` sessions keep progress
  updates;
- `subagent_fork` is not changed.

**Maintenance:** this override restates the complete built-in `ptc` preset
from DSH `0.4.0-rc.2`. After the next DSH upgrade, re-read the new built-in
`preset-ptc` config and regenerate the two overrides; do not let it silently
shadow new preset fields. The override lives in the profile, not in this
repository, because it pins a DSH built-in preset revision.

## Cleanup rule

Do not keep extra adapter worktrees, backups, or unpacked tarballs beside the
canonical worktree. Obsolete 0.3 adapter worktrees (`dsh-acp-adapter-current`,
`dsh-acp-adapter-rc51`), temporary restore worktrees, old adapter backups, and
the downloaded rc5.1/rc4.0 tarballs were removed on 2026-12-30 after the 0.4
port was verified. The base repository worktree and unrelated branches are
not sources for this patch.
