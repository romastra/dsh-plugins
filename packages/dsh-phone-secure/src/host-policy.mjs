// Node-name policy. A public entry is a DNS name only: the TLS
// certificate for it is issued by the node's ACME client (Caddy), not here.
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function isDnsHostname(value) {
  return typeof value === 'string' && HOSTNAME.test(value);
}

export function hostnameError(code = 'HOSTNAME_INVALID') {
  return Object.assign(new Error('A lower-case DNS node name such as node.example is required'), { code });
}

export function normalizeHostname(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!isDnsHostname(host)) throw hostnameError();
  return host;
}

/** The proxy listener is reachable only by the local TLS front. */
export function isLoopbackPeer(address) {
  return typeof address === 'string' && address.replace(/^::ffff:/i, '') === '127.0.0.1';
}

/** True when this exact IPv4 address is assigned to a local interface. */
export function localInterfaceFor(address, interfaces) {
  if (typeof address !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return null;
  for (const [name, rows] of Object.entries(interfaces ?? {})) {
    for (const row of rows ?? []) {
      if (row && row.family === 'IPv4' && row.address === address) return { interfaceAlias: name, address };
    }
  }
  return null;
}
