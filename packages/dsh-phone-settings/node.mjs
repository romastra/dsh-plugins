/** One Host business operation for the Settings page and the agent tool.
 * Persistence belongs to ConfigEditor, never a hand-written profile patch.
 * No launch tokens/cookies/keys enter this module. The public URL is
 * https://<hostname> on port 443; TLS is terminated by the existing
 * HTTPS front (Caddy) in front of the loopback gateway.
 */
const PHASES = new Set(['starting', 'ready', 'standby', 'error', 'disabled']);

function invalidHostname() {
  throw Object.assign(new Error('Invalid hostname'), { code: 'HOSTNAME_INVALID' });
}

/** Trim/lowercase and require a lowercase LDH DNS name with at least one dot.
 * Rejects IP addresses, schemes, ports, whitespace and non-LDH characters. */
export function normalizeHostname(value) {
  if (typeof value !== 'string') invalidHostname();
  const hostname = value.trim().toLowerCase();
  if (!hostname || hostname.length > 253 || /[\s:@/\\?#[\]_]/.test(hostname)) invalidHostname();
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) invalidHostname();
  if (!hostname.includes('.') || hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) invalidHostname();
  const labels = hostname.split('.');
  if (labels.some(label => !label || label.length > 63 || !/^[a-z0-9-]+$/.test(label) || label.startsWith('-') || label.endsWith('-'))) invalidHostname();
  if (/^\d+$/.test(labels[labels.length - 1])) invalidHostname();
  return hostname;
}

/** True only for a value that is already a normalized hostname. */
export function isValidHostname(value) {
  try { return normalizeHostname(value) === value; }
  catch { return false; }
}

/** Canonical unicast IPv4 (no leading zeros, 0/224+ rejected), as used for
 * the gateway's resolved local address. */
export function isIpv4Address(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return false;
  return Number(parts[0]) > 0 && Number(parts[0]) < 224;
}

const safeText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

export function createPhoneNodeSettings({ getGateway, getEditor }) {
  let closed = false;
  let busy = false;
  let pending;
  let lastHostname = null;
  const current = () => {
    if (closed) return undefined;
    try { return getGateway(); }
    catch { return undefined; }
  };
  function snapshotOf(gateway) {
    if (!gateway) {
      return { hostname: lastHostname, phase: 'unavailable', resolvedAddress: null, interfaceAlias: null,
        errorCode: closed ? 'SETTINGS_CLOSED' : 'GATEWAY_UNAVAILABLE' };
    }
    let state;
    try { state = gateway.status(); }
    catch { state = undefined; }
    let hostname = null;
    try { hostname = normalizeHostname(gateway.hostname ?? state?.hostname); }
    catch { hostname = null; }
    if (hostname) lastHostname = hostname;
    const phase = PHASES.has(state?.phase) ? state.phase : 'unavailable';
    const resolvedAddress = isIpv4Address(state?.resolvedAddress) ? state.resolvedAddress : null;
    const interfaceAlias = safeText(state?.interfaceAlias, 1024) ? state.interfaceAlias : null;
    let errorCode = null;
    if (typeof state?.errorCode === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(state.errorCode)) {
      errorCode = state.errorCode;
    } else if (!hostname && (gateway.hostname !== undefined || state?.hostname !== undefined)) {
      errorCode = 'HOSTNAME_INVALID';
    } else if (phase === 'error') {
      errorCode = 'GATEWAY_SETUP_FAILED';
    }
    return { hostname, phase, resolvedAddress, interfaceAlias, errorCode };
  }
  const failure = (errorCode, extra = {}) => {
    const snapshot = snapshotOf(current());
    return { ok: false, hostname: snapshot.hostname, phase: snapshot.phase, errorCode, ...extra };
  };
  return Object.freeze({
    status() {
      return snapshotOf(current());
    },
    setHostname(value, { signal } = {}) {
      let hostname;
      try { hostname = normalizeHostname(value); }
      catch { return Promise.resolve(failure('HOSTNAME_INVALID')); }
      if (closed) return Promise.resolve(failure('SETTINGS_CLOSED'));
      if (busy) return Promise.resolve(failure('NODE_SELECTION_BUSY'));
      if (signal?.aborted) return Promise.resolve(failure('REQUEST_ABORTED'));
      busy = true;
      pending = (async () => {
        let gateway = current();
        if (!gateway) return failure('GATEWAY_UNAVAILABLE');
        const before = snapshotOf(gateway);
        if (before.hostname === hostname) {
          try { await gateway.reconcile(); }
          catch { return failure('NODE_SELECTION_SAVE_FAILED'); }
          if (closed) return failure('SETTINGS_CLOSED');
          if (signal?.aborted) return failure('REQUEST_ABORTED');
          if (current() !== gateway) return failure('GATEWAY_UNAVAILABLE');
        } else {
          let editor;
          try { editor = getEditor(); }
          catch { editor = undefined; }
          if (!editor || !gateway.entry) return failure('NODE_SELECTION_SAVE_FAILED');
          try {
            await editor.edit(gateway.entry, config => ({ ...config, hostname }));
          } catch { return failure('NODE_SELECTION_SAVE_FAILED'); }
          if (closed) return failure('SETTINGS_CLOSED', { hostname });
          if (signal?.aborted) return failure('REQUEST_ABORTED', { hostname });
          gateway = current();
          if (!gateway) return failure('GATEWAY_UNAVAILABLE', { hostname });
        }
        if (closed) return failure('SETTINGS_CLOSED');
        if (signal?.aborted) return failure('REQUEST_ABORTED');
        if (current() !== gateway) return failure('GATEWAY_UNAVAILABLE');
        const result = snapshotOf(gateway);
        if (result.hostname !== hostname) return { ok: false, ...result, errorCode: 'NODE_SELECTION_SAVE_FAILED' };
        const ok = result.phase === 'ready';
        return { ok, hostname: result.hostname, phase: result.phase,
          errorCode: ok ? null : result.errorCode ?? (result.phase === 'error' ? 'NODE_SELECTION_SAVE_FAILED' : null) };
      })().catch(() => failure('NODE_SELECTION_SAVE_FAILED')).finally(() => { busy = false; pending = undefined; });
      return pending;
    },
    isApplying: () => busy,
    get busy() { return busy; },
    async close() { closed = true; await pending; },
  });
}
