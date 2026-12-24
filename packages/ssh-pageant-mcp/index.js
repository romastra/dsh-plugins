/**
 * Host half of the bundle: nothing to run.
 *
 * The bundle's visible contribution is the MCP servers editor, a Client
 * section registered from `./client`. The Host composes a package's browser
 * half only for a Loader entry that resolves to that package, so the bundle
 * declares its own row in `cordis.patch.yml`; that row needs a package root
 * module, and this is it. The servers the section edits belong to the
 * `mcp-manager` row the same patch configures.
 */
export function apply() {}
