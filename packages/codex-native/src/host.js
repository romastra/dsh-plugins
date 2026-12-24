import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
// Resolve only the application-supplied modules; never install or patch them.
const entry = process.argv.find(arg => typeof arg === 'string' && /[\\/]dsh[\\/].*\.(?:js|mjs|cjs)$/.test(arg));
const anchor = process.resourcesPath ? process.resourcesPath + '/app.asar/dsh/package.json' : entry;
if (!anchor) throw new Error('CODEX_NATIVE_HOST_UNAVAILABLE');
const requireHost = createRequire(anchor);
// Paths relative to the pi-ai package root. The packaged Desktop nests the
// package under the Harness package's node_modules; a flat npm/CLI install
// resolves it through the ordinary node_modules search path instead.
const pinnedEntrypoints = {
  '@earendil-works/pi-ai': 'dist/index.js',
  '@earendil-works/pi-ai/providers/openai-codex': 'dist/providers/openai-codex.js',
};
const packageNameOf = specifier => {
  const segments = specifier.split('/');
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
};
function packageDirFor(packageName) {
  const segments = packageName.split('/');
  const nested = join(dirname(anchor), 'node_modules', ...segments);
  if (existsSync(join(nested, 'package.json'))) return nested;
  for (const searchPath of requireHost.resolve.paths(packageName) ?? []) {
    const directory = join(searchPath, ...segments);
    if (existsSync(join(directory, 'package.json'))) return directory;
  }
  return undefined;
}
function resolveHost(specifier) {
  const pinned = pinnedEntrypoints[specifier];
  if (pinned !== undefined) {
    const directory = packageDirFor(packageNameOf(specifier));
    if (directory !== undefined) return join(directory, pinned);
  }
  return requireHost.resolve(specifier);
}
export async function hostModule(specifier) {
  return import(pathToFileURL(resolveHost(specifier)).href);
}
export function hostVersion(specifier) {
  let directory = dirname(resolveHost(specifier));
  const expected = packageNameOf(specifier);
  for (let depth = 0; depth < 6; depth++) {
    try { const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')); if (manifest.name === expected) return manifest.version; } catch {}
    directory = dirname(directory);
  }
  throw new Error('CODEX_NATIVE_HOST_VERSION_UNAVAILABLE');
}
