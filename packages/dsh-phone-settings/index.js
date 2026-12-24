import { createPhoneAccessSettings, createPhoneAccessSettingsRoutes } from './service.mjs';
import { createPhoneNodeSettings } from './node.mjs';

export const inject = ['connection', 'connection.authentication', 'tools', 'webServer'];

export function apply(ctx, config) {
  const connection = ctx.connection;
  // DSH 0.3.0: the token provider no longer exposes `connection.authenticatedUrl`;
  // it answers `webserver/entry-url` instead (as the desktop launcher does).
  const authenticatedUrl = url => {
    if (typeof connection.authenticatedUrl === 'function') return connection.authenticatedUrl(url);
    const entries = [];
    ctx.emit(ctx.webServer, 'webserver/entry-url', url, entries);
    const entry = entries.find(item => item?.open === true && typeof item.url === 'string')
      ?? entries.find(item => typeof item?.url === 'string');
    if (!entry) throw new Error('authenticated URL unavailable');
    return entry.url;
  };
  const nodes = createPhoneNodeSettings({
    getGateway: () => ctx.get('phoneSecure'), getEditor: () => ctx.get('configEditor'),
  });
  const facade = createPhoneAccessSettings({ connection, config, dependencies: {
    getGateway: () => ctx.get('phoneSecure'), isApplying: () => nodes.isApplying(), authenticatedUrl,
  } });
  ctx.effect(() => async () => { await nodes.close(); await facade.close(); }, 'phone-access-settings: scope');
  ctx.provide('phoneAccessSettings', nodes);
  for (const route of createPhoneAccessSettingsRoutes(connection, facade, nodes, { getCarrierOrigin: () => ctx.webServer.getOrigin() })) {
    ctx.effect(() => connection.fetch.register(route), `phone-access-settings: ${route.path}`);
  }
  ctx.effect(() => ctx.tools.register({
    name: 'phone_node', deferLoading: true,
    description: 'Read or set the DNS node name (for example node.example) used for secure phone access. The public address is https://<hostname> on port 443; TLS is terminated by the existing HTTPS front (Caddy), so no CA download is involved. Setting a name is saved through DSH ConfigEditor and restarts the secure gateway; when the name is unchanged the gateway is reconciled instead. Returns only hostname, phase, resolved address, interface alias and a fixed error code. Does not return secret links or QR. A phone connection can be interrupted when the gateway restarts; prefer Desktop. Does not enable a disabled plugin.',
    parameters: {
      type: 'object', properties: {
        action: { type: 'string', enum: ['status', 'set'] },
        hostname: { type: 'string', description: 'For set: lowercase LDH DNS name with at least one dot, for example node.example. No scheme, port or IP address.' },
      }, required: ['action'], additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    timeoutMs: 120000,
    async execute(args, exec) {
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['action', 'hostname'].includes(key))) {
        return { ok: false, errorCode: 'REQUEST_INVALID' };
      }
      if (args.action === 'status' && args.hostname === undefined) return nodes.status();
      if (args.action === 'set' && typeof args.hostname === 'string') return nodes.setHostname(args.hostname, { signal: exec?.signal });
      return { ok: false, errorCode: 'REQUEST_INVALID' };
    },
  }), 'phone-access-settings: shared node operation');
}
