import { networkInterfaces as osNetworkInterfaces } from 'node:os';
import { promises as dns } from 'node:dns';
import { connect as tlsConnect } from 'node:tls';
import { createDshAuthorizer } from './auth.mjs';
import { isLoopbackPeer, localInterfaceFor } from './host-policy.mjs';
import { writeConnectionArtifacts, writeStandbyArtifacts, writeGatewayStatus } from './artifacts.mjs';
import { startProxyGateway } from './gateway.mjs';

const PROBE_TIMEOUT_MS = 5000;
const FRONT_CACHE_MS = 60000;
const KNOWN = new Set(['HOSTNAME_INVALID', 'HOSTNAME_UNRESOLVED', 'HOSTNAME_NOT_LOCAL', 'FRONT_UNREACHABLE',
  'FRONT_TIMEOUT', 'FRONT_CERTIFICATE_MISMATCH', 'FRONT_CERTIFICATE_EXPIRED', 'GATEWAY_SETUP_FAILED',
  'EADDRINUSE', 'EACCES', 'GATEWAY_UNAVAILABLE', 'LAUNCH_URL_UNAVAILABLE', 'AUTH_API_UNAVAILABLE']);

const codeError = code => Object.assign(new Error(code), { code });
const safeCode = error => KNOWN.has(error?.code) ? error.code : 'GATEWAY_SETUP_FAILED';
const stoppedError = () => codeError('GATEWAY_UNAVAILABLE');

export const REASONS = Object.freeze({
  HOSTNAME_UNRESOLVED: 'Имя узла не разрешается через DNS. HTTPS-вход не запущен; проверьте DNS-зону и hosts.',
  HOSTNAME_NOT_LOCAL: 'Имя узла указывает не на этот компьютер. HTTPS-вход не запущен; проверьте DNS/hosts.',
  FRONT_UNREACHABLE: 'HTTPS-фронт (Caddy) недоступен на порту 443. Вход не запущен; дождитесь запуска фронта.',
  FRONT_TIMEOUT: 'HTTPS-фронт не ответил вовремя. Вход не запущен; проверьте Caddy.',
  FRONT_CERTIFICATE_MISMATCH: 'Сертификат на порту 443 выдан не для этого имени узла. Проверьте сайт Caddy.',
  FRONT_CERTIFICATE_EXPIRED: 'Сертификат HTTPS-фронта истёк. Проверьте продление ACME в Caddy.',
  LAUNCH_URL_UNAVAILABLE: 'Штатный авторизатор DSH не выдал launch-ссылку через webserver/entry-url. Вход не запущен; проверьте, что в профиле загружен пакет authentication-token.',
  AUTH_API_UNAVAILABLE: 'В ядре DSH нет контракта 0.3.0 connection.admit/connection.authentication. Вход не запущен; нужен DSH 0.3.0-rc.1 или новее.',
});

async function defaultResolveHostname(hostname) {
  return dns.lookup(hostname, { family: 4, all: true });
}

function defaultNetworkInterfaces() { return osNetworkInterfaces(); }

/** Read-only TLS handshake: verifies the front serves a certificate for this name. */
export function probeFront({ address, hostname, timeoutMs = PROBE_TIMEOUT_MS }) {
  return new Promise(resolve => {
    let done = false;
    let timer;
    let socket;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket?.removeAllListeners(); } catch { /* closed */ }
      try { socket?.destroy(); } catch { /* closed */ }
      resolve(value);
    };
    try {
      socket = tlsConnect({ host: address, port: 443, servername: hostname, rejectUnauthorized: false });
    } catch {
      resolve({ ok: false, errorCode: 'FRONT_UNREACHABLE' });
      return;
    }
    socket.on('error', () => {});
    timer = setTimeout(() => finish({ ok: false, errorCode: 'FRONT_TIMEOUT' }), Math.min(Math.max(timeoutMs, 1), 15000));
    socket.once('error', () => finish({ ok: false, errorCode: 'FRONT_UNREACHABLE' }));
    socket.once('secureConnect', () => {
      let cert;
      try { cert = socket.getPeerCertificate(); } catch { finish({ ok: false, errorCode: 'FRONT_UNREACHABLE' }); return; }
      const sans = String(cert?.subjectaltname ?? '').split(/,\s*/).filter(entry => entry.startsWith('DNS:'))
        .map(entry => entry.slice(4).toLowerCase());
      const notAfter = Date.parse(cert?.valid_to ?? '');
      const issuer = [cert?.issuer?.O, cert?.issuer?.CN].filter(Boolean).join(' ');
      if (!sans.includes(hostname)) finish({ ok: false, errorCode: 'FRONT_CERTIFICATE_MISMATCH' });
      else if (!Number.isFinite(notAfter) || notAfter <= Date.now()) finish({ ok: false, errorCode: 'FRONT_CERTIFICATE_EXPIRED' });
      else finish({ ok: true, notAfterISO: new Date(notAfter).toISOString(), issuer });
    });
  });
}

/** Context-owned supervisor: publish DSH behind the node's existing ACME HTTPS front. */
export async function startPhoneRuntime({ connection, webServer, config, log = () => {}, dependencies = {} }) {
  const deps = { resolveHostname: defaultResolveHostname, networkInterfaces: defaultNetworkInterfaces,
    probeFront, startGateway: startProxyGateway, writeConnectionArtifacts, writeStandbyArtifacts, writeGatewayStatus,
    authenticatedUrl: base => { throw Object.assign(new Error(`Native launch URL is unavailable for ${base}`), { code: 'LAUNCH_URL_UNAVAILABLE' }); },
    ...dependencies };
  const publicOrigin = `https://${config.hostname}`;
  let stopped = false;
  let closing;
  let active;
  let phase = 'starting';
  let errorCode = null;
  let generation = 0;
  let working;
  let discovering;
  let interval;
  let lastKnown = { address: null, interfaceAlias: null, front: null };

  async function discover() {
    if (stopped) throw stoppedError();
    if (!discovering) {
      discovering = Promise.resolve().then(() => deps.resolveHostname(config.hostname))
        .catch(() => { throw codeError('HOSTNAME_UNRESOLVED'); })
        .finally(() => { discovering = undefined; });
    }
    const rows = await discovering;
    if (stopped) throw stoppedError();
    const addresses = (Array.isArray(rows) ? rows : []).map(row => typeof row === 'string' ? row : row?.address).filter(Boolean);
    if (!addresses.length) throw codeError('HOSTNAME_UNRESOLVED');
    const interfaces = deps.networkInterfaces();
    for (const address of addresses) {
      const local = localInterfaceFor(address, interfaces);
      if (local) return local;
    }
    throw codeError('HOSTNAME_NOT_LOCAL');
  }

  async function report(extra = {}) {
    await deps.writeGatewayStatus(config.outputDir, {
      version: 3, phase, hostname: config.hostname, origin: publicOrigin,
      resolvedAddress: active?.network.address ?? lastKnown.address ?? null,
      interfaceAlias: active?.network.interfaceAlias ?? lastKnown.interfaceAlias ?? null,
      listenAddress: '127.0.0.1', port: config.port,
      frontCertificateNotAfter: active?.front.notAfterISO ?? lastKnown.front?.notAfterISO ?? null,
      frontIssuer: active?.front.issuer ?? lastKnown.front?.issuer ?? null,
      generation, errorCode, ...extra,
    });
  }

  async function closeActive() {
    const previous = active;
    active = undefined;
    if (!previous) return;
    previous.authorizer.destroy();
    try { await previous.gateway.close(); } catch { /* already closed */ }
  }

  async function standby(code, reason = REASONS[code]) {
    phase = /^FRONT_CERTIFICATE/.test(code) ? 'error' : 'standby';
    generation++;
    errorCode = code;
    await closeActive();
    await deps.writeStandbyArtifacts({ outputDir: config.outputDir,
      reason: reason ?? 'HTTPS-вход не открыт. Проверьте имя узла, DNS/hosts и HTTPS-фронт Caddy.' }).catch(() => {});
    await report().catch(() => {});
    log('warn', `HTTPS phone entry remains closed (${code})`);
  }

  async function performReconcile(force = false) {
    if (stopped) return;
    let local;
    try {
      local = await discover();
    } catch (error) {
      if (stopped) return;
      await standby(safeCode(error));
      return;
    }
    lastKnown.address = local.address;
    lastKnown.interfaceAlias = local.interfaceAlias;
    const front = await deps.probeFront({ address: local.address, hostname: config.hostname });
    if (!front.ok) {
      if (!stopped) await standby(front.errorCode);
      return;
    }
    lastKnown.front = front;
    // DSH 0.3.0: the launch URL comes from the mounted authentication provider's
    // `webserver/entry-url` contribution, not from `connection.authenticatedUrl`.
    // Revalidate it on every pass so a provider that unloaded after the gateway
    // opened is reported instead of leaving old cookies to expire silently.
    let phoneUrl;
    try {
      phoneUrl = deps.authenticatedUrl(publicOrigin + '/');
    } catch {
      if (!stopped) await standby('LAUNCH_URL_UNAVAILABLE');
      return;
    }
    if (active && active.network.address === local.address &&
        active.network.interfaceAlias === local.interfaceAlias && active.front.notAfterISO === front.notAfterISO) {
      phase = 'ready';
      errorCode = null;
      active.network = local;
      await report();
      return;
    }
    phase = 'switching';
    generation++;
    errorCode = null;
    await closeActive();
    await deps.writeStandbyArtifacts({ outputDir: config.outputDir,
      reason: 'Обновляется HTTPS-вход для имени узла. Подождите несколько секунд и обновите настройки доступа с телефона.' }).catch(() => {});
    await report().catch(() => {});
    let authorizer;
    try {
      authorizer = createDshAuthorizer({ connection, publicOrigin, authenticatedUrl: deps.authenticatedUrl,
        getUpstream: () => webServer.getOrigin(), isActive: () => !stopped && phase === 'ready' });
      const gateway = await deps.startGateway({
        host: '127.0.0.1', port: config.port,
        authorize: req => authorizer.authorize(req),
        getUpstream: () => webServer.getOrigin(),
        prepareUpstreamHeaders: req => authorizer.prepareUpstreamHeaders(req),
        allowPeer: isPhonePeer,
        quarantineLimit: config.quarantineLimit, quarantinePerIp: config.quarantinePerIp,
        quarantineMs: config.quarantineMs, headerDeadlineMs: config.headerDeadlineMs,
        maxHeaderBytes: 16384, maxConnections: 128, maxPendingHeaders: 32, maxQueuedRequests: 4,
      });
      active = { gateway, network: local, front, authorizer };
      if (stopped) { await closeActive(); return; }
      let localUrl;
      try { localUrl = deps.authenticatedUrl(webServer.getOrigin() + '/'); } catch { localUrl = webServer.getOrigin() + '/'; }
      await deps.writeConnectionArtifacts({ outputDir: config.outputDir, publicOrigin,
        phoneUrl, localUrl, network: local, front });
      phase = 'ready';
      await report();
      log('info', `HTTPS phone entry ready at ${publicOrigin} through the local ACME front`);
    } catch (error) {
      authorizer?.destroy();
      if (stopped) { await closeActive(); return; }
      phase = 'error';
      generation++;
      errorCode = safeCode(error);
      await closeActive();
      await deps.writeStandbyArtifacts({ outputDir: config.outputDir,
        reason: 'HTTPS-вход не удалось открыть. Он закрыт; Desktop на ноутбуке продолжает работать. Проверьте состояние расширения и HTTPS-фронта.' }).catch(() => {});
      await report().catch(() => {});
      log('warn', `HTTPS phone entry remains closed (${errorCode})`);
    }
  }

  function isPhonePeer(address) {
    return isLoopbackPeer(address);
  }

  function reconcile(force = false) {
    if (stopped) return Promise.resolve();
    // A forced retry arriving during work is not lost. All callers await the
    // final queued pass; no two passes can open listeners concurrently.
    if (force) forceOnce = true;
    if (working) return working;
    working = (async () => {
      do {
        const runForced = forceOnce;
        forceOnce = false;
        await performReconcile(runForced);
      } while (forceOnce && !stopped);
    })().finally(() => {
      working = undefined;
      if (forceOnce && !stopped) return reconcile();
    });
    return working;
  }
  let forceOnce = false;

  await reconcile(true);
  if (!stopped && dependencies.disableTimer !== true) {
    interval = setInterval(() => { void reconcile().catch(() => {}); }, config.pollIntervalMs);
    interval.unref?.();
  }
  return {
    reconcile,
    status() {
      return { phase, origin: publicOrigin, hostname: config.hostname,
        resolvedAddress: active?.network.address ?? lastKnown.address ?? null,
        interfaceAlias: active?.network.interfaceAlias ?? lastKnown.interfaceAlias ?? null,
        port: config.port, frontCertificateNotAfter: active?.front.notAfterISO ?? lastKnown.front?.notAfterISO ?? null,
        frontIssuer: active?.front.issuer ?? lastKnown.front?.issuer ?? null, errorCode, generation };
    },
    close() {
      return closing ??= (async () => {
        stopped = true;
        phase = 'disabled';
        generation++;
        clearInterval(interval);
        await Promise.allSettled([working, discovering]);
        await closeActive();
        await deps.writeStandbyArtifacts({ outputDir: config.outputDir,
          reason: 'Сетевой HTTPS-вход отключён. Для создания актуальных ссылок включите набор защищённого доступа с телефона.' }).catch(() => {});
        await report().catch(() => {});
      })();
    },
  };
}
