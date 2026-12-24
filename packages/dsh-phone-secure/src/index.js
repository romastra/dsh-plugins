import { isAbsolute, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPhoneRuntime } from './runtime.mjs';
import { collectLaunchUrl } from './launch-url.mjs';
import { normalizeHostname } from './host-policy.mjs';

export const name = 'secure-phone-lan';
// DSH 0.3.0 exposes credential verification as the `connection.authentication`
// sub-service; Cordis refuses a dotted access from a plugin that does not
// declare it in `inject`, so it is listed beside `connection` and `webServer`.
export const inject = ['connection', 'connection.authentication', 'webServer'];

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KNOWN = new Set(['hostname', 'port', 'quarantineLimit', 'quarantinePerIp', 'quarantineMs',
  'headerDeadlineMs', 'pollIntervalMs', 'outputDir']);
const LEGACY = new Set(['interfaceGuid', 'stateDir']);

export function resolveConfig(input = {}) {
  const config = {
    hostname: '', port: 63819, quarantineLimit: 10, quarantinePerIp: 3,
    quarantineMs: 120000, headerDeadlineMs: 10000, pollIntervalMs: 5000, ...input,
  };
  for (const key of Object.keys(config)) {
    if (LEGACY.has(key)) {
      throw Object.assign(new Error(`Legacy setting ${key} is no longer supported; use hostname`), { code: 'CONFIG_LEGACY_KEY' });
    }
    if (!KNOWN.has(key)) {
      throw Object.assign(new Error(`Unknown setting ${key}`), { code: 'CONFIG_INVALID' });
    }
  }
  config.hostname = normalizeHostname(config.hostname);
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535 ||
      [80, 443, 3080, 61482].includes(config.port)) {
    throw new Error('Use an internal loopback port from 1024 to 65535, excluding 80, 443, 3080 and 61482');
  }
  if (typeof config.outputDir !== 'string' || !isAbsolute(config.outputDir)) throw new Error('outputDir must be an absolute path');
  config.outputDir = resolve(config.outputDir);
  const insidePackage = relative(packageRoot, config.outputDir);
  if (!insidePackage || (!insidePackage.startsWith('..') && !isAbsolute(insidePackage))) {
    throw new Error('outputDir must not be inside public plugin package assets');
  }
  for (const [name, min, max] of [['quarantineLimit', 1, 10], ['quarantinePerIp', 1, Math.min(3, config.quarantineLimit)],
    ['quarantineMs', 1000, 120000], ['headerDeadlineMs', 1000, 10000], ['pollIntervalMs', 1000, 30000]]) {
    if (!Number.isInteger(config[name]) || config[name] < min || config[name] > max) throw new Error(`Invalid bounded setting: ${name}`);
  }
  return config;
}

export async function apply(ctx, input) {
  const config = resolveConfig(input);
  await ctx.effect(async () => {
    // DSH 0.3.0 moved launch-token minting out of `ctx.connection`. The native
    // authentication provider answers `webserver/entry-url`; emitting it with a
    // clean base URL collects the signed launch link for the QR/artifacts.
    const authenticatedUrl = base => collectLaunchUrl(ctx, base);
    const runtime = await startPhoneRuntime({ connection: ctx.connection, webServer: ctx.webServer, config,
      log: (level, text) => ctx.logger('secure-phone-lan')[level](text),
      dependencies: { authenticatedUrl } });
    // Optional consumers use ctx.get(), not a hard injection: saving this row's
    // config must be able to restart the gateway without disposing their request.
    let unprovide;
    try {
      unprovide = ctx.provide('phoneSecure', Object.freeze({
        entry: ctx.fiber.entry,
        hostname: config.hostname,
        reconcile: () => runtime.reconcile(true),
        status: () => runtime.status(),
      }));
    } catch (error) { await runtime.close(); throw error; }
    return async () => { await unprovide(); await runtime.close(); };
  });
}
