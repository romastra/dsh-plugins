import test from 'node:test';
import assert from 'node:assert/strict';
import { isDnsHostname, normalizeHostname, isLoopbackPeer, localInterfaceFor } from './host-policy.mjs';

test('only lower-case LDH node names with a dot are accepted', () => {
  for (const value of ['node.example', 'second.example', 'a.b-c.example']) assert.equal(isDnsHostname(value), true);
  for (const value of ['', 'win', '192.0.2.10', 'node.example:443', 'https://node.example', 'win..example',
    'node_example', 'node.example.', '-node.example', 'win-.example', 'node.example/x', 'win example', 'WINDOWS']) {
    assert.equal(isDnsHostname(value), false, value);
  }
  assert.equal(normalizeHostname('  NODE.EXAMPLE  '), 'node.example');
  assert.throws(() => normalizeHostname('192.0.2.10'), { code: 'HOSTNAME_INVALID' });
});

test('only the local front-loopback peer is accepted for the gateway', () => {
  assert.equal(isLoopbackPeer('127.0.0.1'), true);
  assert.equal(isLoopbackPeer('::ffff:127.0.0.1'), true);
  for (const value of ['192.0.2.10', '::1', '', null, undefined, '127.0.0.2']) assert.equal(isLoopbackPeer(value), false);
});

test('a resolved address must belong to a local interface', () => {
  const interfaces = { test0: [{ family: 'IPv4', address: '192.0.2.10' }], 'Wi-Fi': [{ family: 'IPv6', address: '::1' }] };
  assert.deepEqual(localInterfaceFor('192.0.2.10', interfaces), { interfaceAlias: 'test0', address: '192.0.2.10' });
  assert.equal(localInterfaceFor('192.0.2.11', interfaces), null);
  assert.equal(localInterfaceFor('not-an-ip', interfaces), null);
});
