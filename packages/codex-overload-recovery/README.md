# Codex overload recovery

Host-only hotfix tested on DSH **0.2.2-rc.3**, **0.2.2-rc.5**, **0.3.0-rc.1** and **0.3.0-rc.4**. Install this directory with the normal Plugin Manager. No build, dependencies, account access or install scripts.

## DSH 0.3.0

Version 1.1.0 declared `engines.dsh: 0.3.0-rc.1` and kept the same host contract: the `llm/stream` waterfall, `ctx.llm.providerRetryPolicy(provider)` and `agent.model.current()` still exist in 0.3.0 with unchanged shapes, so only the package metadata changed. Verified on an isolated 0.3.0-rc.1 composition: the plugin activates and `autorecovery_status` returns the selected provider policy (5 retries, `SERVER` included). No Client module or Web build is needed.

## DSH 0.3.0-rc.4

Version 1.1.1 replaces the exact `engines.dsh` `0.3.0-rc.1` with the range `>=0.3.0-rc.1 <0.4.0` and reports `version: "1.1.1"` from `autorecovery_status`. No host API used here changed in rc.2–rc.4 (`llm/stream`, `ctx.llm.providerRetryPolicy`, `agent.model.current()`, `ctx.tools.register`, `ctx.sessionPersistence` are untouched).

Checked: `node --test test/normalize.test.mjs test/diagnose.test.mjs` — 32/32; `test/native.test.mjs` against the installed 0.3.0-rc.4 runtime — 11/12 (the single failure is the pre-existing fixture call to the removed `sessions.fork`, not the plugin; the fixture now uses `dsh-tool-registry-native` and the 0.3.0 `dsh-session-data-persisted`/`dsh-session-store` services instead of the removed `dsh-session` plugin and `dsh-tool-executor-native`); `package.json` valid JSON without BOM.

## Behaviour

The installed pi-ai classifier calls the exact message `Codex error: Our servers are currently overloaded. Please try again later.` `PI_AI_ERROR`. Native normal-mode retries do not include that generic code. This plugin changes **only this terminal error** to `SERVER`, retaining its message and other metadata. It does not change requests, successful output, partial chunks, aborted finishes or other errors.

The existing `@deepseek-ai/dsh-llm-retry` executor then owns the entire recovery: failed-attempt logging, retry budget, exponential backoff, cancellation and retry feedback. It repeats the failed model request in the same open step/turn. Completed tool calls/results remain in history; failed partial tool calls are never dispatched by the loop. There is no extra prompt, new turn, hidden timer or secondary retry budget here.

Use `autorecovery_status` to inspect the selected provider’s effective policy. The classifier does not set that policy. Stock defaults are five retries. The separate Desktop configuration recorded in the [Russian diagnostic report](<FINDINGS.ru.md#L94>) raises the budget to twelve retries on the configured routes, including `TRANSPORT` and `STREAM_CLOSED`. A bounded budget still ends the turn if the outage persists. Retries may be billed by the provider.

## Limits

- Does not promise resumption of a server-side hidden reasoning computation: the failed attempt is regenerated from committed conversation state. Failed partial output remains diagnostic, not model history.
- Does not automatically resume old, already-closed failures, nor repair or rewrite their logs.
- Direct `ctx.llm.stream()` consumers receive corrected classification but remain single-attempt. External CLI subagents are not DSH agent-loop requests.
- Does not change fork eligibility, approvals, sandbox policy, selected model or credentials.
- Narrow wording match deliberately leaves unrelated `PI_AI_ERROR` (including permanent failures) terminal. Explicit 4xx errors are never reclassified.

## Verification

Run the dependency-free unit suites with `node --test test/normalize.test.mjs test/diagnose.test.mjs`. On DSH Desktop, run the full suite from this directory with:

```powershell
& '.\test\run-electron.ps1' -Script '--test' -ScriptArgs @('test/normalize.test.mjs','test/native.test.mjs','test/diagnose.test.mjs')
```

The integration suite uses the installed Electron runtime and actual DSH loop/retry/session/tool packages, with offline scripted adapters; it never calls an external provider or modifies real conversations. The optional `session_id` on `autorecovery_status` audits stored event structure with a read-only handle; aggregate reasoning/replay counts describe the log, not necessarily active model context after compaction.

A [Russian diagnostic report](FINDINGS.ru.md) is included in the package. It documents the real-session audit, UI fork restriction, goal-continuation effects and the distinction between committed replay and an interrupted hidden computation.

The standard retry panel is reused; no Client module or Web build is needed. Rendered Plugin Manager metadata/icon still requires the connected GUI for visual verification.
