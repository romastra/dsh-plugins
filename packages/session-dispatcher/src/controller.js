/**
 * New-chat setup orchestration: catalog loading, form state, ordered
 * application, workspace moves, and guarded sending.
 *
 * React-free. The overlay renders `controller.store`; the wrapper in
 * client-main decides when to call `open`. Every asynchronous step re-checks
 * the epoch, so navigation, cancellation, plugin unload, or a degraded overlay
 * can never send a message after the fact.
 */
import { createStore } from './store.js';
import { buildModelTree, initialExpanded, selectionForPick } from './tree.js';
import {
  workspaceOf, buildWorkspaceOptions, buildPresetOptions, defaultPreset,
  buildPermissionOptions, defaultPermission, readCodingTools,
  changedFields, riskOf, messagePreview,
} from './fields.js';
import {
  modelChanged, movePreconditions, canSend, sendLabelKey,
} from './apply.js';
import { draftPlan } from './carry.js';

const VERSION = '1.0.1';
const UPLOAD_TIMEOUT_MS = 60000;
const MOVE_SETTLE_MS = 300;
const SAME_SETTLE_MS = 100;

function emptyCurrent() {
  return { workspaceId: null, preset: null, permission: null, provider: null, model: null, reasoningEffort: null };
}

function emptyErrors() {
  return { workspaces: null, presets: null, permissions: null, models: null };
}

function emptyDispatcherRecord() {
  return {
    toolsMask: { enabled: false, allowed: [] },
    subagent: null,
    guidance: false,
    webSearchReminder: false,
  };
}

function copyDispatcherRecord(record) {
  const source = record && typeof record === 'object' ? record : emptyDispatcherRecord();
  const mask = source.toolsMask && typeof source.toolsMask === 'object' ? source.toolsMask : {};
  return {
    toolsMask: {
      enabled: mask.enabled === true,
      allowed: Array.isArray(mask.allowed)
        ? [...new Set(mask.allowed.filter(name => typeof name === 'string' && name !== ''))]
        : [],
    },
    subagent: source.subagent && typeof source.subagent.provider === 'string' &&
      typeof source.subagent.model === 'string' && source.subagent.provider !== '' && source.subagent.model !== ''
      ? {
          provider: source.subagent.provider,
          model: source.subagent.model,
          ...(typeof source.subagent.reasoningEffort === 'string' && source.subagent.reasoningEffort !== ''
            ? { reasoningEffort: source.subagent.reasoningEffort }
            : {}),
        }
      : null,
    guidance: source.guidance === true,
    webSearchReminder: source.webSearchReminder === true,
  };
}

function emptyDispatcher() {
  return {
    loading: false,
    loaded: false,
    error: null,
    saving: false,
    message: null,
    revision: 0,
    presetsRevision: 0,
    storageReady: true,
    record: emptyDispatcherRecord(),
    currentRecord: null,
    dirty: false,
    tools: [],
    presets: [],
    selectedPresetId: '',
    subagentRoutes: { available: false, reason: null, routes: [] },
    subagentRouteCapable: false,
    subagentEffortUnavailable: null,
    agentTeam: { available: false, enabled: false, reason: null },
    agentTeamWanted: false,
    agentTeamDirty: false,
    toolFilter: '',
    presetName: '',
    presetBusy: false,
  };
}

function dispatcherFromSnapshot(snapshot, previous) {
  const record = snapshot.record ? copyDispatcherRecord(snapshot.record) : emptyDispatcherRecord();
  return {
    ...emptyDispatcher(),
    loading: false,
    loaded: true,
    error: null,
    revision: snapshot.revision,
    presetsRevision: snapshot.presetsRevision,
    storageReady: snapshot.storageReady === true,
    record,
    currentRecord: snapshot.record ? copyDispatcherRecord(snapshot.record) : null,
    dirty: false,
    tools: Array.isArray(snapshot.tools) ? snapshot.tools : [],
    presets: Array.isArray(snapshot.presets) ? snapshot.presets : [],
    selectedPresetId: previous?.selectedPresetId ?? '',
    subagentRoutes: snapshot.subagentRoutes && typeof snapshot.subagentRoutes === 'object'
      ? snapshot.subagentRoutes : { available: false, reason: null, routes: [] },
    subagentRouteCapable: snapshot.subagentRouteCapable === true,
    subagentEffortUnavailable: snapshot.subagentEffortUnavailable &&
      typeof snapshot.subagentEffortUnavailable === 'object'
      ? snapshot.subagentEffortUnavailable : null,
    agentTeam: snapshot.agentTeam && typeof snapshot.agentTeam === 'object'
      ? snapshot.agentTeam : { available: false, enabled: false, reason: null },
    agentTeamWanted: snapshot.agentTeam?.enabled === true,
    agentTeamDirty: false,
    toolFilter: previous?.toolFilter ?? '',
    presetName: previous?.presetName ?? '',
  };
}

function initialState() {
  return {
    open: false,
    modalMode: 'new',
    dispatcher: emptyDispatcher(),
    busy: false,
    stage: '',
    error: null,
    fatal: false,
    loading: false,
    connected: true,
    sessionId: '',
    sessionBlank: true,
    message: { text: '', attachments: 0 },
    workspaces: [],
    presets: [],
    permissions: [],
    current: emptyCurrent(),
    values: emptyCurrent(),
    tree: { providers: [], retained: false, current: null },
    selection: null,
    expanded: { providers: {}, models: {}, showAll: {} },
    filter: '',
    errors: emptyErrors(),
    changed: { workspace: false, preset: false, permission: false, model: false },
    risk: { required: false, kind: null, acknowledged: false },
    riskAckFor: null,
    canSend: false,
    sendLabel: 'send',
  };
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function copySelection(selection) {
  if (!selection || typeof selection.provider !== 'string' || typeof selection.model !== 'string') return null;
  return {
    provider: selection.provider,
    model: selection.model,
    ...selection.reasoningEffort == null ? {} : { reasoningEffort: selection.reasoningEffort },
  };
}

function selectionFromValues(values) {
  if (!values || typeof values.provider !== 'string' || typeof values.model !== 'string') return null;
  return {
    provider: values.provider,
    model: values.model,
    ...values.reasoningEffort == null ? {} : { reasoningEffort: values.reasoningEffort },
  };
}

/**
 * @param {object} deps
 * @param {object} deps.services - live DSH Client services.
 * @param {(key: string, params?: object) => string} deps.t - localized copy.
 * @param {(ms: number) => Promise<void>} [deps.wait] - settle helper (tests inject a no-op).
 * @param {number} [deps.uploadTimeoutMs] - bound for carrying draft attachments.
 */
export function createSetupController({ services, t, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), uploadTimeoutMs = UPLOAD_TIMEOUT_MS }) {
  const store = createStore(initialState());
  const confirmed = new Set();
  let epoch = 0;
  let active = null;
  let pendingCreated = null;
  let degraded = false;
  let moving = false;
  let connected = true;
  let last = null;

  function derive(next) {
    const changed = changedFields(next.values, next.current);
    const risk = riskOf(next.values, next.current);
    // A move re-applies the chosen permission to a fresh chat even when it
    // matches the old one, so a risky target always needs a fresh acknowledgement.
    const moveRisky = changed.workspace
      && (next.values.permission === 'danger-full-access' || next.values.permission === 'auto');
    const kind = risk.kind ?? (moveRisky ? (next.values.permission === 'auto' ? 'auto' : 'full') : null);
    const required = risk.required || moveRisky;
    next.changed = changed;
    next.risk = {
      required,
      kind,
      acknowledged: required && next.riskAckFor === next.values.permission,
    };
    next.canSend = canSend(next);
    next.sendLabel = sendLabelKey(next);
    return next;
  }

  function publish(patch) {
    store.update(prev => derive({ ...prev, ...patch }));
  }

  function resetState() {
    const next = derive(initialState());
    next.connected = connected;
    return next;
  }

  function close(focusShell) {
    epoch += 1;
    const act = active;
    active = null;
    pendingCreated = null;
    store.set(resetState());
    const target = focusShell ?? act?.shell;
    if (target) {
      try { target.focus(); } catch (_error) { /* focus is best-effort */ }
    }
  }

  function nextEpoch() {
    epoch += 1;
    return epoch;
  }

  function isBlank(binding) {
    return binding?.session?.getSnapshot?.()?.blank === true;
  }

  function isBlankSessionId(sessionId) {
    const summary = services.sessions.list.getSnapshot().byId[sessionId];
    if (summary !== undefined) return summary.blank === true;
    return isBlank(services.sessions.binding(sessionId));
  }

  function readSession(binding) {
    const snap = binding.session.getSnapshot();
    const summary = services.sessions.list.getSnapshot().byId[binding.sessionId];
    let preset;
    let permission;
    try { preset = binding.session.projections.faceOf('agentPreset').getSnapshot(); } catch (_error) { preset = undefined; }
    try { permission = binding.session.projections.faceOf('permissions').getSnapshot()?.currentValue; } catch (_error) { permission = undefined; }
    if (typeof preset !== 'string') preset = summary?.projectionValues?.agentPreset;
    const cwd = snap.cwd ?? summary?.cwd;
    const workspace = workspaceOf(services.workspaces.list.getSnapshot().items, binding.sessionId, cwd);
    return {
      snap,
      summary,
      preset: typeof preset === 'string' ? preset : null,
      permission: typeof permission === 'string' ? permission : null,
      workspaceId: workspace?.workspaceId ?? null,
    };
  }

  function readModel(directory) {
    return copySelection(directory?.store?.getSnapshot?.()?.current);
  }

  function currentFrom(info, model) {
    return {
      workspaceId: info.workspaceId,
      preset: info.preset,
      permission: info.permission,
      provider: model?.provider ?? null,
      model: model?.model ?? null,
      reasoningEffort: model?.reasoningEffort ?? null,
    };
  }

  async function loadPresets() {
    const remote = services.remote?.agentPresets;
    if (!remote || typeof remote.list !== 'function') return { ok: false, error: t('fieldUnavailable') };
    const result = await remote.list();
    if (!result || result.ok !== true) return { ok: false, error: result?.error?.message || t('fieldUnavailable') };
    return { ok: true, options: buildPresetOptions(result.value, readCodingTools(services.configForms)) };
  }

  async function loadPermissions() {
    const remote = services.remote?.permissionPresets;
    if (!remote || typeof remote.catalog !== 'function') return { ok: false, error: t('fieldUnavailable') };
    const result = await remote.catalog();
    if (!result || result.ok !== true) return { ok: false, error: result?.error?.message || t('fieldUnavailable') };
    return {
      ok: true,
      options: buildPermissionOptions(result.value),
      defaultPreset: result.value?.defaultPreset,
    };
  }

  async function loadModels(sessionId) {
    const resolver = services.modelDirectories;
    if (!resolver || typeof resolver.directoryFor !== 'function') return { ok: false, error: t('fieldUnavailable') };
    let directory;
    try {
      directory = resolver.directoryFor(sessionId);
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
    try {
      const state = await directory.load();
      return { ok: true, directory, state };
    } catch (error) {
      return { ok: false, directory, error: errorText(error) };
    }
  }

  async function loadDispatcherSnapshot(sessionId) {
    if (!services.dispatcher || typeof services.dispatcher.call !== 'function') {
      return { ok: false, error: t('fieldUnavailable') };
    }
    try {
      const snapshot = await services.dispatcher.call('get', sessionId);
      return { ok: true, snapshot };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  async function loadAll(e, preserveValues = false) {
    const act = active;
    if (!act || e !== epoch) return;
    const [presetsResult, permissionsResult, modelsResult] = await Promise.all([
      loadPresets().catch(error => ({ ok: false, error: errorText(error) })),
      loadPermissions().catch(error => ({ ok: false, error: errorText(error) })),
      loadModels(act.sessionId).catch(error => ({ ok: false, error: errorText(error) })),
    ]);
    if (e !== epoch || !active) return;
    const dispatcherResult = await loadDispatcherSnapshot(act.sessionId);
    if (e !== epoch || !active) return;
    const state = store.getSnapshot();
    const info = readSession(act.binding);
    const directory = modelsResult.directory;
    const model = readModel(directory) ?? copySelection(modelsResult.state?.current);
    const current = {
      workspaceId: info.workspaceId,
      preset: info.preset ?? (presetsResult.ok ? defaultPreset(presetsResult.options) : null),
      permission: info.permission ?? (permissionsResult.ok ? defaultPermission(permissionsResult.options, permissionsResult.defaultPreset) : null),
      provider: model?.provider ?? null,
      model: model?.model ?? null,
      reasoningEffort: model?.reasoningEffort ?? null,
    };
    const tree = buildModelTree(modelsResult.state?.groups ?? [], modelsResult.state?.failures ?? [], copySelection(current));
    const values = preserveValues
      ? {
          workspaceId: state.values.workspaceId ?? current.workspaceId,
          preset: state.values.preset ?? current.preset,
          permission: state.values.permission ?? current.permission,
          provider: state.values.provider ?? current.provider,
          model: state.values.model ?? current.model,
          reasoningEffort: state.values.provider === current.provider && state.values.model === current.model
            ? state.values.reasoningEffort
            : current.reasoningEffort,
        }
      : { ...current };
    const selection = copySelection(values) ?? copySelection(current);
    const expanded = initialExpanded(tree, selection);
    act.modelDirectory = directory;
    const draft = act.shell?.state?.getSnapshot?.();
    publish({
      loading: false,
      error: null,
      fatal: false,
      sessionId: act.sessionId,
      sessionBlank: info.snap.blank === true,
      workspaces: buildWorkspaceOptions(services.workspaces.list.getSnapshot().items),
      presets: presetsResult.ok ? presetsResult.options : [],
      permissions: permissionsResult.ok ? permissionsResult.options : [],
      current,
      values,
      tree,
      selection,
      expanded,
      errors: {
        workspaces: null,
        presets: presetsResult.ok ? null : presetsResult.error || t('fieldUnavailable'),
        permissions: permissionsResult.ok ? null : permissionsResult.error || t('fieldUnavailable'),
        models: modelsResult.ok ? null : modelsResult.error || t('fieldUnavailable'),
      },
      message: {
        text: messagePreview(draft?.draft ?? ''),
        attachments: Array.isArray(draft?.attachmentIds) ? draft.attachmentIds.length : 0,
      },
      dispatcher: dispatcherResult.ok
        ? dispatcherFromSnapshot(dispatcherResult.snapshot, state.dispatcher)
        : { ...emptyDispatcher(), loaded: true, error: dispatcherResult.error },
    });
  }

  function retry() {
    const state = store.getSnapshot();
    if (!state.open || state.busy || !active) return;
    const e = nextEpoch();
    publish({ loading: true, error: null, errors: emptyErrors() });
    return runLoad(e, true);
  }

  function runLoad(e, preserveValues = false) {
    return loadAll(e, preserveValues).catch((error) => {
      if (e === epoch) publish({ loading: false, error: errorText(error), fatal: true });
    });
  }

  function open({ binding, shell, mode, source }) {
    if (degraded) return;
    const state = store.getSnapshot();
    if (state.open || confirmed.has(binding.sessionId)) return;
    const snap = binding.session.getSnapshot();
    if (snap.subagent !== null || snap.blank !== true) return;
    if (!connected) return;
    const e = nextEpoch();
    active = { binding, shell, mode, source, sessionId: binding.sessionId, modelDirectory: undefined };
    const info = readSession(binding);
    const values = {
      workspaceId: info.workspaceId,
      preset: info.preset,
      permission: info.permission,
      provider: null,
      model: null,
      reasoningEffort: null,
    };
    const tree = buildModelTree([], [], null);
    const draft = shell.state.getSnapshot();
    const next = initialState();
    next.open = true;
    next.modalMode = 'new';
    next.loading = true;
    next.connected = connected;
    next.sessionId = binding.sessionId;
    next.sessionBlank = true;
    next.message = {
      text: messagePreview(draft.draft),
      attachments: Array.isArray(draft.attachmentIds) ? draft.attachmentIds.length : 0,
    };
    next.workspaces = buildWorkspaceOptions(services.workspaces.list.getSnapshot().items);
    next.current = { ...values };
    next.values = { ...values };
    next.tree = tree;
    next.expanded = initialExpanded(tree, null);
    store.set(derive(next));
    return runLoad(e);
  }

  function openExisting(binding) {
    if (degraded || !connected) return;
    const state = store.getSnapshot();
    if (state.open) return;
    const snap = binding.session.getSnapshot();
    if (snap.subagent !== null) return;
    const e = nextEpoch();
    active = { binding, shell: null, sessionId: binding.sessionId, modelDirectory: undefined, sessionMode: true };
    const next = initialState();
    next.open = true;
    next.modalMode = 'session';
    next.loading = true;
    next.connected = connected;
    next.sessionId = binding.sessionId;
    next.sessionBlank = snap.blank === true;
    next.dispatcher.loading = true;
    store.set(derive(next));
    return runLoadSession(e);
  }

  function runLoadSession(e) {
    return loadSessionDispatcher(e).catch((error) => {
      if (e === epoch) {
        publish({
          loading: false,
          dispatcher: { ...emptyDispatcher(), loaded: true, error: errorText(error) },
        });
      }
    });
  }

  async function loadSessionDispatcher(e) {
    const act = active;
    if (!act || e !== epoch) return;
    const result = await loadDispatcherSnapshot(act.sessionId);
    if (e !== epoch || !active) return;
    publish({
      loading: false,
      dispatcher: result.ok
        ? dispatcherFromSnapshot(result.snapshot, store.getSnapshot().dispatcher)
        : { ...emptyDispatcher(), loaded: true, error: result.error },
    });
  }

  function setField(name, value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    if (name !== 'workspaceId' && name !== 'preset' && name !== 'permission') return;
    const nextValue = value == null || value === '' ? null : value;
    const patch = { values: { ...state.values, [name]: nextValue }, error: null };
    if (name === 'permission') patch.riskAckFor = null;
    publish(patch);
  }

  function expandFor(tree, expanded, selection) {
    if (!selection) return expanded;
    const provider = tree.providers.find(item => item.id === selection.provider)
      ?? tree.providers.find(item => item.retained);
    if (!provider) return expanded;
    const model = provider.models.find(item => item.id === selection.model)
      ?? (provider.retained ? provider.models[0] : undefined);
    const providers = { ...expanded.providers, [provider.key]: true };
    const models = { ...expanded.models };
    if (model && model.efforts.length > 0) models[model.key] = true;
    return { ...expanded, providers, models };
  }

  function pickRow(row) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || !row) return;
    if (row.kind === 'provider') { toggleRow(row); return; }
    if (row.kind === 'more') { showAll(row); return; }
    if (row.kind !== 'model' && row.kind !== 'effort') return;
    const selection = copySelection(selectionForPick(row, state.tree));
    if (!selection) return;
    const values = {
      ...state.values,
      provider: selection.provider,
      model: selection.model,
      reasoningEffort: selection.reasoningEffort ?? null,
    };
    publish({ selection, values, expanded: expandFor(state.tree, state.expanded, selection), error: null });
  }

  function toggleRow(row) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || !row) return;
    if (row.kind === 'provider') {
      const providers = { ...state.expanded.providers };
      if (providers[row.key]) delete providers[row.key];
      else providers[row.key] = true;
      publish({ expanded: { ...state.expanded, providers } });
    } else if (row.kind === 'model') {
      const models = { ...state.expanded.models };
      if (models[row.key]) delete models[row.key];
      else models[row.key] = true;
      publish({ expanded: { ...state.expanded, models } });
    }
  }

  function showAll(row) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    const show = { ...state.expanded.showAll, ['p:' + row.providerId]: true };
    publish({ expanded: { ...state.expanded, showAll: show } });
  }

  function setFilter(text) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    const next = typeof text === 'string' ? text : '';
    const expanded = state.filter.trim() !== '' && next.trim() === ''
      ? initialExpanded(state.tree, state.selection)
      : state.expanded;
    publish({ filter: next, expanded });
  }

  function collapseAll() {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    publish({ filter: '', expanded: { providers: {}, models: {}, showAll: {} } });
  }

  function ack(value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    publish({ riskAckFor: value === true ? state.values.permission : null });
  }

  async function selectPreset(sessionId, preset) {
    const remote = services.remote?.agentPresets;
    if (!remote || typeof remote.select !== 'function') throw new Error(t('fieldUnavailable'));
    const result = await remote.select(sessionId, preset);
    if (!result || result.ok !== true) throw new Error(result?.error?.message || t('fieldUnavailable'));
    if (typeof result.value === 'string' && result.value !== preset) {
      throw new Error(`agent preset "${result.value}" instead of "${preset}"`);
    }
  }

  async function settlePreset(binding, wanted, e, delay, rounds) {
    if (typeof wanted !== 'string' || wanted === '') return;
    for (let round = 0; round < rounds; round += 1) {
      await wait(delay);
      if (e !== epoch) return;
      const current = readSession(binding).preset;
      if (current === wanted) return;
      // An unavailable projection may only mean the history is still opening;
      // keep the settle window instead of accepting the first null.
      if (current == null) continue;
      await selectPreset(binding.sessionId, wanted);
      if (e !== epoch) return;
    }
    const current = readSession(binding).preset;
    if (current != null && current !== wanted) {
      throw new Error(`agent preset "${current}" instead of "${wanted}"`);
    }
  }

  async function commandPermission(binding, preset) {
    if (typeof preset !== 'string' || preset === '') throw new Error(t('fieldUnavailable'));
    const result = await binding.session.command('/permission ' + preset);
    if (!result || result.ok !== true) throw new Error(result?.error?.message || t('fieldUnavailable'));
    if (result.value && result.value.matched !== true) throw new Error('permission command is not available');
  }

  async function selectModelOn(sessionId, directory, selection) {
    if (!selection) throw new Error(t('fieldUnavailable'));
    const dir = directory ?? services.modelDirectories?.directoryFor?.(sessionId);
    if (!dir || typeof dir.select !== 'function') throw new Error(t('fieldUnavailable'));
    const result = await dir.select(selection);
    if (!result || result.ok !== true) throw new Error(result?.error?.message || t('fieldUnavailable'));
    return dir;
  }

  async function waitForUploads(ids, e) {
    const uploads = services.conversation?.fileUploads;
    if (!uploads || typeof uploads.subscribe !== 'function' || ids.length === 0) return;
    const statusOf = (snapshot) => {
      let pending = false;
      for (const id of ids) {
        const item = snapshot?.[id];
        if (item === undefined) { pending = true; continue; }
        if (item.status === 'error') return 'error';
        if (item.status !== 'ready') pending = true;
      }
      return pending ? 'pending' : 'ready';
    };
    const initial = statusOf(uploads.getSnapshot());
    if (initial === 'ready') return;
    if (initial === 'error') throw new Error(t('fieldUnavailable'));
    await new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        fn(value);
      };
      const off = uploads.subscribe(() => {
        const status = statusOf(uploads.getSnapshot());
        if (status === 'ready') finish(resolve);
        else if (status === 'error') finish(reject, new Error(t('fieldUnavailable')));
      });
      timer = setTimeout(() => finish(reject, new Error(t('fieldUnavailable'))), uploadTimeoutMs);
      if (e !== epoch) finish(reject, new Error('aborted'));
    });
  }

  function rollbackMove(act, newShell, ids) {
    try { newShell.setDraft(''); } catch (_error) { /* best-effort */ }
    for (const id of ids) {
      try { newShell.removeAttachment(id); } catch (_error) { /* best-effort */ }
    }
    if (ids.length > 0) {
      try { services.conversation.rebindDraftFiles(act.sessionId, ids, true); } catch (_error) { /* best-effort */ }
    }
  }

  async function step(kind, run) {
    try {
      return await run();
    } catch (error) {
      throw new Error(t(kind + 'Failed') + ': ' + errorText(error));
    }
  }

  function updateDispatcher(patch) {
    const state = store.getSnapshot();
    publish({ dispatcher: { ...state.dispatcher, ...patch } });
  }

  function setToolFilter(text) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    updateDispatcher({ toolFilter: typeof text === 'string' ? text : '' });
  }

  function setToolsMaskEnabled(value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving) return;
    const d = state.dispatcher;
    updateDispatcher({
      record: { ...d.record, toolsMask: { ...d.record.toolsMask, enabled: value === true } },
      dirty: true,
      message: null,
    });
  }

  function toggleTool(name) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving || typeof name !== 'string' || name === '') return;
    const d = state.dispatcher;
    const allowed = new Set(d.record.toolsMask.allowed);
    if (allowed.has(name)) allowed.delete(name);
    else allowed.add(name);
    updateDispatcher({
      record: { ...d.record, toolsMask: { ...d.record.toolsMask, allowed: [...allowed].sort() } },
      dirty: true,
      message: null,
    });
  }

  function setPresetSelection(id) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    updateDispatcher({ selectedPresetId: typeof id === 'string' ? id : '', message: null });
  }

  function applyPreset(id) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving) return;
    const d = state.dispatcher;
    const preset = d.presets.find(item => item && item.id === id);
    if (!preset) return;
    updateDispatcher({
      record: {
        ...d.record,
        toolsMask: { enabled: true, allowed: [...new Set(preset.tools ?? [])] },
        guidance: preset.guidance === true,
        webSearchReminder: preset.webSearchReminder === true,
      },
      selectedPresetId: id,
      dirty: true,
      message: null,
    });
  }

  function setPresetName(text) {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    updateDispatcher({ presetName: typeof text === 'string' ? text : '', message: null });
  }

  function setSubagentRoute(provider, model, reasoningEffort) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving) return;
    const d = state.dispatcher;
    const nextProvider = typeof provider === 'string' ? provider.trim() : '';
    const nextModel = typeof model === 'string' ? model.trim() : '';
    const next = nextProvider && nextModel
      ? {
          provider: nextProvider,
          model: nextModel,
          ...(typeof reasoningEffort === 'string' && reasoningEffort.trim() !== ''
            ? { reasoningEffort: reasoningEffort.trim() }
            : {}),
        }
      : null;
    updateDispatcher({
      record: { ...d.record, subagent: next },
      dirty: true,
      message: null,
    });
  }

  function setGuidance(value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving) return;
    const d = state.dispatcher;
    updateDispatcher({ record: { ...d.record, guidance: value === true }, dirty: true, message: null });
  }

  function setWebSearchReminder(value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving) return;
    const d = state.dispatcher;
    updateDispatcher({
      record: { ...d.record, webSearchReminder: value === true },
      dirty: true,
      message: null,
    });
  }

  function setAgentTeam(value) {
    const state = store.getSnapshot();
    if (!state.open || state.busy || state.dispatcher.saving || state.dispatcher.agentTeam?.available !== true) return;
    const d = state.dispatcher;
    const wanted = value === true;
    updateDispatcher({
      agentTeamWanted: wanted,
      agentTeamDirty: wanted !== (d.agentTeam?.enabled === true),
      message: null,
    });
  }

  async function savePreset() {
    const state = store.getSnapshot();
    const act = active;
    if (!state.open || state.busy || !act || state.dispatcher.saving) return;
    const d = state.dispatcher;
    const name = d.presetName.trim();
    if (name === '') {
      updateDispatcher({ message: t('presetNameRequired') });
      return;
    }
    if (!services.dispatcher) {
      updateDispatcher({ message: t('fieldUnavailable') });
      return;
    }
    updateDispatcher({ saving: true, message: null });
    try {
      const snapshot = await services.dispatcher.call(
        'savePreset', act.sessionId,
        {
          name,
          tools: d.record.toolsMask.allowed,
          guidance: d.record.guidance === true,
          webSearchReminder: d.record.webSearchReminder === true,
        },
        d.presetsRevision,
      );
      const next = store.getSnapshot().dispatcher;
      const saved = (snapshot.presets ?? []).find(item => item && item.builtin !== true &&
        typeof item.name === 'string' && item.name.toLowerCase() === name.toLowerCase());
      publish({
        dispatcher: {
          ...next,
          saving: false,
          presets: snapshot.presets ?? next.presets,
          presetsRevision: snapshot.presetsRevision ?? next.presetsRevision,
          storageReady: snapshot.storageReady === true,
          selectedPresetId: saved?.id ?? next.selectedPresetId,
          presetName: '',
          message: t('presetSaved'),
        },
      });
    } catch (error) {
      if (store.getSnapshot().open) updateDispatcher({ saving: false, message: errorText(error) });
    }
  }

  async function deletePreset() {
    const state = store.getSnapshot();
    const act = active;
    if (!state.open || state.busy || !act || state.dispatcher.saving) return;
    const d = state.dispatcher;
    const preset = d.presets.find(item => item && item.id === d.selectedPresetId);
    if (!preset || preset.builtin === true) return;
    if (!services.dispatcher) {
      updateDispatcher({ message: t('fieldUnavailable') });
      return;
    }
    updateDispatcher({ saving: true, message: null });
    try {
      const snapshot = await services.dispatcher.call(
        'deletePreset', act.sessionId, preset.id, d.presetsRevision,
      );
      const next = store.getSnapshot().dispatcher;
      publish({
        dispatcher: {
          ...next,
          saving: false,
          presets: snapshot.presets ?? next.presets,
          presetsRevision: snapshot.presetsRevision ?? next.presetsRevision,
          storageReady: snapshot.storageReady === true,
          selectedPresetId: next.selectedPresetId === preset.id ? '' : next.selectedPresetId,
          message: t('presetDeleted'),
        },
      });
    } catch (error) {
      if (store.getSnapshot().open) updateDispatcher({ saving: false, message: errorText(error) });
    }
  }

  async function persistDispatcherTo(sessionId, state, e, { targetChanged = false } = {}) {
    const d = state.dispatcher;
    if (!services.dispatcher) {
      if (d.dirty || d.agentTeamDirty) throw new Error(t('fieldUnavailable'));
      return;
    }
    if (!d.loaded) {
      if (d.dirty || d.agentTeamDirty) throw new Error(d.error || t('fieldUnavailable'));
      return;
    }
    if (e !== epoch) throw new Error('aborted');
    let snapshot = null;
    let revision = d.revision;
    let teamAvailable = d.agentTeam?.available === true;
    let teamCurrent = d.agentTeam?.enabled === true;
    let dirty = d.dirty;
    let teamDirty = d.agentTeamDirty;
    const teamWanted = d.agentTeamWanted;
    if (targetChanged) {
      snapshot = await services.dispatcher.call('get', sessionId);
      if (e !== epoch) throw new Error('aborted');
      revision = snapshot.revision;
      teamAvailable = snapshot.agentTeam?.available === true;
      teamCurrent = snapshot.agentTeam?.enabled === true;
      teamDirty = teamWanted !== teamCurrent;
    }
    let current = store.getSnapshot().dispatcher;
    if (dirty) {
      const nextSnapshot = await services.dispatcher.call('set', sessionId, {
        toolsMask: d.record.toolsMask,
        subagent: d.record.subagent,
        guidance: d.record.guidance,
        webSearchReminder: d.record.webSearchReminder,
      }, revision);
      if (e !== epoch) throw new Error('aborted');
      snapshot = nextSnapshot;
      current = store.getSnapshot().dispatcher;
      const savedRecord = nextSnapshot.record ? copyDispatcherRecord(nextSnapshot.record) : copyDispatcherRecord(d.record);
      publish({
        dispatcher: {
          ...current,
          revision: nextSnapshot.revision,
          presetsRevision: nextSnapshot.presetsRevision,
          storageReady: nextSnapshot.storageReady === true,
          presets: nextSnapshot.presets ?? current.presets,
          record: savedRecord,
          currentRecord: nextSnapshot.record ? copyDispatcherRecord(nextSnapshot.record) : null,
          dirty: false,
          error: null,
        },
      });
    }
    if (teamDirty) {
      if (!teamAvailable) throw new Error(t('teamUnavailable'));
      if (e !== epoch) throw new Error('aborted');
      const result = await services.dispatcher.call('setAgentTeam', sessionId, teamWanted);
      if (e !== epoch) throw new Error('aborted');
      const team = result?.agentTeam ?? { available: true, enabled: teamWanted };
      current = store.getSnapshot().dispatcher;
      publish({
        dispatcher: {
          ...current,
          agentTeam: { available: true, enabled: team.enabled === true, reason: null },
          agentTeamWanted: teamWanted,
          agentTeamDirty: false,
        },
      });
    } else if (targetChanged && snapshot) {
      current = store.getSnapshot().dispatcher;
      publish({
        dispatcher: {
          ...current,
          revision: snapshot.revision,
          presetsRevision: snapshot.presetsRevision,
          storageReady: snapshot.storageReady === true,
          presets: snapshot.presets ?? current.presets,
          agentTeam: snapshot.agentTeam ?? current.agentTeam,
          agentTeamWanted: snapshot.agentTeam?.enabled === true,
          agentTeamDirty: false,
        },
      });
    }
  }

  async function applySame(act, values, current, e) {
    let presetApplied = false;
    if (typeof values.preset === 'string' && values.preset !== current.preset) {
      publish({ stage: 'applying' });
      await step('preset', () => selectPreset(act.sessionId, values.preset));
      presetApplied = true;
      await step('preset', () => settlePreset(act.binding, values.preset, e, SAME_SETTLE_MS, 2));
    }
    if (e !== epoch) return;
    const info = readSession(act.binding);
    publish({ stage: 'applying' });
    if (typeof values.permission === 'string' && (presetApplied || values.permission !== info.permission)) {
      await step('permission', () => commandPermission(act.binding, values.permission));
    }
    if (e !== epoch) return;
    const model = readModel(act.modelDirectory);
    if (values.provider != null && values.model != null && (presetApplied || modelChanged(values, model))) {
      const directory = await step('model', () => selectModelOn(act.sessionId, act.modelDirectory, selectionFromValues(values)));
      act.modelDirectory = directory;
    }
    if (e !== epoch) return;
    publish({ stage: 'applying' });
    await step('dispatcher', () => persistDispatcherTo(act.sessionId, store.getSnapshot(), e, { targetChanged: false }));
    if (e !== epoch) return;
    if (!isBlank(act.binding)) { notifyStarted(act); return; }
    const applied = {
      preset: values.preset,
      permission: values.permission,
      provider: values.provider,
      model: values.model,
      reasoningEffort: values.reasoningEffort,
    };
    const changed = store.getSnapshot().changed;
    confirmed.add(act.sessionId);
    close(act.shell);
    try {
      act.shell.submit(act.mode, act.source);
      last = { at: Date.now(), outcome: 'sent', changed, applied };
    } catch (error) {
      last = { at: Date.now(), outcome: 'error', code: errorText(error), changed, applied };
      try { act.shell.notify('error', errorText(error)); } catch (_error) { /* native handling */ }
    }
  }

  async function applyMove(act, values, snapshot, e) {
    const target = values.workspaceId;
    let created = pendingCreated && pendingCreated.workspaceId === target ? pendingCreated.sessionId : null;
    if (created && !isBlankSessionId(created)) created = null;
    if (!created) {
      publish({ stage: 'preparing' });
      created = await step('move', () => services.sessions.create({ workspaceId: target, agentPreset: values.preset }));
      pendingCreated = { sessionId: created, workspaceId: target };
    }
    if (e !== epoch) return;
    const ref = services.sessions.retain(created, { source: 'newChatSetup' });
    let newShell;
    let touched = false;
    let committed = false;
    try {
      const binding = ref.binding;
      newShell = services.conversation.input.for(binding.ctx);
      publish({ stage: 'applying' });
      await step('preset', () => settlePreset(binding, values.preset, e, MOVE_SETTLE_MS, 3));
      if (e !== epoch) return;
      await step('permission', () => commandPermission(binding, values.permission));
      if (e !== epoch) return;
      await step('model', () => selectModelOn(created, services.modelDirectories?.directoryFor?.(created), selectionFromValues(values)));
      if (e !== epoch) return;
      publish({ stage: 'applying' });
      await step('dispatcher', () => persistDispatcherTo(created, store.getSnapshot(), e, { targetChanged: true }));
      if (e !== epoch) return;
      newShell.setDraft(snapshot.snapshot);
      touched = true;
      const ids = snapshot.attachmentIds;
      if (ids.length > 0) {
        if (!newShell.addAttachments(ids)) throw new Error(t('fieldUnavailable'));
        services.conversation.rebindDraftFiles(created, ids, true);
        publish({ stage: 'uploading' });
        await step('upload', () => waitForUploads(ids, e));
        if (e !== epoch) throw new Error('aborted');
      }
      moving = true;
      services.uiWorkspace.openSession(created);
      committed = true;
      try {
        act.shell.setDraft('');
        for (const id of ids) act.shell.removeAttachment(id);
      } catch (_error) {
        try { newShell.notify('info', t('oldDraftKept')); } catch (_noticeError) { /* best-effort */ }
      }
      const applied = {
        preset: values.preset,
        permission: values.permission,
        provider: values.provider,
        model: values.model,
        reasoningEffort: values.reasoningEffort,
        workspaceId: target,
      };
      const changed = store.getSnapshot().changed;
      confirmed.add(created);
      close(newShell);
      try {
        newShell.submit(act.mode, act.source);
        last = { at: Date.now(), outcome: 'sent', changed, applied, moved: true };
      } catch (error) {
        last = { at: Date.now(), outcome: 'error', code: errorText(error), changed, applied, moved: true };
        try { newShell.notify('error', errorText(error)); } catch (_error) { /* native handling */ }
      }
    } catch (error) {
      if (touched && !committed && newShell) rollbackMove(act, newShell, snapshot.attachmentIds);
      throw error;
    } finally {
      moving = false;
      ref.release();
    }
  }

  function notifyStarted(act) {
    last = { at: Date.now(), outcome: 'sessionStarted' };
    try { act.shell.notify('info', t('sessionStarted')); } catch (_error) { /* notice is best-effort */ }
    close(act.shell);
  }

  async function confirm() {
    const state = store.getSnapshot();
    if (!state.open || state.busy || !state.canSend) return;
    const act = active;
    if (!act) return;
    const e = epoch;
    const values = { ...state.values };
    const current = { ...state.current };
    const snapshot = draftPlan(act.shell);
    publish({ busy: true, stage: 'preparing', error: null });
    try {
      if (!connected) throw new Error(t('notConnected'));
      if (!isBlank(act.binding)) { notifyStarted(act); return; }
      const move = movePreconditions(values, current);
      if (!move.ok) throw new Error(t('invalid'));
      if (move.move) await applyMove(act, values, snapshot, e);
      else await applySame(act, values, current, e);
    } catch (error) {
      if (e !== epoch) return;
      last = { at: Date.now(), outcome: 'error', code: errorText(error), changed: store.getSnapshot().changed };
      publish({ busy: false, stage: '', error: errorText(error) });
      try { await refreshCurrent(act, e); } catch (_refreshError) { /* the apply error is already shown */ }
    }
  }

  async function saveSession() {
    const state = store.getSnapshot();
    const act = active;
    if (!state.open || state.modalMode !== 'session' || state.busy || !act) return;
    const e = epoch;
    publish({ busy: true, stage: 'applying', error: null });
    try {
      if (!connected) throw new Error(t('notConnected'));
      await persistDispatcherTo(act.sessionId, state, e, { targetChanged: false });
      if (e !== epoch) return;
      last = { at: Date.now(), outcome: 'saved' };
      close();
    } catch (error) {
      if (e !== epoch) return;
      last = { at: Date.now(), outcome: 'error', code: errorText(error) };
      publish({ busy: false, stage: '', error: errorText(error) });
      try { await loadSessionDispatcher(e); } catch (_refreshError) { /* keep the apply error */ }
    }
  }

  async function summaryFor(sessionId) {
    if (!services.dispatcher || typeof services.dispatcher.call !== 'function') return null;
    try {
      const snapshot = await services.dispatcher.call('get', sessionId);
      const record = snapshot.record;
      return {
        sessionId,
        toolsMaskEnabled: record?.toolsMask?.enabled === true,
        toolCount: Array.isArray(record?.toolsMask?.allowed) ? record.toolsMask.allowed.length : 0,
        subagent: record?.subagent ?? null,
        agentTeamEnabled: snapshot.agentTeam?.enabled === true,
        storageReady: snapshot.storageReady === true,
      };
    } catch (_error) {
      return null;
    }
  }

  async function refreshCurrent(act, e) {
    if (e !== epoch || !active) return;
    try {
      const info = readSession(act.binding);
      const model = readModel(act.modelDirectory);
      publish({ current: currentFrom(info, model), sessionBlank: info.snap.blank === true });
    } catch (_error) { /* a disposed session keeps the last known values */ }
  }

  function cancel() {
    const state = store.getSnapshot();
    if (!state.open || state.busy) return;
    last = { at: Date.now(), outcome: 'cancelled' };
    close();
  }

  function setConnected(value) {
    connected = value !== false;
    const state = store.getSnapshot();
    if (state.open) publish({ connected });
    else store.set({ ...state, connected });
  }

  function closeIfStale() {
    try {
      const state = store.getSnapshot();
      if (!state.open || moving || !active) return;
      const id = active.sessionId;
      const summary = services.sessions.list.getSnapshot().byId[id];
      const current = (summary?.retainedBy?.mainView ?? 0) > 0;
      if (active.sessionMode) {
        if (current) return;
      } else if (current && isBlank(active.binding)) return;
      epoch += 1;
      const act = active;
      active = null;
      pendingCreated = null;
      store.set(resetState());
      if (act?.shell) {
        try { act.shell.focus(); } catch (_error) { /* best-effort */ }
      }
    } catch (_error) {
      // A torn-down list or binding: close rather than leave a stale modal.
      epoch += 1;
      active = null;
      pendingCreated = null;
      store.set(resetState());
    }
  }

  function degrade() {
    const act = active;
    degraded = true;
    last = { at: Date.now(), outcome: 'degraded' };
    epoch += 1;
    active = null;
    pendingCreated = null;
    store.set(resetState());
    if (act?.shell) {
      try { act.shell.notify('error', t('degraded')); } catch (_error) { /* notice is best-effort */ }
    }
  }

  function dispose() {
    epoch += 1;
    active = null;
    pendingCreated = null;
    store.set(resetState());
  }

  function status() {
    const state = store.getSnapshot();
    return {
      version: VERSION,
      degraded,
      connected,
      open: state.open,
      busy: state.busy,
      stage: state.stage,
      fatal: state.fatal,
      last,
      modal: state.open ? {
        sessionId: state.sessionId,
        selection: state.selection,
        values: state.values,
        current: state.current,
        expandedProviders: Object.keys(state.expanded.providers),
        expandedModels: Object.keys(state.expanded.models),
        filter: state.filter,
        errors: state.errors,
        presets: state.presets.length,
        permissions: state.permissions.length,
        providers: state.tree.providers.length,
      } : null,
    };
  }

  const actions = {
    cancel,
    confirm,
    saveSession,
    retry,
    setField,
    pickRow,
    toggleRow,
    setFilter,
    collapseAll,
    ack,
    setToolFilter,
    setToolsMaskEnabled,
    toggleTool,
    setPresetSelection,
    applyPreset,
    setPresetName,
    savePreset,
    deletePreset,
    setSubagentRoute,
    setGuidance,
    setWebSearchReminder,
    setAgentTeam,
  };

  return {
    store,
    actions,
    open,
    openExisting,
    closeIfStale,
    setConnected,
    degrade,
    dispose,
    status,
    summaryFor,
    isConfirmed: sessionId => confirmed.has(sessionId),
    isOpen: () => store.getSnapshot().open,
    isDegraded: () => degraded,
    isConnected: () => connected,
  };
}
