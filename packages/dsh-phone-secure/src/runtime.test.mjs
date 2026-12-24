import test from 'node:test';
import assert from 'node:assert/strict';
import { startPhoneRuntime } from './runtime.mjs';

const future = new Date(Date.now() + 86400000 * 30).toISOString();
const later = new Date(Date.now() + 86400000 * 60).toISOString();
const config = { hostname: 'node.example', outputDir: 'C:/fixture/public', port: 63819,
  quarantineLimit: 10, quarantinePerIp: 3, quarantineMs: 120000, headerDeadlineMs: 10000, pollIntervalMs: 5000 };
const interfaces = { test0: [{ family: 'IPv4', address: '192.0.2.10' }], 'Wi-Fi': [{ family: 'IPv4', address: '198.51.100.150' }] };

async function fixture(t, options = {}) {
  let rows = options.rows ?? ['192.0.2.10'];
  let front = options.front ?? { ok: true, notAfterISO: future, issuer: 'Test Intermediate' };
  const events = [];
  const statuses = [];
  const connection = options.connection ?? {
    admit: () => ({ rejection: 401 }),
    authentication: { authenticate: () => ({ rejection: 401 }) },
  };
  const runtime = await startPhoneRuntime({
    connection,
    webServer: { getOrigin: () => 'http://127.0.0.1:61482' },
    config: { ...config, ...options.config },
    dependencies: {
      disableTimer: true,
      authenticatedUrl: base => base + '?token=fixture',
      resolveHostname: async () => rows,
      networkInterfaces: () => options.interfaces ?? interfaces,
      probeFront: async value => { events.push('probe:' + value.hostname); return front; },
      startGateway: async value => {
        events.push('open:' + value.host + ':' + value.port);
        return { origin: `http://${value.host}:${value.port}`,
          close: async () => { events.push('close:' + value.host); }, snapshot: () => ({}) };
      },
      writeConnectionArtifacts: async value => { events.push('artifacts:' + value.publicOrigin); },
      writeStandbyArtifacts: async () => { events.push('standby'); },
      writeGatewayStatus: async (_dir, value) => { statuses.push(value); },
      ...options.dependencies,
    },
  });
  t.after(() => runtime.close());
  return { runtime, events, statuses, setRows: value => { rows = value; }, setFront: value => { front = value; } };
}

test('initial ready publishes https://node.example and opens only the loopback gateway', async t => {
  const { runtime, events, statuses } = await fixture(t);
  const status = runtime.status();
  assert.equal(status.phase, 'ready');
  assert.equal(status.origin, 'https://node.example');
  assert.equal(status.resolvedAddress, '192.0.2.10');
  assert.equal(status.interfaceAlias, 'test0');
  assert.equal(status.frontCertificateNotAfter, future);
  assert.deepEqual(events.slice(0, 3), ['probe:node.example', 'standby', 'open:127.0.0.1:63819']);
  assert.ok(events.includes('artifacts:https://node.example'));
  assert.equal(statuses.at(-1).version, 3);
  assert.equal(statuses.at(-1).hostname, 'node.example');
  assert.equal(statuses.at(-1).origin, 'https://node.example');
  assert.equal(statuses.at(-1).listenAddress, '127.0.0.1');
});

test('the node name must resolve and point at a local interface', async t => {
  const unresolved = await fixture(t, { rows: [] });
  assert.equal(unresolved.runtime.status().phase, 'standby');
  assert.equal(unresolved.runtime.status().errorCode, 'HOSTNAME_UNRESOLVED');
  assert.equal(unresolved.events.includes('open:127.0.0.1:63819'), false);
  const foreign = await fixture(t, { rows: ['203.0.113.9'] });
  assert.equal(foreign.runtime.status().phase, 'standby');
  assert.equal(foreign.runtime.status().errorCode, 'HOSTNAME_NOT_LOCAL');
});

test('front failures keep the gateway closed with a typed code', async t => {
  const unreachable = await fixture(t, { front: { ok: false, errorCode: 'FRONT_UNREACHABLE' } });
  assert.equal(unreachable.runtime.status().phase, 'standby');
  assert.equal(unreachable.runtime.status().errorCode, 'FRONT_UNREACHABLE');
  assert.equal(unreachable.events.includes('open:127.0.0.1:63819'), false);
  const mismatch = await fixture(t, { front: { ok: false, errorCode: 'FRONT_CERTIFICATE_MISMATCH' } });
  assert.equal(mismatch.runtime.status().phase, 'error');
  assert.equal(mismatch.runtime.status().errorCode, 'FRONT_CERTIFICATE_MISMATCH');
});

test('an unchanged address and certificate do not reopen the listener', async t => {
  const { runtime, events } = await fixture(t);
  await runtime.reconcile(true);
  assert.equal(events.filter(value => value.startsWith('open:')).length, 1);
  assert.equal(events.filter(value => value.startsWith('close:')).length, 0);
});

test('a renewed front certificate rebuilds the listener once', async t => {
  const { runtime, events, setFront } = await fixture(t);
  setFront({ ok: true, notAfterISO: later, issuer: 'Test Intermediate' });
  await runtime.reconcile(true);
  assert.deepEqual(events.filter(value => value.startsWith('close:') || value.startsWith('open:')),
    ['open:127.0.0.1:63819', 'close:127.0.0.1', 'open:127.0.0.1:63819']);
  assert.equal(runtime.status().frontCertificateNotAfter, later);
});

test('a listener bind failure is an error with no ready artifacts', async t => {
  const { runtime, events } = await fixture(t, { dependencies: {
    startGateway: async () => { throw Object.assign(new Error('private'), { code: 'EADDRINUSE' }); },
  } });
  assert.equal(runtime.status().phase, 'error');
  assert.equal(runtime.status().errorCode, 'EADDRINUSE');
  assert.equal(events.some(value => value.startsWith('artifacts:')), false);
});

test('forced reconciliation is serialized and never dropped', async t => {
  let release;
  let calls = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const { runtime } = await fixture(t, { dependencies: {
    resolveHostname: async () => { if (++calls === 2) await gate; return ['192.0.2.10']; },
  } });
  const one = runtime.reconcile(true);
  const two = runtime.reconcile(true);
  assert.equal(one, two);
  release();
  await two;
  assert.equal(runtime.status().phase, 'ready');
  assert.equal(calls, 3);
});

test('a missing native launch URL keeps the gateway closed with a typed code', async t => {
  const { runtime, events } = await fixture(t, { dependencies: {
    authenticatedUrl: () => { throw Object.assign(new Error('no launch URL'), { code: 'LAUNCH_URL_UNAVAILABLE' }); },
  } });
  assert.equal(runtime.status().phase, 'standby');
  assert.equal(runtime.status().errorCode, 'LAUNCH_URL_UNAVAILABLE');
  assert.equal(events.includes('open:127.0.0.1:63819'), false);
});

test('a connection without the 0.3.0 admission contract fails as AUTH_API_UNAVAILABLE', async t => {
  const { runtime, events, statuses } = await fixture(t, { connection: {} });
  assert.equal(runtime.status().phase, 'error');
  assert.equal(runtime.status().errorCode, 'AUTH_API_UNAVAILABLE');
  assert.equal(events.includes('open:127.0.0.1:63819'), false);
  assert.equal(statuses.at(-1).errorCode, 'AUTH_API_UNAVAILABLE');
});

test('close is idempotent and leaves the disabled state', async t => {
  const { runtime, events, statuses } = await fixture(t);
  await runtime.close();
  await runtime.close();
  assert.equal(runtime.status().phase, 'disabled');
  assert.equal(events.filter(value => value.startsWith('close:')).length, 1);
  assert.equal(statuses.at(-1).phase, 'disabled');
});
