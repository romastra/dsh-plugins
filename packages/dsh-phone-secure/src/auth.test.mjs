import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createDshAuthorizer, isTrustedPublicRequest } from './auth.mjs';

const PUBLIC = 'https://node.example';
const INNER = 'http://127.0.0.1:50195';
function cookieFor(authority) {
  const name = 'dsh-auth-' + createHash('sha256').update(authority).digest('base64url');
  const value = createHmac('sha256', 'unit-fixture-not-a-real-secret').update(authority).digest('base64url');
  return `${name}=${value}`;
}
function request(path = '/', headers = {}, method = 'GET') {
  const all = { host: new URL(PUBLIC).host, ...headers };
  return { method, url: path, headers: all, rawHeaders: Object.entries(all).flat() };
}
function peer() {
  return { id: 'peer-unit', principal: { kind: 'owner' }, signal: { aborted: false } };
}
/** DSH 0.3.0 connection surface: public providers + Host-fenced admission. */
function fakeConnection() {
  const state = { disposed: false, outer: 0, revokeInner: false };
  const browserPeer = { id: 'browser-peer-unit', principal: { kind: 'owner' }, signal: { aborted: false } };
  const connection = {
    browserPeer,
    get disposed() { return state.disposed; },
    set disposed(value) { state.disposed = value; browserPeer.signal.aborted = value; },
    get calls() { return state.outer; },
    get state() { return state; },
    authentication: {
      authenticate(request) {
        state.outer++;
        if (state.disposed) return { rejection: 401 };
        if (request.headers.cookie !== cookieFor(request.headers.host)) return { rejection: 401 };
        return { peer: peer() };
      },
    },
    admit(request) {
      if (state.disposed) return { rejection: 401 };
      if (request.headers.host !== new URL(INNER).host) return { rejection: 403 };
      if (state.revokeInner || request.headers.cookie !== cookieFor(request.headers.host)) return { rejection: 401 };
      return { peer: peer() };
    },
  };
  return connection;
}
/** Stand-in for the native token provider reached over loopback HTTP. */
function fakeExchange(origin, { method = 'GET', url = '/', headers = {} } = {}) {
  if (new URL(origin).origin !== INNER && new URL(origin).origin !== PUBLIC) throw new Error('unexpected exchange target');
  const target = new URL(url, origin);
  const tokens = target.searchParams.getAll('token');
  if (method !== 'GET' || target.pathname !== '/') return { status: 404, headers: {} };
  if (tokens.length === 1) {
    if (tokens[0] === 'unit-token') {
      return { status: 303, headers: { location: './', 'set-cookie': [`${cookieFor(headers.host)}; HttpOnly; SameSite=Strict`] } };
    }
    // A valid existing cookie cleans a bad launch URL without a new cookie.
    if (headers.cookie === cookieFor(headers.host)) return { status: 303, headers: { location: './' } };
    return { status: 401, headers: {} };
  }
  return { status: 404, headers: {} };
}
function fixture(overrides = {}) {
  const connection = overrides.connection ?? fakeConnection();
  const state = { mints: 0 };
  const authenticatedUrl = overrides.authenticatedUrl ?? (base => {
    const url = new URL(base);
    url.searchParams.set('token', 'unit-token');
    return url.href;
  });
  const exchange = overrides.exchange ?? ((origin, options = {}) => {
    // Only the private-carrier mint targets the loopback authority; the
    // launch-token bootstrap keeps the public Host header.
    if (options.headers?.host === new URL(INNER).host) state.mints++;
    return fakeExchange(origin, options);
  });
  const adapter = createDshAuthorizer({
    connection, publicOrigin: PUBLIC, getUpstream: () => INNER,
    authenticatedUrl, exchange,
  });
  return { connection, adapter, state };
}

test('outer trust is exact for a DNS node name and separate from native credential checking', () => {
  assert.equal(isTrustedPublicRequest(request(), PUBLIC), true);
  assert.equal(isTrustedPublicRequest(request('/', { origin: PUBLIC }), PUBLIC), true);
  assert.equal(isTrustedPublicRequest(request('/', { host: 'node.example:443' }), PUBLIC), true);
  for (const req of [request('/', { host: '127.0.0.1:50195' }), request('/', { host: 'node.example.example' }),
    request('/', { origin: 'https://evil.invalid' }), request('/', { 'sec-fetch-site': 'cross-site' }),
    request('//evil.invalid/'), request('/?token=a&token=b'),
    { ...request(), rawHeaders: ['Host', 'node.example', 'Host', 'node.example'] }]) {
    assert.equal(isTrustedPublicRequest(req, PUBLIC), false);
  }
  assert.equal(isTrustedPublicRequest(request('/', { host: 'node.example:8443' }), PUBLIC), false);
});

test('missing, random and old HTTP-port credentials deny on every resource', async () => {
  const { adapter } = fixture();
  for (const path of ['/', '/favicon.ico', '/plugins/a/client.js', '/api/remote.mux']) {
    assert.equal((await adapter.authorize(request(path))).kind, 'deny');
    assert.equal((await adapter.authorize(request(path, { cookie: cookieFor('node.example:3080') }))).kind, 'deny');
  }
  assert.equal((await adapter.authorize(request('/?token=wrong'))).kind, 'deny');
});

test('only a successful native root login bootstraps, without leaking the internal cookie', async () => {
  const { adapter } = fixture();
  const decision = await adapter.authorize(request('/?token=unit-token'));
  assert.equal(decision.kind, 'bootstrap');
  assert.equal(decision.status, 303);
  assert.ok(decision.headers['set-cookie'][0].startsWith(cookieFor(new URL(PUBLIC).host)));
  assert.ok(!JSON.stringify(decision).includes(cookieFor(new URL(INNER).host)));
  assert.equal((await adapter.authorize(request('/api?token=unit-token'))).kind, 'deny');
  assert.equal((await adapter.authorize(request('/?token=unit-token', {}, 'POST'))).kind, 'deny');
});

test('native cookie permits every request; the private carrier is canonical for upstream', async () => {
  const { adapter } = fixture();
  const req = request('/api/test', { cookie: cookieFor(new URL(PUBLIC).host), origin: PUBLIC,
    'x-forwarded-for': '192.0.2.4', 'x-forwarded-host': 'evil.invalid', 'x-real-ip': '192.0.2.12',
    forwarded: 'host=evil.invalid', referer: PUBLIC + '/?token=hidden' }, 'POST');
  assert.equal((await adapter.authorize(req)).kind, 'allow');
  const headers = await adapter.prepareUpstreamHeaders(req);
  assert.equal(headers.host, new URL(INNER).host);
  assert.equal(headers.origin, INNER);
  assert.equal(headers.cookie, cookieFor(new URL(INNER).host));
  assert.equal(headers['x-forwarded-for'], undefined);
  assert.equal(headers['x-real-ip'], undefined);
  assert.equal(headers.forwarded, undefined);
  assert.equal(headers.referer, undefined);
  assert.equal((await adapter.authorize(request('/api/test'))).kind, 'deny');
});

test('the forwarding adapter independently refuses missing, random and bootstrap-only credentials', async () => {
  const { adapter } = fixture();
  await assert.rejects(adapter.prepareUpstreamHeaders(request('/api/test')));
  await assert.rejects(adapter.prepareUpstreamHeaders(request('/api/test', { cookie: 'random=value' })));
  await assert.rejects(adapter.prepareUpstreamHeaders(request('/?token=unit-token')));
  assert.ok((await adapter.prepareUpstreamHeaders(
    request('/api/test', { cookie: cookieFor(new URL(PUBLIC).host) }))).cookie);
});

test('a valid existing native cookie can clean a bad launch URL without issuing a new cookie', async () => {
  const { adapter } = fixture();
  const decision = await adapter.authorize(request('/?token=bad', { cookie: cookieFor(new URL(PUBLIC).host) }));
  assert.equal(decision.kind, 'bootstrap');
  assert.equal(decision.headers['set-cookie'], undefined);
});

test('correct tokens cannot bypass Host/Origin and disposed/lifetime boundaries', async () => {
  const { connection, adapter } = fixture();
  assert.equal((await adapter.authorize(request('/?token=unit-token', { origin: 'https://evil.invalid' }))).kind, 'deny');
  connection.disposed = true;
  assert.equal((await adapter.authorize(request('/?token=unit-token'))).kind, 'deny');
  adapter.destroy();
  assert.equal((await adapter.authorize(request('/?token=unit-token'))).kind, 'deny');
  await assert.rejects(adapter.prepareUpstreamHeaders(request()));
});

test('an expired private carrier is re-minted once through native admission', async () => {
  const { connection, adapter, state } = fixture();
  const req = request('/', { cookie: cookieFor(new URL(PUBLIC).host) });
  assert.equal((await adapter.authorize(req)).kind, 'allow');
  assert.equal(state.mints, 1);
  connection.state.revokeInner = true;
  assert.equal((await adapter.authorize(req)).kind, 'deny');
  assert.ok(state.mints > 1, 'the loopback carrier must be re-minted after refusal');
  connection.state.revokeInner = false;
  assert.equal((await adapter.authorize(req)).kind, 'allow');
});

test('a missing native launch credential denies instead of throwing', async () => {
  const { adapter } = fixture({ authenticatedUrl: () => { throw Object.assign(new Error('no launch URL'), { code: 'LAUNCH_URL_UNAVAILABLE' }); } });
  const req = request('/', { cookie: cookieFor(new URL(PUBLIC).host) });
  assert.equal((await adapter.authorize(req)).kind, 'deny');
  await assert.rejects(adapter.prepareUpstreamHeaders(req));
});

test('an unavailable 0.3.0 connection contract is rejected at construction', () => {
  assert.throws(() => createDshAuthorizer({ connection: {}, publicOrigin: PUBLIC, getUpstream: () => INNER,
    authenticatedUrl: base => base }), error => error?.code === 'AUTH_API_UNAVAILABLE');
  assert.throws(() => createDshAuthorizer({ connection: fakeConnection(), publicOrigin: 'http://node.example',
    getUpstream: () => INNER, authenticatedUrl: base => base }));
  assert.throws(() => createDshAuthorizer({ connection: fakeConnection(), publicOrigin: 'https://192.0.2.10',
    getUpstream: () => INNER, authenticatedUrl: base => base }));
});

test('no non-loopback upstream and no insecure or IP public origin', async () => {
  const adapter = createDshAuthorizer({ connection: fakeConnection(), publicOrigin: PUBLIC,
    getUpstream: () => 'http://192.0.2.1:80', authenticatedUrl: base => base + '?token=unit-token',
    exchange: fakeExchange });
  assert.equal((await adapter.authorize(request('/', { cookie: cookieFor(new URL(PUBLIC).host) }))).kind, 'deny');
});
