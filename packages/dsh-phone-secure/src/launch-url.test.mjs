import test from 'node:test';
import assert from 'node:assert/strict';
import { collectLaunchUrl, pickLaunchUrl } from './launch-url.mjs';

const PUBLIC = 'https://node.example/';
const LOCAL = 'http://127.0.0.1:61482/';

function providerContext(entriesFor) {
  return {
    webServer: { name: 'webServer' },
    emit(subject, name, base, entries) {
      if (name !== 'webserver/entry-url' || subject !== this.webServer) throw new Error('unexpected emit');
      entries.push(...entriesFor(base));
    },
  };
}

test('the provider entry for the requested authority is collected', () => {
  const ctx = providerContext(base => [{ label: 'dsh web', url: base + '?token=unit-token', open: true }]);
  assert.equal(collectLaunchUrl(ctx, PUBLIC), 'https://node.example/?token=unit-token');
  assert.equal(collectLaunchUrl(ctx, LOCAL), 'http://127.0.0.1:61482/?token=unit-token');
});

test('only an exact-origin, single-token entry is accepted', () => {
  assert.equal(pickLaunchUrl([{ url: 'https://node.example/?token=good' }], PUBLIC), 'https://node.example/?token=good');
  for (const entries of [
    [],
    [{ url: 'https://node.example/' }],
    [{ url: 'https://node.example/?token=a&token=b' }],
    [{ url: 'https://node.example/?token=' }],
    [{ url: 'https://other.example/?token=good' }],
    [{ url: 'https://node.example:8443/?token=good' }],
    [{ url: 'https://node.example/?token=good#fragment' }],
    [{ url: 'https://user:pass@node.example/?token=good' }],
    [{ url: 'https://node.example/other/?token=good' }],
    [{ url: 42 }],
    ['https://node.example/?token=good'],
  ]) {
    assert.equal(pickLaunchUrl(entries, PUBLIC), undefined);
  }
  assert.equal(pickLaunchUrl([{ url: 'https://node.example/?token=good' }], 'https://node.example/?clean=1'), undefined);
});

test('an empty or malformed base and an empty provider list fail closed', () => {
  assert.equal(pickLaunchUrl([{ url: PUBLIC + '?token=good' }], 'not a url'), undefined);
  assert.throws(() => collectLaunchUrl(providerContext(() => []), PUBLIC),
    error => error?.code === 'LAUNCH_URL_UNAVAILABLE');
});
