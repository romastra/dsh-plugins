// Pure planning / gating helpers for applying dialog values to a session.

export function selectionOf(values) {
  if (!values || !values.provider || !values.model) return null;
  const selection = { provider: values.provider, model: values.model };
  if (values.reasoningEffort != null) selection.reasoningEffort = values.reasoningEffort;
  return selection;
}

export function sameSelection(a, b) {
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return (
    (a.provider ?? null) === (b.provider ?? null) &&
    (a.model ?? null) === (b.model ?? null) &&
    (a.reasoningEffort ?? null) === (b.reasoningEffort ?? null)
  );
}

export function modelChanged(values, current) {
  if (current == null) return true;
  const selection = selectionOf(values);
  if (!selection) return true;
  return !sameSelection(selection, current);
}

export function planSameSession({ values, current, presetApplied, permissionKnown, modelKnown }) {
  const v = values ?? {};
  const c = current ?? {};
  const didApplyPreset = Boolean(presetApplied);
  return {
    applyPreset: Boolean(v.preset != null && v.preset !== c.preset),
    applyPermission: Boolean(
      permissionKnown && v.permission != null && (didApplyPreset || v.permission !== c.permission),
    ),
    applyModel: Boolean(
      modelKnown &&
        v.provider != null &&
        v.model != null &&
        (didApplyPreset || modelChanged(v, c.model)),
    ),
  };
}

export function allKnownForMove(values) {
  const v = values ?? {};
  return (
    typeof v.preset === 'string' &&
    v.preset !== '' &&
    typeof v.permission === 'string' &&
    v.permission !== '' &&
    typeof v.provider === 'string' &&
    v.provider !== '' &&
    typeof v.model === 'string' &&
    v.model !== ''
  );
}

export function movePreconditions(values, current) {
  const v = values ?? {};
  const c = current ?? {};
  const move = v.workspaceId != null && v.workspaceId !== c.workspaceId;
  if (!move) return { move: false, ok: true };
  if (!allKnownForMove(v)) return { move: true, ok: false, reason: 'incomplete' };
  return { move: true, ok: true };
}

export function canSend(state) {
  const s = state ?? {};
  if (!s.open || s.busy || s.loading || !s.connected || !s.sessionBlank) return false;
  // A catastrophic catalog/state load failure must never silently send.
  if (s.fatal) return false;

  const risk = s.risk ?? {};
  if (risk.required && !risk.acknowledged) return false;

  const changed = s.changed ?? {};
  const errors = s.errors ?? {};
  if (changed.preset && errors.presets) return false;
  if (changed.permission && errors.permissions) return false;
  if (changed.model && errors.models) return false;
  if (changed.workspace && (errors.workspaces || !allKnownForMove(s.values))) return false;

  return true;
}

export function sendLabelKey(state) {
  return state?.changed?.workspace ? 'createAndSend' : 'send';
}
