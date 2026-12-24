import * as nativeFs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isIpv4Address, isValidHostname } from './node.mjs';

export const STATE_PATH = '/api/phone-access-settings/state';
export const NODE_PATH = '/api/phone-access-settings/node';
export const LIMITS = Object.freeze({ status: 16 * 1024, launchUrl: 4096, qr: 512 * 1024 });
export const RESPONSE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, max-age=0',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));
const PHASES = new Set(['starting', 'ready', 'standby', 'error', 'disabled']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

class FixedFailure extends Error {
  constructor(code, message = code) { super(message); this.code = code; }
}
const fail = code => { throw new FixedFailure(code); };
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
function inside(candidate, parent) {
  const rel = relative(parent, candidate);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}
function date(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : null;
}
function validPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
}
function safeAlias(value) {
  return typeof value === 'string' && value.trim() && value.length <= 1024 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
function empty(state = 'unavailable', errorCode = 'STATUS_UNAVAILABLE') {
  return {
    state, hostname: null, origin: null, resolvedAddress: null, interfaceAlias: null, port: null,
    frontCertificateNotAfter: null, errorCode, launchUrl: null, qrDataUrl: null, updatedAt: null,
  };
}
function statusHeader(value, now) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !PHASES.has(value.phase)) fail('STATUS_INVALID');
  if (value.version !== 3) {
    // A legacy (v2) status file means @local/dsh-phone-secure has not been
    // updated to the status-v3 release yet; never misparse it as v3.
    throw new FixedFailure('STATUS_INVALID', 'gateway status is not version 3; update @local/dsh-phone-secure to the current release');
  }
  if (!Number.isInteger(value.generation) || value.generation < 0) fail('STATUS_INVALID');
  const updated = date(value.updatedAt);
  if (updated === null || updated > now) fail('STATUS_INVALID');
  return updated;
}
function readyFields(status, now) {
  if (!isValidHostname(status.hostname)) fail('STATUS_INVALID');
  const hostname = status.hostname;
  const expectedOrigin = `https://${hostname}`;
  if (status.origin !== expectedOrigin) fail('STATUS_INVALID');
  let url;
  try { url = new URL(status.origin); } catch { fail('STATUS_INVALID'); }
  if (url.protocol !== 'https:' || url.hostname !== hostname || url.port !== '' ||
      url.origin !== status.origin || url.username || url.password || url.search || url.hash || url.pathname !== '/') fail('STATUS_INVALID');
  if (!isIpv4Address(status.resolvedAddress)) fail('STATUS_INVALID');
  if (!safeAlias(status.interfaceAlias)) fail('STATUS_INVALID');
  let frontCertificateNotAfter = null;
  if (status.frontCertificateNotAfter !== null && status.frontCertificateNotAfter !== undefined) {
    const expires = date(status.frontCertificateNotAfter);
    if (expires === null) fail('STATUS_INVALID');
    if (expires <= now) fail('CERTIFICATE_EXPIRED');
    frontCertificateNotAfter = status.frontCertificateNotAfter;
  }
  return {
    origin: expectedOrigin, hostname, resolvedAddress: status.resolvedAddress,
    interfaceAlias: status.interfaceAlias, frontCertificateNotAfter,
  };
}
async function nativeQr(launchUrl) {
  const { default: qr } = await import('qrcode');
  return qr.toDataURL(launchUrl, { type: 'image/png', errorCorrectionLevel: 'M', margin: 4, width: 560 });
}
function checkLaunch(value, origin) {
  if (typeof value !== 'string' || value.length > LIMITS.launchUrl) fail('LAUNCH_UNAVAILABLE');
  let url;
  try { url = new URL(value); } catch { fail('LAUNCH_UNAVAILABLE'); }
  if (url.origin !== origin || url.protocol !== 'https:' || url.pathname !== '/' || url.username || url.password || url.hash ||
      [...url.searchParams.keys()].length !== 1 || !url.searchParams.has('token') || !url.searchParams.get('token')) fail('LAUNCH_UNAVAILABLE');
  return value;
}

/** Read-only connection view; a live optional supervisor invalidates retired QR generations.
 * No gateway imports, credential store, persistence, or timers.
 */
export function createPhoneAccessSettings({ connection, config, dependencies = {} }) {
  if (!config || typeof config.outputDir !== 'string' || !config.outputDir ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(config.outputDir)) ||
      !isAbsolute(config.outputDir)) fail('SETTINGS_CONFIG_INVALID');
  const outputDir = resolve(config.outputDir);
  const packageDir = resolve(dependencies.packageDir ?? PACKAGE_DIR);
  if (inside(outputDir, packageDir)) fail('SETTINGS_CONFIG_INVALID');
  const fs = dependencies.fs ?? nativeFs;
  const now = dependencies.now ?? Date.now;
  const processStartedAt = dependencies.processStartedAt ?? Date.now() - process.uptime() * 1000;
  const renderQr = dependencies.renderQr ?? nativeQr;
  // DSH 0.3.0 moved launch-token minting out of `ctx.connection`: the token
  // provider now answers the `webserver/entry-url` event. The apply() half
  // supplies that adapter; the legacy direct call remains for older hosts.
  const authenticatedUrl = dependencies.authenticatedUrl ?? (url => connection.authenticatedUrl(url));
  const getGateway = dependencies.getGateway;
  const isApplying = dependencies.isApplying ?? (() => false);
  function liveGateway() {
    try { return getGateway?.(); }
    catch { return undefined; }
  }
  function liveMatches(status, gateway, generation) {
    if (!getGateway) return true; // Standalone read-only facade/test compatibility.
    if (isApplying() || !gateway || liveGateway() !== gateway) return false;
    let live;
    try { live = gateway.status(); }
    catch { return false; }
    return live?.phase === 'ready' && live.generation === generation && live.hostname === status.hostname &&
      live.origin === status.origin && live.resolvedAddress === status.resolvedAddress;
  }
  if (!Number.isFinite(processStartedAt)) fail('SETTINGS_CONFIG_INVALID');
  let closed = false;
  let closing;
  const pending = new Set();
  const requireOpen = () => { if (closed) fail('SETTINGS_CLOSED'); };
  function owned(operation) {
    const task = Promise.resolve().then(operation);
    pending.add(task);
    void task.finally(() => pending.delete(task)).catch(() => {});
    return task;
  }
  async function readPublicFile(name, limit) {
    requireOpen();
    const [root, pkg, directory] = await Promise.all([fs.realpath(outputDir), fs.realpath(packageDir), fs.lstat(outputDir)]);
    requireOpen();
    if (!samePath(root, outputDir) || inside(root, pkg) || !directory.isDirectory() || directory.isSymbolicLink()) fail('FILE_INVALID');
    const path = join(root, name);
    const [canonical, info] = await Promise.all([fs.realpath(path), fs.lstat(path)]);
    requireOpen();
    if (!samePath(canonical, path) || !info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > limit) fail('FILE_INVALID');
    let handle;
    try {
      handle = await fs.open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = await handle.stat();
      requireOpen();
      if (!opened.isFile() || opened.size < 1 || opened.size > limit || opened.dev !== info.dev || opened.ino !== info.ino) fail('FILE_INVALID');
      // A growing file cannot cause an unbounded allocation/read, even after the size check.
      const buffer = Buffer.alloc(limit + 1);
      let used = 0;
      while (used < buffer.length) {
        requireOpen();
        const { bytesRead } = await handle.read(buffer, used, buffer.length - used, null);
        if (bytesRead === 0) break;
        used += bytesRead;
      }
      requireOpen();
      if (used === 0 || used > limit) fail('FILE_INVALID');
      return buffer.subarray(0, used);
    } finally {
      if (handle) await handle.close();
    }
  }
  async function readStatus() {
    let bytes;
    try { bytes = await readPublicFile('gateway-status.json', LIMITS.status); }
    catch (error) {
      if (error?.code === 'SETTINGS_CLOSED') throw error;
      fail(error?.code === 'FILE_INVALID' ? 'STATUS_INVALID' : 'STATUS_UNAVAILABLE');
    }
    try { return JSON.parse(UTF8.decode(bytes)); } catch { fail('STATUS_INVALID'); }
  }
  return Object.freeze({
    snapshot() {
      return owned(async () => {
        let result = empty();
        try {
          requireOpen();
          const gateway = liveGateway();
          let live;
          try { live = gateway?.status(); }
          catch { live = undefined; }
          const status = await readStatus();
          const at = now();
          const updated = statusHeader(status, at);
          result.updatedAt = status.updatedAt;
          result.port = validPort(status.port);
          if (isValidHostname(status.hostname)) {
            result.hostname = status.hostname;
            result.origin = `https://${status.hostname}`;
          }
          requireOpen();
          if (updated < processStartedAt) return Object.freeze({ ...result, errorCode: 'STATUS_STALE' });
          if (getGateway && (status.phase === 'ready' || !gateway || isApplying()) && !liveMatches(status, gateway, live?.generation)) {
            const changing = isApplying() || live?.phase === 'starting';
            return Object.freeze({ ...result, state: changing ? 'starting' : 'inactive',
              errorCode: changing ? 'GATEWAY_STARTING' : 'GATEWAY_INACTIVE', launchUrl: null, qrDataUrl: null });
          }
          if (status.phase !== 'ready') {
            const [state, errorCode] = status.phase === 'error' ? ['error', 'GATEWAY_ERROR'] :
              status.phase === 'starting' ? ['starting', 'GATEWAY_STARTING'] : ['inactive', 'GATEWAY_INACTIVE'];
            return Object.freeze({ ...result, state, errorCode });
          }
          Object.assign(result, readyFields(status, at));
          let launchUrl;
          try { launchUrl = checkLaunch(authenticatedUrl(result.origin + '/'), result.origin); }
          catch { fail('LAUNCH_UNAVAILABLE'); }
          let qrDataUrl;
          try { qrDataUrl = await renderQr(launchUrl); } catch { fail('QR_UNAVAILABLE'); }
          if (typeof qrDataUrl !== 'string' || qrDataUrl.length > LIMITS.qr || !PNG_DATA_URL.test(qrDataUrl)) fail('QR_UNAVAILABLE');
          requireOpen();
          if (!liveMatches(status, gateway, live?.generation)) {
            return Object.freeze({ ...result, state: 'starting', errorCode: 'GATEWAY_STARTING', launchUrl: null, qrDataUrl: null });
          }
          return Object.freeze({ ...result, state: 'ready', errorCode: null, launchUrl, qrDataUrl });
        } catch (error) {
          if (closed) return Object.freeze(empty('unavailable', 'SETTINGS_CLOSED'));
          const codes = new Set(['STATUS_INVALID', 'STATUS_UNAVAILABLE', 'CERTIFICATE_EXPIRED', 'LAUNCH_UNAVAILABLE', 'QR_UNAVAILABLE']);
          const code = codes.has(error?.code) ? error.code : 'INTERNAL_ERROR';
          return Object.freeze({ ...result, state: code === 'STATUS_UNAVAILABLE' ? 'unavailable' : 'error', errorCode: code, launchUrl: null, qrDataUrl: null });
        }
      });
    },
    close() {
      closed = true;
      return closing ??= Promise.allSettled([...pending]).then(() => {});
    },
  });
}

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { ...RESPONSE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
});

/** Exact native Connection routes only; no public WebServer route or independent authentication. */
export function createPhoneAccessSettingsRoutes(connection, facade, nodes, { getCarrierOrigin } = {}) {
  function admitBrowser(request, path, method = 'GET') {
    // Core admits the /api request and checks owner before invoking an exact route.
    // DSH 0.3.x admits a Web browser or Desktop session through its own provider:
    // `admission.peer` is that provider's owner Peer, never `connection.browserPeer`
    // (reserved for trusted in-process calls). Re-admission re-checks the trusted
    // request source and provider credentials; the owner gate matches DSH core's
    // own owner-only operations (for example Remote QR/login invitations).
    let admission;
    try { admission = connection.admit({ headers: request.headers }); }
    catch { return json({ errorCode: 'FORBIDDEN' }, 403); }
    if ('rejection' in admission) return json({ errorCode: admission.rejection === 401 ? 'AUTH_REQUIRED' : 'FORBIDDEN' }, admission.rejection === 401 ? 401 : 403);
    if (admission.peer.principal.kind !== 'owner' || admission.peer.signal.aborted) return json({ errorCode: 'FORBIDDEN' }, 403);
    if (request.method !== method) return json({ errorCode: 'METHOD_NOT_ALLOWED' }, 405);
    let url;
    try { url = new URL(request.url); } catch { return json({ errorCode: 'REQUEST_INVALID' }, 400); }
    if (url.pathname !== path || url.search || url.hash) return json({ errorCode: 'REQUEST_INVALID' }, 400);
    if (request.signal.aborted) return json({ errorCode: 'REQUEST_ABORTED' }, 409);
    if (method === 'POST') {
      // Native owner admission is not CSRF protection. Mutation requires exact
      // same-origin Origin and a non-simple JSON content type, with no CORS.
      let expectedOrigin = url.origin;
      if (getCarrierOrigin) {
        try {
          // DSH's HTTP bridge deliberately uses http://dsh.internal in
          // Request.url. The admitted Host header retains the real carrier;
          // the HTTPS phone gateway canonicalizes both Host and Origin to it.
          const protocol = new URL(getCarrierOrigin()).protocol;
          const host = request.headers.get('host');
          if (!['http:', 'https:'].includes(protocol) || !host || /[\s/@\\?#]/.test(host)) throw new Error('Invalid carrier');
          expectedOrigin = `${protocol}//${host}`;
          if (new URL(expectedOrigin).origin !== expectedOrigin) throw new Error('Invalid carrier');
        } catch { return json({ errorCode: 'FORBIDDEN' }, 403); }
      }
      if (request.headers.get('origin') !== expectedOrigin ||
          (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin')) {
        return json({ errorCode: 'FORBIDDEN' }, 403);
      }
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) {
        return json({ errorCode: 'REQUEST_INVALID' }, 415);
      }
    }
    return null;
  }
  return [
    {
      path: STATE_PATH, methods: ['GET'], requestBody: 'buffered',
      async fetch(request) {
        const rejection = admitBrowser(request, STATE_PATH);
        if (rejection) return rejection;
        try {
          const snapshot = await facade.snapshot();
          const lateRejection = admitBrowser(request, STATE_PATH);
          return lateRejection ?? json(snapshot);
        } catch { return json({ errorCode: 'INTERNAL_ERROR' }, 503); }
      },
    },
    ...(nodes ? [
      {
        path: NODE_PATH, methods: ['POST'], requestBody: 'streaming',
        async fetch(request) {
          const rejection = admitBrowser(request, NODE_PATH, 'POST');
          if (rejection) return rejection;
          // Enforce a small streaming read even if Content-Length was omitted
          // or lied about. Do not materialize a general request body as text.
          const length = request.headers.get('content-length');
          if (length && (!/^\d+$/.test(length) || Number(length) > 1024)) return json({ errorCode: 'REQUEST_INVALID' }, 413);
          let reader;
          try {
            reader = request.body?.getReader();
            let size = 0;
            const chunks = [];
            if (reader) while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > 1024) { await reader.cancel(); return json({ errorCode: 'REQUEST_INVALID' }, 413); }
              chunks.push(value);
            }
            let input;
            try { input = JSON.parse(UTF8.decode(Buffer.concat(chunks))); }
            catch { return json({ errorCode: 'REQUEST_INVALID' }, 400); }
            if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 ||
                typeof input.hostname !== 'string') {
              return json({ errorCode: 'HOSTNAME_INVALID' }, 400);
            }
            const beforeCommit = admitBrowser(request, NODE_PATH, 'POST');
            if (beforeCommit) return beforeCommit;
            const result = await nodes.setHostname(input.hostname, { signal: request.signal });
            return admitBrowser(request, NODE_PATH, 'POST') ?? json(result, result.errorCode === 'NODE_SELECTION_BUSY' ? 409 : 200);
          } catch { return json({ errorCode: 'NODE_SELECTION_SAVE_FAILED' }, 503); }
          finally { reader?.releaseLock(); }
        },
      },
    ] : []),
  ];
}
