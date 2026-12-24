# Chrome AI Mode search (`@local/web-search-chrome-ai`)

Web-search provider for the DeepSeek Harness web seam (`ctx.web`) that runs
**Google AI Mode** (`google.com/search?udm=50`) in your local Chrome through the
[`agent-browser`](https://github.com/vercel-labs/agent-browser) CLI. One
`web_search` call gets the AI-generated answer (returned as the seam's
`content`) followed by the pages the answer cites (the seam's `sources`).
No paid search API, no API key.

- Provider id: `local-chrome`
- Engine `google`, AI Mode on (`aiMode: true`), interface language `ru`, headless
  (with a desktop Chrome UA — Google refuses AI Mode for the `HeadlessChrome` UA)
- **180-second budget**: provider `timeoutMs: 180000`, and the shipped
  `standard`, `ptc` and `cordis` presets get `searchTimeoutMs: 180000` for
  `web_search` (previously 60 s).
- Requires a Google account signed in inside `profilePath`.

## Upstream code and local changes

Vendored from the MIT-licensed package
[`dsh-web-search-chrome`](https://github.com/tabsp/dsh-web-search-chrome) `0.1.1`
(upstream `lib/index.js` SHA-256
`87943eb8718d5f4ae8e96ca48ef3dcee558e5c0517adecc80d29323133a6c62d`, see
`LICENSE.upstream`). This bundle mounts an adapted copy (`index.js`, SHA-256
`cdc1572f0b1ea623ea6420ebea78992e995539e3153bf9eca8b5114bb23a588e`) with these
changes:

1. **DSH 0.3.0 runtime.** `peerDependencies` declare
   `@deepseek-ai/dsh-web >=0.3.0-rc.1 <0.4.0` and
   `@deepseek-ai/schemastery ^3.18.1`; the 0.3.0 web seam keeps the provider
   API (`ctx.web.registerSearchProvider`, `available()`, `search()`, the
   `WebSearchResult` shape and the `WebError(message, code, options)` form), so
   the provider code needs no change beyond the range.
2. **Google `/goto` result links.** Google wraps organic results as
   `https://www.google.com/goto?url=<opaque token>`; the page-side extractor
   keeps those anchors and a host-side `resolveEngineRedirects()` follows the
   engine's `302 Location` to recover the real `https://` target.
3. **AI Mode.** `aiMode` switches the URL to `udm=50`, passes
   `userAgent`/`launchArgs` to agent-browser, and uses
   `AI_MODE_EXTRACTION_SCRIPT` to wait for the streamed answer (up to 150 s,
   with early exit when the page settles without an answer), extract it with its
   citation links, and return `{ content, sources, truncated }`. The extractor
   also detects Google's "AI Mode is not currently available" and `/sorry`
   challenge pages and reports them as actionable errors.
4. **Self-healing registration.** The seam keeps provider registrations for the
   service lifetime, and a profile recomposition can recreate the web service
   without re-running `apply`. A 4-second keep-alive re-registers the provider
   when it disappears and replaces stale registrations from an older generation.
5. **Longer budgets.** This bundle's patch raises the provider hard timeout to
   180 s and overrides the shipped `standard`/`ptc`/`cordis` preset declarations
   so their `tool-web` row uses `searchTimeoutMs: 180000` instead of 60 000.

Reproduce from the upstream tarball:

```sh
node patches/patch-0.1.1.cjs   <work>/index.js                 # DSH 0.2.2 + /goto resolution
node patches/patch-ai-mode.cjs <work>/index.js patches/ai-mode-extraction.js
```

## DSH 0.3.0

Version 2.3.0 targets DSH **0.3.0-rc.1**. The install blocker was the peer range:
`@deepseek-ai/dsh-web ^0.2.2-rc.1` cannot match a 0.3.0 runtime, so the peer is
now `>=0.3.0-rc.1 <0.4.0` and the package declares the same range in
`engines.dsh` (`^0.3.0` alone still fails against the `0.3.0-rc.1` prerelease;
the range is checked with `includePrerelease`). The 0.3.0 seam is
source-compatible with this provider: search providers still register with
`ctx.web.registerSearchProvider({ id, available(), search() })` and return
`{ content?, sources, truncated }`, `WebError` keeps `(message, code, options)`
with `cause`, and the seam still owns the single `web` Remote plus the
`web/providers-changed` event the keep-alive expects. The bundle patch rows
mount the provider and patch the existing `web`, `tool-web` and `preset-*`
rows, so the patch applies to 0.3.0 without id changes.

Known limitation: the three `preset-standard`/`preset-ptc`/`preset-cordis` rows
restate the **pre-0.3.0** shipped plugin lists, while the 0.3.0 shipped presets
add `tool-cordis`/`tool-document` and swap `tool-executor-ptc` for
`tool-registry-ptc` in `ptc`; a patch `config` replaces the row's config
wholesale, so these overrides can drop the newer preset plugins on 0.3.0.
Reconcile those lists with the shipped `presets/*.patch.yml` before relying on
the 180-second preset budget on 0.3.0; the provider registration, `web` row and
the `tool-web: { fetch: true, searchTimeoutMs: 180000 }` intent do match this
release.

## DSH 0.3.0-rc.4

`engines.dsh` and the `@deepseek-ai/dsh-web` peer range are already `>=0.3.0-rc.1 <0.4.0` and cover 0.3.0-rc.4 — neither version 2.3.1 nor the code changed. No API used by the provider changed in rc.2–rc.4: the web seam (`ctx.web.registerSearchProvider`, `WebError`, `web/providers-changed`, `tool-web.searchTimeoutMs`) is untouched; the rc.3 `chat` preset `tool-registry-native.allow` change does not affect this bundle because `cordis.patch.yml` only overrides `preset-standard`, `preset-ptc` and `preset-cordis`, and the `ptc` row already names `@deepseek-ai/dsh-tool-registry-ptc`. The known limitation above (restated preset plugin lists, recorded for 0.3.0-rc.1) remains open and is not an rc.2–rc.4 regression.

Checked: `node --check index.js` — ok; `package.json` valid JSON without BOM (escaped `\u003e`/`\u003c` preserved); static review of patch ids and code references; live Chrome search not performed.

## Configuration

Bundle patch, row `web-search-chrome-ai`:

| Key | Value here | Meaning |
|---|---|---|
| `profilePath` | `<path-to-chrome-profile>` | Chrome user-data dir; holds the Google sign-in |
| `agentBrowserPath` | `<path-to-agent-browser>\agent-browser-win32-x64.exe` | Native CLI (a `.cmd` shim cannot be spawned without a shell) |
| `engine` | `google` | `google` (required for AI Mode) or `bing` |
| `aiMode` | `true` | `udm=50` AI Mode; `false` falls back to regular organic results |
| `userAgent` | desktop Chrome 157 UA | Replaces the `HeadlessChrome` UA AI Mode refuses |
| `launchArgs` | `--disable-blink-features=AutomationControlled` | Removes the automation flag Google probes |
| `hl` | `ru` | Interface/answer language |
| `headed` | `false` | Headless; `true` shows the window |
| `timeoutMs` | `180000` | Hard per-search timeout |
| `cacheTtlMs` | `0` | Disk cache off (answers are fresh; session cache stays) |

The `web_search` tool budget comes from the preset, not this row: the bundle
overrides `preset-standard`, `preset-ptc` and `preset-cordis` with the shipped
plugin list and `tool-web: { fetch: true, searchTimeoutMs: 180000 }`. Preset
changes apply to **new sessions**; a session that already started keeps the
revision it began with.

## Sign-in and challenges

AI Mode needs the Google account signed in inside `profilePath`. This profile was
signed in manually in a plain Chrome window (`--user-data-dir=<profilePath>`, no
automation flags); agent-browser reuses those cookies headless. If the session
expires or Google challenges the browser, open the profile visibly, sign in /
solve the challenge once, and close it:

```sh
"<path-to-chrome>\chrome.exe" --user-data-dir="<path-to-chrome-profile>" https://accounts.google.com/
```

Replace `<path-to-chrome>` with the local Chrome executable and
`<path-to-chrome-profile>` with the same directory configured in `profilePath`.

## Privacy

Search terms and the signed-in account's cookies live in this dedicated Chrome
profile. Queries go to Google from this machine and are subject to Google's usual
tracking and account history. Your ordinary Chrome windows and profile are not
touched.

## License

Vendored provider code: MIT (`LICENSE.upstream`). `agent-browser` is an
independent Apache-2.0 CLI.
