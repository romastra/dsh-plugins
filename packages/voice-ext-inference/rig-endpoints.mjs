// Rig node endpoints for the Rig transport: a DNS node name (never a raw
// tunnel or private address), DNS resolution pinned to IPv4 answers, and the
// CA bundle the Host process must trust for the node's TLS certificate.
// The Host process (Node) does not read the Windows certificate store, so
// the bundle file is loaded explicitly and failures fail closed.
import { readFileSync, statSync } from 'node:fs';
import { lookup as dnsLookupCallback } from 'node:dns';
import { isIPv4 } from 'node:net';
import { X509Certificate } from 'node:crypto';

export class RigError extends Error {
  constructor(status, code) { super(`Rig ASR: ${code}`); this.status = status; this.code = code; }
}

const nodeInvalid = () => new RigError(400, 'node_invalid');
const caInvalid = () => new RigError(503, 'ca_file_invalid');

// Lowercase LDH DNS name with at least one dot. IP literals, schemes, ports,
// userinfo and underscores are rejected so a node can never smuggle a URL or
// a bare address past the node setting.
export function normalizeNode(value) {
  if (typeof value !== 'string') throw nodeInvalid();
  const node = value.trim().toLowerCase();
  if (!node || node.length > 253 || /[\s/:@\\[\]_?#]/.test(node)) throw nodeInvalid();
  if (isIPv4(node)) throw nodeInvalid();
  const labels = node.split('.');
  if (labels.length < 2) throw nodeInvalid();
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) throw nodeInvalid();
  }
  // An all-numeric final label means an IP-shaped name, not a DNS name.
  if (/^\d+$/.test(labels[labels.length - 1])) throw nodeInvalid();
  return node;
}

function explicitBaseUrl(override, allowInsecureHttp) {
  if (typeof override !== 'string' || !override || /\s/.test(override)) throw nodeInvalid();
  let url;
  try { url = new URL(override); } catch { throw nodeInvalid(); }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && allowInsecureHttp === true)) throw nodeInvalid();
  if (url.username || url.password || url.search || url.hash) throw nodeInvalid();
  if (url.pathname !== '/' && url.pathname !== '') throw nodeInvalid();
  const host = url.hostname.toLowerCase();
  if (isIPv4(host)) return url;
  try { url.hostname = normalizeNode(host); } catch { throw nodeInvalid(); }
  return url;
}

// An explicit https:// override wins; otherwise the URL is https://<node>.
export function resolveBaseUrl({ node, override, allowInsecureHttp = false } = {}) {
  if (override !== undefined && override !== null && override !== '') {
    return explicitBaseUrl(override, allowInsecureHttp);
  }
  return new URL(`https://${normalizeNode(node)}`);
}

function promisifiedLookup(lookupFn) {
  return (host, options) => new Promise((resolve, reject) => {
    if (lookupFn.length >= 3) {
      lookupFn(host, options, (error, addresses) => error ? reject(error) : resolve(addresses));
    } else {
      Promise.resolve(lookupFn(host, options)).then(resolve, reject);
    }
  });
}

// Resolve a node to IPv4 addresses only. node:dns lookup honours the hosts
// file, which is how local node names can resolve on the Host machine.
export function createNodeResolver({ lookup } = {}) {
  const run = promisifiedLookup(lookup ?? dnsLookupCallback);
  return async function resolveNode(host) {
    if (typeof host === 'string' && isIPv4(host)) return [host];
    const name = normalizeNode(host);
    let answers;
    try {
      answers = await run(name, { family: 4, all: true });
    } catch {
      throw new RigError(503, 'node_unresolved');
    }
    const addresses = [];
    for (const answer of answers ?? []) {
      const address = typeof answer === 'string' ? answer : answer?.address;
      if (typeof address === 'string' && isIPv4(address) && !addresses.includes(address)) addresses.push(address);
    }
    if (!addresses.length) throw new RigError(503, 'node_unresolved');
    return addresses;
  };
}

const caCache = new Map();
const CERT_BLOCK = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;

// Read a PEM bundle once per (path, mtime); every block must parse. A missing
// or malformed bundle is a hard failure: HTTPS to the node fails closed.
export function loadCa(file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) throw caInvalid();
  let stat;
  try { stat = statSync(file); } catch { throw caInvalid(); }
  if (!stat.isFile() || stat.size < 1 || stat.size > 1024 * 1024) throw caInvalid();
  const key = `${file}|${stat.mtimeMs}|${stat.size}`;
  const cached = caCache.get(key);
  if (cached) return cached;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { throw caInvalid(); }
  const blocks = [...text.matchAll(CERT_BLOCK)];
  if (!blocks.length) throw caInvalid();
  for (const block of blocks) {
    try { new X509Certificate(`-----BEGIN CERTIFICATE-----${block[1]}-----END CERTIFICATE-----`); }
    catch { throw caInvalid(); }
  }
  const pem = Buffer.from(text, 'utf8');
  caCache.set(key, pem);
  return pem;
}
