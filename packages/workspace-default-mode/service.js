/**
 * Durable per-Workspace default permission mode: the shared operation used by
 * the Workspace context menu, the agent tool, and the owner-only RPC route.
 */
import { randomUUID } from 'node:crypto';

export const ENDPOINT = 'workspace-default-mode/operate';

export const TOOL_PARAMETERS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'set'], description: 'list reports Workspaces and their default modes; set changes one Workspace.' },
    kind: {
      type: 'string',
      enum: ['permission', 'session'],
      description: 'Which default to read or change: permission (sandbox + approval mode) or session (agent preset such as Standard or PTC Mode). Defaults to permission.',
    },
    workspaceId: { type: 'string', description: 'For set: exact Workspace ID returned by list.' },
    preset: {
      oneOf: [{ type: 'string' }, { type: 'null' }],
      description: 'For set: mode name — a permission preset such as read-only, or an agent preset id such as standard — or null to follow the DSH default.',
    },
    expectedPreset: {
      oneOf: [{ type: 'string' }, { type: 'null' }],
      description: 'Optional compare-and-set guard; null means no Workspace default is saved.',
    },
  },
  required: ['action'],
  additionalProperties: false,
};

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Create the shared Workspace default-mode operation.
 *
 * @param options.table - durable `workspaceId -> { preset }` table.
 * @param options.registry - `ctx.workspaceRegistry`.
 * @param options.catalog - returns the live `permissionPresets.catalog()`.
 * @param options.generation - process generation stamped into snapshots.
 * @param options.maxDecisions - retained creation decisions for diagnostics.
 */
export function createWorkspaceModeService({ table, registry, catalog, generation = randomUUID(), maxDecisions = 20, onSaved }) {
  let revision = 0;
  let closed = false;
  let queue = Promise.resolve();
  const decisions = [];

  const assertOpen = () => { if (closed) throw fail('unavailable', 'Workspace default modes are unloaded'); };

  function catalogView() {
    let value;
    try {
      value = catalog();
    } catch {
      return { presets: [], defaultPreset: '' };
    }
    // `options` is the complete selectable set (configured presets plus a live
    // current-session contribution such as Auto review); `defaultOptions` is
    // the settings-scoped subset. Prefer the complete set so a Workspace can
    // pin any mode the picker currently offers.
    const options = Array.isArray(value?.options)
      ? value.options
      : Array.isArray(value?.defaultOptions) ? value.defaultOptions : [];
    return {
      presets: options.flatMap(option => {
        if (!record(option) || typeof option.value !== 'string' || option.value === '') return [];
        return [{
          value: option.value,
          name: typeof option.name === 'string' && option.name !== '' ? option.name : option.value,
          ...typeof option.description === 'string' ? { description: option.description } : {},
        }];
      }),
      defaultPreset: typeof value?.defaultPreset === 'string' ? value.defaultPreset : '',
    };
  }

  function snapshot() {
    assertOpen();
    const { presets, defaultPreset } = catalogView();
    const modes = {};
    for (const row of registry.list()) {
      const saved = table.get(row.id);
      if (saved !== undefined && saved !== null) modes[row.id] = saved.preset;
    }
    return { generation, revision, modes, presets, defaultPreset };
  }

  function list() {
    const state = snapshot();
    return {
      ...state,
      workspaces: registry.list().map(row => ({
        workspaceId: row.id,
        title: row.title,
        path: row.path,
        preset: state.modes[row.id] ?? null,
      })),
    };
  }

  function validate(input) {
    if (!record(input)) throw fail('invalid-request', 'Expected an operation object');
    if (input.action === 'list') {
      if (Object.keys(input).length !== 1) throw fail('invalid-request', 'list takes no additional fields');
      return;
    }
    if (input.action !== 'set') throw fail('invalid-request', 'Unknown operation');
    const fields = ['action', 'workspaceId', 'preset', 'expectedPreset'];
    if (Object.keys(input).some(key => !fields.includes(key))) throw fail('invalid-request', 'Unknown operation field');
    if (typeof input.workspaceId !== 'string' || input.workspaceId === '' || input.workspaceId.length > 200) {
      throw fail('invalid-request', 'Choose a Workspace');
    }
    if (input.preset !== null && (typeof input.preset !== 'string' || input.preset === '' || input.preset.length > 200)) {
      throw fail('invalid-request', 'Choose a permission mode or null');
    }
    if (input.preset !== null && !catalogView().presets.some(option => option.value === input.preset)) {
      throw fail('unknown-preset', 'That mode is not available in this profile');
    }
    if (Object.hasOwn(input, 'expectedPreset') && input.expectedPreset !== null
      && (typeof input.expectedPreset !== 'string' || input.expectedPreset.length > 200)) {
      throw fail('invalid-request', 'Invalid expectedPreset');
    }
  }

  function set(input, signal) {
    const result = queue.then(async () => {
      assertOpen();
      signal?.throwIfAborted();
      if (!registry.get(input.workspaceId)) throw fail('workspace-not-found', 'The Workspace no longer exists');
      const previousPreset = table.get(input.workspaceId)?.preset ?? null;
      if (Object.hasOwn(input, 'expectedPreset') && input.expectedPreset !== previousPreset) {
        throw fail('conflict', 'The Workspace default mode changed; reopen the menu and try again');
      }
      const changed = previousPreset !== input.preset;
      if (changed) {
        try {
          if (input.preset === null) await table.delete(input.workspaceId);
          else await table.put(input.workspaceId, { preset: input.preset });
        } catch (error) {
          throw fail('storage-unavailable', `Could not save the Workspace default mode: ${error.message}`);
        }
        revision++;
        // Best-effort: apply the new default to conversations that have not
        // started, without delaying the save response.
        if (typeof onSaved === 'function') {
          void Promise.resolve()
            .then(() => onSaved({ workspaceId: input.workspaceId, preset: input.preset }))
            .catch(() => {});
        }
      }
      return {
        workspaceId: input.workspaceId,
        preset: input.preset,
        previousPreset,
        changed,
        snapshot: snapshot(),
      };
    });
    queue = result.catch(() => {});
    return result;
  }

  function recordDecision(entry) {
    if (closed) return;
    decisions.push({
      time: Date.now(),
      sessionId: typeof entry.sessionId === 'string' ? entry.sessionId : '',
      source: typeof entry.source === 'string' ? entry.source : '',
      reason: typeof entry.reason === 'string' ? entry.reason : '',
      ...typeof entry.workspaceId === 'string' ? { workspaceId: entry.workspaceId } : {},
      ...typeof entry.preset === 'string' ? { preset: entry.preset } : {},
      ...typeof entry.previousPreset === 'string' ? { previousPreset: entry.previousPreset } : {},
    });
    while (decisions.length > maxDecisions) decisions.shift();
  }

  return {
    snapshot,
    list,
    catalogView,
    presetFor(workspaceId) { return table.get(workspaceId)?.preset ?? null; },
    availablePresets() { return catalogView().presets.map(option => option.value); },
    recordDecision,
    async operate(input, { internal = false, signal } = {}) {
      validate(input, internal);
      assertOpen();
      signal?.throwIfAborted();
      return input.action === 'list' ? list() : set(input, signal);
    },
    status() {
      return {
        generation,
        revision,
        closed,
        savedWorkspaces: registry.list().filter(row => table.get(row.id) !== undefined).length,
        recentDecisions: decisions.slice(),
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      await queue;
    },
  };
}

/**
 * Exact owner-only RPC route carrying the shared operation, matching the
 * established `connection.fetch.register` envelope used by other local
 * plugins. Authentication and owner admission are performed by the Host.
 */
export function createModeRoute(service, endpoint = ENDPOINT) {
  return {
    path: `/api/${endpoint}`,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        return new Response('JSON required', { status: 415 });
      }
      let message;
      try {
        const text = await request.text();
        if (text.length > 4096) return new Response('Request too large', { status: 413 });
        message = JSON.parse(text);
      } catch {
        return new Response('Invalid JSON', { status: 400 });
      }
      if (!record(message) || message.type !== 'client-request' || typeof message.rpcId !== 'string'
        || message.rpcId.length > 200 || message.method !== endpoint) {
        return new Response('Invalid RPC envelope', { status: 400 });
      }
      let result;
      try {
        result = { ok: true, value: await service.operate(message.payload, { internal: true, signal: request.signal }) };
      } catch (error) {
        result = { ok: false, error: { code: error.code ?? 'unavailable', message: error.message, details: {} } };
      }
      return Response.json(
        { type: 'server-response', rpcId: message.rpcId, result },
        { headers: { 'cache-control': 'no-store' } },
      );
    },
  };
}
