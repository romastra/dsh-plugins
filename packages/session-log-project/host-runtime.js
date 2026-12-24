import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createExportService, EXPORT_PATH, TOOL_PARAMETERS } from './service.js';

// engines.dsh is the compatibility range declared to the loader; the running
// DSH anchor must satisfy the same range. Exact versions and `||` unions work too.
const dshEngine = createRequire(import.meta.url)('./package.json').engines.dsh;
function parseDshVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  return { numbers: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4] ? match[4].split('.') : [] };
}
function compareDshVersions(left, right) {
  const a = parseDshVersion(left), b = parseDshVersion(right);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i += 1) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] < b.numbers[i] ? -1 : 1;
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length === b.prerelease.length ? 0 : (a.prerelease.length ? -1 : 1);
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i += 1) {
    const x = a.prerelease[i], y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1;
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}
export function supportsDshVersion(version, range = dshEngine) {
  if (typeof range !== 'string' || typeof version !== 'string') return false;
  return range.split('||').map(part => part.trim()).filter(Boolean).some(set => set.split(/\s+/).every(token => {
    const match = /^(>=|<=|>|<|=)?(.+)$/.exec(token);
    if (!match) return false;
    const cmp = compareDshVersions(version, match[2]);
    if (cmp === null) return false;
    switch (match[1]) {
      case '>=': return cmp >= 0;
      case '<=': return cmp <= 0;
      case '>': return cmp > 0;
      case '<': return cmp < 0;
      default: return cmp === 0;
    }
  }));
}

// Linked workspace bundles do not resolve the Desktop app's shipped peers via
// ordinary node_modules ancestry. Anchor these public APIs to the running DSH,
// never to an unrelated checkout or a second downloaded copy of the framework.
function installedRequire() {
  const candidates = [process.env.DSH_INSTALL_DIR];
  if (process.resourcesPath) candidates.push(join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'));
  for (const directory of candidates.filter(Boolean)) {
    try {
      const require = createRequire(join(directory, 'package.json'));
      const manifest = require('./package.json');
      if (manifest.name === '@deepseek-ai/dsh' && supportsDshVersion(manifest.version, dshEngine)) return require;
    } catch { /* Try the next verified runtime anchor. */ }
  }
  throw new Error(`Session log with project could not locate the running DSH installation (${dshEngine}).`);
}
const requireDSH = installedRequire();
const { default: Schema } = await import(pathToFileURL(requireDSH.resolve('@deepseek-ai/schemastery')).href);
const logApi = await import(pathToFileURL(requireDSH.resolve('@deepseek-ai/dsh-session-log-export')).href);

export const inject = ['connection', 'fs', 'sessionQuery', 'sessionPersistence', 'attachments', 'workingDirectory', 'tools'];
export const Config = Schema.object({ compressionLevel: Schema.number().step(1).min(0).max(9).default(6) });

export function apply(ctx, config) {
  const service = createExportService(ctx, logApi, config);
  ctx.effect(() => () => service.dispose(), 'session-log-project: lifetime');
  ctx.provide('sessionLogProject', service);
  ctx.effect(() => ctx.connection.fetch.register({
    path: EXPORT_PATH, methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: request => service.response(request),
  }), 'session-log-project: authenticated export');
  ctx.effect(() => ctx.tools.register({
    name: 'session_log_with_project', deferLoading: true,
    description: 'Create a ZIP containing the selected session log, descendant logs, attachments, and its entire current project directory under project/. Includes hidden and ignored files; symbolic links and special files are listed in export notes instead of followed. Saves the ZIP as a file attachment and returns its host path when available. Source files are not modified.',
    parameters: TOOL_PARAMETERS,
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) { return service.save(args.sessionId ?? exec.agent?.id, exec.signal); },
  }), 'session-log-project: shared archive tool');
}
