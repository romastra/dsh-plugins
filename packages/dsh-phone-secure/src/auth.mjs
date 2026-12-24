import http from 'node:http';
import { isIPv4 } from 'node:net';
import { isDnsHostname } from './host-policy.mjs';

const DENY = Object.freeze({ kind: 'deny' });
const ALLOW = Object.freeze({ kind: 'allow' });
const TOKEN_QUERY = 'token';
const EXCHANGE_TIMEOUT_MS = 5000;
const MAX_EXCHANGE_HEADER_BYTES = 16384;

const codeError = code => Object.assign(new Error(code), { code });

function asCookies(value) {
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list) || !list.length || list.some(item => typeof item !== 'string' || !item || /[\r\n]/.test(item))) {
    throw new Error('Invalid native authentication result');
  }
  return list;
}

/** Collapse Set-Cookie values into one forwardable Cookie header (name=value only). */
function cookieHeader(value) {
  const pairs = [];
  for (const item of asCookies(value)) {
    const pair = item.split(';', 1)[0].trim();
    if (pair && pair.includes('=')) pairs.push(pair);
  }
  return pairs.length ? pairs.join('; ') : undefined;
}

function loopbackOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !isIPv4(url.hostname) || !url.hostname.startsWith('127.') ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('A fixed plain-HTTP IPv4 loopback origin is required');
  }
  return url;
}

function headerCount(req, name) {
  if (!Array.isArray(req.rawHeaders)) return 0;
  let count = 0;
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (String(req.rawHeaders[i]).toLowerCase() === name) count++;
  }
  return count;
}

/** Explicit outer trust boundary for the ACME-fronted public origin. */
export function isTrustedPublicRequest(req, publicOrigin) {
  try {
    const expected = new URL(publicOrigin);
    if (expected.protocol !== 'https:' || !isDnsHostname(expected.hostname)) return false;
    const host = req.headers?.host;
    if (headerCount(req, 'host') !== 1 || typeof host !== 'string' ||
        (host.toLowerCase() !== expected.host.toLowerCase() && host.toLowerCase() !== `${expected.host.toLowerCase()}:443`)) return false;
    if (headerCount(req, 'origin') > 1 || headerCount(req, 'cookie') > 1) return false;
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (typeof origin !== 'string' || origin !== expected.origin || new URL(origin).origin !== origin) return false;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return false;
    if (typeof req.url !== 'string' || req.url.length > 8192 || !req.url.startsWith('/') ||
        req.url.startsWith('//') || /[\r\n#]/.test(req.url)) return false;
    const url = new URL(req.url, expected);
    if (url.origin !== expected.origin || url.searchParams.getAll(TOKEN_QUERY).length > 1) return false;
    return true;
  } catch { return false; }
}

/**
 * One HTTP exchange with the loopback WebServer. The DSH 0.3.0 carrier
 * contract has no in-process `authorizeIndex`, so the native launch-token
 * exchange and the private loopback carrier are established by real requests
 * to the listener that owns the registered authentication provider.
 * The target is fixed to plain-HTTP IPv4 loopback; no redirect is followed.
 */
export function loopbackExchange(origin, { method = 'GET', url = '/', headers = {} } = {}) {
  const target = loopbackOrigin(origin);
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    let request;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    try {
      request = http.request({
        host: target.hostname, port: Number(target.port || 80), family: 4, method, path: url,
        headers, agent: false, setHost: false, maxHeaderSize: MAX_EXCHANGE_HEADER_BYTES,
        insecureHTTPParser: false, highWaterMark: 16384,
      }, response => {
        response.on('error', () => finish(new Error('Native authentication response failed')));
        response.on('aborted', () => finish(new Error('Native authentication response aborted')));
        response.resume();
        response.once('end', () => finish(undefined, Object.freeze({
          status: response.statusCode, headers: response.headers,
        })));
      });
    } catch (error) {
      finish(error);
      return;
    }
    timer = setTimeout(() => {
      finish(new Error('Native authentication request timed out'));
      request.destroy();
    }, EXCHANGE_TIMEOUT_MS);
    timer.unref?.();
    request.on('error', () => finish(new Error('Native authentication request failed')));
    request.end();
  });
}

/**
 * Native DSH authorization for the ACME-fronted public carrier.
 *
 * The public request is verified by the registered authentication providers
 * through DSH's own `connection.authentication` (no copied signing key and no
 * independent cookie verifier). The private loopback carrier is then admitted
 * through `connection.admit`: the native provider mints a real session cookie
 * for the loopback authority in-process over loopback HTTP, and that cookie is
 * never returned to clients. DSH 0.3.0 removed `authenticatedUrl`,
 * `authorizeIndex` and `requestRejection`; the launch credential arrives from
 * the `webserver/entry-url` event and admission comes from `admit`/`authenticate`.
 */
export function createDshAuthorizer({
  connection, publicOrigin, getUpstream, authenticatedUrl, isActive = () => true, exchange = loopbackExchange,
}) {
  const publicUrl = new URL(publicOrigin);
  if (publicUrl.protocol !== 'https:' || !isDnsHostname(publicUrl.hostname)) {
    throw new Error('An explicit HTTPS DNS-node origin is required');
  }
  let authentication;
  try { authentication = connection?.authentication; } catch { authentication = undefined; }
  if (typeof connection?.admit !== 'function' || typeof authentication?.authenticate !== 'function') {
    throw codeError('AUTH_API_UNAVAILABLE');
  }
  if (typeof authenticatedUrl !== 'function') throw codeError('LAUNCH_URL_UNAVAILABLE');
  let dead = false;
  let innerCookie = '';
  let innerOrigin = '';
  let minting;

  function connectionAlive() {
    // Connection disposers abort its owner Peer; no admission may outlive them.
    try {
      const peer = connection.browserPeer;
      return !peer || peer.signal?.aborted !== true;
    } catch { return true; }
  }
  function active() { return !dead && isActive() && connectionAlive(); }
  function probeHeaders(origin, cookie) {
    return { host: origin.host, origin: origin.origin, cookie, 'sec-fetch-site': 'same-origin' };
  }
  function innerTarget() {
    return loopbackOrigin(getUpstream());
  }
  function launchToken() {
    let value;
    try { value = authenticatedUrl(getUpstream()); } catch { return undefined; }
    try {
      const url = new URL(value);
      const tokens = url.searchParams.getAll(TOKEN_QUERY);
      return tokens.length === 1 && tokens[0] ? tokens[0] : undefined;
    } catch { return undefined; }
  }
  function innerReady(origin, cookie) {
    let admission;
    try { admission = connection.admit({ headers: probeHeaders(origin, cookie) }); } catch { return false; }
    return Boolean(admission) && 'peer' in admission && admission.peer?.signal?.aborted !== true;
  }
  async function mintInner(origin) {
    if (!active()) throw new Error('Native authentication is unavailable');
    const token = launchToken();
    if (!token) throw codeError('LAUNCH_URL_UNAVAILABLE');
    const minted = await exchange(origin.origin, {
      method: 'GET', url: `/?${TOKEN_QUERY}=${encodeURIComponent(token)}`,
      headers: { host: origin.host, accept: '*/*' },
    });
    if (minted?.status !== 303) throw new Error('Native authentication exchange was refused');
    const cookie = cookieHeader(minted.headers?.['set-cookie']);
    if (!cookie || !innerReady(origin, cookie)) throw new Error('Native authentication issued no usable carrier');
    return cookie;
  }
  /** Deduplicate concurrent minting; a failed mint is retried by the next caller. */
  function refreshInner(origin) {
    if (!minting) {
      minting = mintInner(origin).then(cookie => {
        innerCookie = cookie;
        innerOrigin = origin.origin;
      }).finally(() => { minting = undefined; });
    }
    return minting;
  }
  async function nativeReady() {
    const origin = innerTarget();
    if (innerOrigin !== origin.origin || !innerCookie) await refreshInner(origin);
    if (!active()) return false;
    if (innerReady(origin, innerCookie)) return true;
    // Refresh an expired private cookie once; a disposed Connection still fails
    // the subsequent native admission check and is never bypassed.
    innerCookie = '';
    innerOrigin = '';
    await refreshInner(origin);
    return active() && innerReady(origin, innerCookie);
  }
  /** Native provider verification of the public carrier; no source policy here. */
  function nativePublicPeer(req) {
    let admission;
    try {
      admission = authentication.authenticate({ headers: req.headers, method: req.method, url: req.url });
    } catch { return undefined; }
    if (!admission || !('peer' in admission)) return undefined;
    const peer = admission.peer;
    return peer && peer.principal?.kind === 'owner' && peer.signal?.aborted !== true ? peer : undefined;
  }
  /** Run the native launch-token exchange upstream; only its exact login redirect is accepted. */
  async function bootstrap(req) {
    let origin;
    try { origin = innerTarget(); } catch { return undefined; }
    const host = req.headers.host;
    if (typeof host !== 'string' || !host) return undefined;
    const headers = { host };
    if (typeof req.headers.cookie === 'string') headers.cookie = req.headers.cookie;
    let response;
    try {
      response = await exchange(origin.origin, { method: 'GET', url: req.url, headers });
    } catch { return undefined; }
    if (!response || response.status !== 303) return undefined;
    if (response.headers?.location !== './') return undefined;
    const safe = { location: './', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
    try {
      if (response.headers['set-cookie'] !== undefined) safe['set-cookie'] = asCookies(response.headers['set-cookie']);
    } catch { return undefined; }
    return { kind: 'bootstrap', status: 303, headers: safe };
  }

  async function authorize(req) {
    try {
      if (!active() || !isTrustedPublicRequest(req, publicUrl.origin)) return DENY;
      const url = new URL(req.url, publicUrl);
      // Only the exact native login navigation may reach the pre-admission
      // token exchange. Do not infer authentication from a proxied 303 elsewhere.
      if (req.method === 'GET' && url.pathname === '/' &&
          url.searchParams.getAll(TOKEN_QUERY).length === 1 && url.searchParams.get(TOKEN_QUERY)) {
        return await bootstrap(req) ?? DENY;
      }
      if (!nativePublicPeer(req)) return DENY;
      if (!await nativeReady()) return DENY;
      if (!active()) return DENY;
      return ALLOW;
    } catch { return DENY; }
  }
  return {
    authorize,
    async prepareUpstreamHeaders(req) {
      // Defense in depth: even a future caller omitting the first gate cannot
      // obtain the private carrier for an unauthenticated request.
      if ((await authorize(req)).kind !== 'allow') {
        throw new Error('The authenticated carrier is unavailable');
      }
      const target = innerTarget();
      const headers = {};
      for (const [key, value] of Object.entries(req.headers)) {
        const name = key.toLowerCase();
        if (name === 'cookie' || name === 'host' || name === 'origin' || name === 'referer' ||
            name === 'forwarded' || name.startsWith('x-forwarded-') || name === 'x-real-ip' ||
            name === 'proxy-authorization' || name === 'proxy-connection') continue;
        headers[name] = value;
      }
      headers.host = target.host;
      headers.cookie = innerCookie;
      if (req.headers.origin !== undefined) headers.origin = target.origin;
      return headers;
    },
    destroy() {
      dead = true;
      innerCookie = '';
      innerOrigin = '';
    },
  };
}
