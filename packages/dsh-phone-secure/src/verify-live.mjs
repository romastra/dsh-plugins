import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promises as dns } from 'node:dns';
import { networkInterfaces } from 'node:os';
import { connect as tlsConnect } from 'node:tls';
import { resolve } from 'node:path';
import { localInterfaceFor } from './host-policy.mjs';

// Read-only live check of the proxy-mode entry. It never prints the launch
// token, QR bytes, cookies or request URLs.
const outputDir = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../../phone-access/', import.meta.url));
const fail = message => { console.error('FAIL ' + message); process.exitCode = 1; };
try {
  const status = JSON.parse(await readFile(resolve(outputDir, 'gateway-status.json'), 'utf8'));
  if (status.version !== 3) throw new Error('status is not v3; update the plugin');
  if (status.phase !== 'ready') throw new Error(`gateway phase is ${String(status.phase)} (${String(status.errorCode)})`);
  const hostname = status.hostname;
  if (status.origin !== `https://${hostname}`) throw new Error('origin does not match hostname');
  const rows = await dns.lookup(hostname, { family: 4, all: true });
  const local = rows.map(row => localInterfaceFor(row.address, networkInterfaces())).find(Boolean);
  if (!local) throw new Error('hostname does not resolve to a local interface');
  const cert = await new Promise((resolveCert, rejectCert) => {
    const socket = tlsConnect({ host: local.address, port: 443, servername: hostname, rejectUnauthorized: false });
    const timer = setTimeout(() => { socket.destroy(); rejectCert(new Error('TLS front timeout')); }, 5000);
    socket.once('error', () => { clearTimeout(timer); rejectCert(new Error('TLS front unreachable')); });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const value = socket.getPeerCertificate();
      socket.destroy();
      resolveCert(value);
    });
  });
  const sans = String(cert?.subjectaltname ?? '').split(/,\s*/).filter(entry => entry.startsWith('DNS:'))
    .map(entry => entry.slice(4).toLowerCase());
  if (!sans.includes(hostname)) throw new Error('front certificate does not cover the hostname');
  if (!Number.isFinite(Date.parse(cert?.valid_to ?? '')) || Date.parse(cert.valid_to) <= Date.now()) throw new Error('front certificate is expired');
  console.log(`PASS ${status.origin} -> ${local.address} (${local.interfaceAlias}); ACME front certificate is valid for ${hostname}`);
  console.log('No token, QR, cookie or certificate material was read or printed.');
} catch (error) {
  fail(error instanceof Error ? error.message : 'unknown failure');
}
