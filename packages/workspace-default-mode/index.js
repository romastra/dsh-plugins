/**
 * Workspace defaults: each Workspace can name the permission mode (sandbox +
 * approval) and the session mode (agent preset, for example Standard or PTC
 * Mode) that conversations started in it should use. Both choices are stored in
 * the DSH profile and applied to conversations that have not started a turn.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createWorkspaceModeService, createModeRoute, TOOL_PARAMETERS, ENDPOINT } from './service.js';
import { decideWorkspaceMode } from './decision.js';

const VERSION = '1.3.1';
const SESSION_ENDPOINT = 'workspace-session-mode/operate';

export const inject = [
  'storageDomain', 'workspaceRegistry', 'connection', 'tools',
  'permissionPresets', 'sessionProjections', 'agents', 'agentPresets',
];

const MODE_TABLE = { modes: { valueSchema: z.object({ preset: z.string().min(1).max(200) }).strict() } };

/**
 * Mount the plugin: two durable tables, two owner-only RPC endpoints, the agent
 * tool, the creation hook and a read-only diagnostic provider.
 */
export async function apply(ctx) {
  const permissionDomain = await ctx.storageDomain.open({ name: 'local_workspace_default_mode', version: 1, tables: MODE_TABLE });
  const sessionDomain = await ctx.storageDomain.open({ name: 'local_workspace_session_mode', version: 1, tables: MODE_TABLE });

  const sessionCatalog = { defaultOptions: [], defaultPreset: '' };
  await refreshSessionCatalog(ctx, sessionCatalog);

  const permissionService = createWorkspaceModeService({
    table: permissionDomain.table('modes'),
    registry: ctx.workspaceRegistry,
    generation: randomUUID(),
    catalog: () => ctx.permissionPresets.catalog(),
    onSaved: entry => applyToBlank(ctx, services, 'permission', entry),
  });
  const sessionService = createWorkspaceModeService({
    table: sessionDomain.table('modes'),
    registry: ctx.workspaceRegistry,
    generation: randomUUID(),
    catalog: () => sessionCatalog,
    onSaved: entry => applyToBlank(ctx, services, 'session', entry),
  });
  const services = { permission: permissionService, session: sessionService };

  ctx.effect(() => async () => {
    await permissionService.close();
    await sessionService.close();
    await permissionDomain.close();
    await sessionDomain.close();
  }, 'workspace-default-mode: durable state');

  const permissionOperate = (input, options) => permissionService.operate(input, options);
  const sessionOperate = async (input, options) => {
    if (input !== null && typeof input === 'object' && (input.action === 'list' || input.action === 'set')) {
      await refreshSessionCatalog(ctx, sessionCatalog);
    }
    return sessionService.operate(input, options);
  };

  // Exact Connection routes are authenticated and owner-only on HTTP and
  // Desktop IPC. Do not replace Gateway's shared /api RPC interceptor.
  ctx.effect(() => ctx.connection.fetch.register(createModeRoute({ operate: permissionOperate }, ENDPOINT)), 'workspace-default-mode: permission RPC');
  ctx.effect(() => ctx.connection.fetch.register(createModeRoute({ operate: sessionOperate }, SESSION_ENDPOINT)), 'workspace-default-mode: session RPC');

  ctx.effect(() => ctx.tools.register({
    name: 'workspace_default_mode',
    deferLoading: true,
    description: 'List Workspaces with their default permission mode and session mode, or set one per Workspace. kind "permission" selects a permission preset (sandbox + approval); kind "session" selects an agent preset such as standard or ptc. null means follow the DSH default. Both are saved in this DSH profile and applied to conversations in that Workspace that have not started a turn, including the blank one that is open. Optional expectedPreset rejects concurrent changes.',
    parameters: TOOL_PARAMETERS,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const { kind = 'permission', ...rest } = args;
      return kind === 'session'
        ? sessionOperate(rest, { signal: exec.signal })
        : permissionOperate(rest, { signal: exec.signal });
    },
  }), 'workspace-default-mode: shared operation');

  ctx.on('agent/created', ({ agent, source }) => onAgentCreated(ctx, services, agent, source), 'workspace-default-mode: apply Workspace defaults');

  ctx.inject(['cordisInspect'], scope => scope.effect(() => scope.get('cordisInspect').register({
    manifest: {
      id: 'WorkspaceDefaultMode',
      description: 'Read-only Workspace default permission/session modes and recent creation decisions.',
      methods: [{
        name: 'status',
        description: 'Read saved Workspace defaults, both live catalogs, and recent Agent-creation decisions; no settings are changed.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: { type: 'object', description: 'Serialized version, catalogs, saved Workspace counts, and bounded decision history.' },
      }],
    },
    async query(method) {
      if (method !== 'status') throw new Error('Unknown method');
      const permission = permissionService.catalogView();
      const session = sessionService.catalogView();
      return {
        version: VERSION,
        permission: {
          presets: permission.presets.map(option => option.value),
          defaultPreset: permission.defaultPreset,
          ...permissionService.status(),
        },
        session: {
          presets: session.presets.map(option => ({ value: option.value, name: option.name })),
          defaultPreset: session.defaultPreset,
          ...sessionService.status(),
        },
      };
    },
  }), 'workspace-default-mode: read-only readiness'));
}

/** Refresh the cached agent-preset roster and its effective default. */
async function refreshSessionCatalog(ctx, catalog) {
  try {
    const presets = await ctx.agentPresets.list();
    catalog.defaultOptions = Array.isArray(presets)
      ? presets.filter(preset => typeof preset?.id === 'string' && preset.broken === undefined).map(preset => ({
        value: preset.id,
        ...typeof preset.name === 'string' && preset.name !== '' && preset.name !== preset.id ? { name: preset.name } : {},
        ...typeof preset.description === 'string' ? { description: preset.description } : {},
      }))
      : [];
  } catch (error) {
    ctx.logger?.warn?.(`workspace-default-mode: could not list agent presets: ${messageOf(error)}`);
  }
  try {
    const resolved = await ctx.agentPresets.resolve();
    catalog.defaultPreset = typeof resolved?.id === 'string' ? resolved.id : '';
  } catch {
    catalog.defaultPreset = '';
  }
}

/**
 * Give one newly announced Agent its Workspace defaults. The permission switch
 * is safe during creation; the session preset recomposes the Agent, so it runs
 * immediately after creation settles.
 */
async function onAgentCreated(ctx, services, agent, source) {
  const session = agent.session;
  const sessionId = String(session.id);
  const listMetadata = readListMetadata(ctx, session);
  const workspace = await findWorkspace(ctx.workspaceRegistry, session.header?.cwd);

  const permissionDecision = decideWorkspaceMode({
    header: session.header,
    inheritedEventCount: session.inheritedEventCount,
    listMetadata,
    workspaceId: workspace?.id,
    savedPreset: workspace === undefined ? null : services.permission.presetFor(workspace.id),
    availablePresets: services.permission.availablePresets(),
  });
  if (!permissionDecision.apply) {
    services.permission.recordDecision({ sessionId, source, reason: permissionDecision.reason });
  } else {
    try {
      const previousPreset = ctx.permissionPresets.current(session);
      if (previousPreset !== permissionDecision.preset) ctx.permissionPresets.set(session, permissionDecision.preset);
      services.permission.recordDecision({
        sessionId, source, reason: 'applied',
        workspaceId: workspace.id, preset: permissionDecision.preset, previousPreset,
      });
    } catch (error) {
      ctx.logger?.warn?.(`workspace-default-mode: could not apply permission mode to ${sessionId}: ${messageOf(error)}`);
      services.permission.recordDecision({ sessionId, source, reason: 'apply-failed', workspaceId: workspace.id, preset: permissionDecision.preset });
    }
  }

  const sessionDecision = decideWorkspaceMode({
    header: session.header,
    inheritedEventCount: session.inheritedEventCount,
    listMetadata,
    workspaceId: workspace?.id,
    savedPreset: workspace === undefined ? null : services.session.presetFor(workspace.id),
    availablePresets: services.session.availablePresets(),
  });
  if (!sessionDecision.apply) {
    services.session.recordDecision({ sessionId, source, reason: sessionDecision.reason });
    return;
  }
  setImmediate(() => {
    void applySessionPreset(ctx, services.session, agent, sessionDecision.preset, source, workspace.id);
  });
}

/** Select the Workspace's agent preset on a blank Agent (recomposes it). */
async function applySessionPreset(ctx, service, agent, preset, source, workspaceId) {
  const sessionId = String(agent.session?.id ?? agent.id);
  try {
    const previousPreset = ctx.agentPresets.presetForSession(agent.session) ?? undefined;
    await ctx.agentPresets.select(agent, preset);
    service.recordDecision({
      sessionId, source, reason: 'applied', workspaceId, preset,
      ...previousPreset === undefined ? {} : { previousPreset },
    });
  } catch (error) {
    const locked = error?.code === 'agent-preset/locked';
    service.recordDecision({ sessionId, source, reason: locked ? 'locked' : 'apply-failed', workspaceId, preset });
    if (!locked) {
      ctx.logger?.warn?.(`workspace-default-mode: could not apply session mode to ${sessionId}: ${messageOf(error)}`);
    }
  }
}

/**
 * Apply a just-saved default to live conversations in that Workspace that have
 * not started a turn, so the open blank conversation follows the choice.
 */
async function applyToBlank(ctx, services, kind, { workspaceId, preset }) {
  const workspace = ctx.workspaceRegistry.get(workspaceId);
  if (workspace === undefined) return;
  const service = services[kind];
  const target = typeof preset === 'string' ? preset : defaultPresetFor(ctx, services, kind);
  if (typeof target !== 'string' || target === '' || !service.availablePresets().includes(target)) return;
  for (const agent of ctx.agents.list()) {
    const session = agent.session;
    if (session?.header?.origin === 'subagent') continue;
    if (session?.header?.cwd !== workspace.path) continue;
    if (!isBlankNow(ctx, session)) continue;
    try {
      if (kind === 'permission') {
        if (ctx.permissionPresets.current(session) !== target) ctx.permissionPresets.set(session, target);
      } else {
        await ctx.agentPresets.select(agent, target);
      }
    } catch (error) {
      ctx.logger?.warn?.(`workspace-default-mode: could not apply ${kind} default to ${session.id}: ${messageOf(error)}`);
    }
  }
}

/** The DSH-wide default a cleared Workspace follows. */
function defaultPresetFor(ctx, services, kind) {
  if (kind === 'session') return services.session.catalogView().defaultPreset;
  try {
    return ctx.permissionPresets.defaultPreset;
  } catch {
    return '';
  }
}

/** Whether one live Session has not started a turn yet. */
function isBlankNow(ctx, session) {
  const metadata = readListMetadata(ctx, session);
  if (metadata !== undefined && metadata !== null && typeof metadata.blank === 'boolean') return metadata.blank;
  return session?.header?.isSeeded !== true
    && session?.header?.parentSession === undefined
    && Number(session?.inheritedEventCount ?? 0) === 0;
}

/** Read the Host's blank-session projection, if the unit is composed. */
function readListMetadata(ctx, session) {
  try {
    return ctx.sessionProjections.snapshot(session, ['sessionListMetadata'])?.values?.sessionListMetadata;
  } catch (error) {
    ctx.logger?.warn?.(`workspace-default-mode: session-list metadata unavailable for ${session?.id}: ${messageOf(error)}`);
    return undefined;
  }
}

/** Resolve the Workspace that owns a Session's recorded directory. */
async function findWorkspace(registry, path) {
  if (typeof path !== 'string' || path === '') return undefined;
  const exact = registry.list().find(row => row.path === path);
  if (exact !== undefined) return exact;
  if (typeof registry.resolveByPath !== 'function') return undefined;
  try {
    return await registry.resolveByPath(path);
  } catch {
    return undefined;
  }
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
