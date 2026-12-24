// Pure helpers for workspace / preset / permission field values.

export const RISKY_PERMISSIONS = Object.freeze({ 'danger-full-access': 'full', auto: 'auto' });

export function baseName(path) {
  if (typeof path !== 'string' || path === '') return '';
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

// Normalization for workspace path comparison: unify separators,
// strip trailing separators and compare case-insensitively.
function normalizeWorkspacePath(value) {
  if (typeof value !== 'string') return null;
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function workspaceOf(items, sessionId, cwd) {
  if (!Array.isArray(items)) return undefined;

  if (sessionId != null) {
    for (const item of items) {
      if (item && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) {
        return item;
      }
    }
  }

  if (cwd != null) {
    for (const item of items) {
      if (item && item.path === cwd) return item;
    }

    const target = normalizeWorkspacePath(cwd);
    if (target) {
      for (const item of items) {
        if (item && normalizeWorkspacePath(item.path) === target) return item;
      }
    }
  }

  return undefined;
}

export function buildWorkspaceOptions(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item != null)
    .map((item) => ({
      id: item.workspaceId,
      title: item.title || baseName(item.path),
      path: item.path,
    }));
}

export function presetFallbackName(id) {
  switch (id) {
    case 'standard':
      return 'Standard mode';
    case 'ptc':
      return 'PTC mode';
    case 'minimal':
      return 'Minimal mode';
    case 'cordis':
      return 'Creator mode';
    case 'acp-adapter':
      return 'ACP';
    default:
      return id;
  }
}

export function buildPresetOptions(roster, codingToolsEnabled) {
  if (!roster || !Array.isArray(roster.presets)) return [];
  const options = [];
  for (const preset of roster.presets) {
    if (!preset || typeof preset.id !== 'string' || preset.id === '') continue;
    // Per spec: any defined `broken` value (even false) discards the preset.
    if (preset.broken !== undefined) continue;
    if (codingToolsEnabled === false && (preset.id === 'ptc' || preset.id === 'minimal')) continue;
    const option = {
      id: preset.id,
      name: preset.name || presetFallbackName(preset.id),
    };
    if (preset.description !== undefined) option.description = preset.description;
    option.isDefault = preset.isDefault === true;
    options.push(option);
  }
  return options;
}

export function defaultPreset(options) {
  if (!Array.isArray(options) || options.length === 0) return undefined;
  const preferred = options.find((option) => option && option.isDefault);
  if (preferred) return preferred.id;
  return options[0]?.id;
}

export function buildPermissionOptions(catalog) {
  if (!catalog || !Array.isArray(catalog.options)) return [];
  const options = [];
  for (const entry of catalog.options) {
    if (!entry || typeof entry.value !== 'string' || entry.value === '') continue;
    const option = {
      value: entry.value,
      name: entry.name || entry.value,
    };
    if (entry.description !== undefined) option.description = entry.description;
    option.risk = Object.prototype.hasOwnProperty.call(RISKY_PERMISSIONS, entry.value)
      ? RISKY_PERMISSIONS[entry.value]
      : null;
    options.push(option);
  }
  return options;
}

export function defaultPermission(options, catalogDefault) {
  if (!Array.isArray(options) || options.length === 0) return undefined;
  if (
    catalogDefault != null &&
    options.some((option) => option && option.value === catalogDefault)
  ) {
    return catalogDefault;
  }
  return options[0]?.value;
}

export function permissionLabelKey(value) {
  switch (value) {
    case 'read-only':
      return 'permissionReadOnly';
    case 'workspace-write':
      return 'permissionWorkspaceWrite';
    case 'danger-full-access':
      return 'permissionFullAccess';
    case 'auto':
      return 'permissionAuto';
    default:
      return undefined;
  }
}

/** Host `settings.agentPreset` keys for the built-in agent presets. */
export const PRESET_LABEL_KEYS = Object.freeze({
  standard: 'presetStandardName',
  ptc: 'presetPtcName',
  minimal: 'presetMinimalName',
  cordis: 'presetCordisName',
});

/** Host `permission.access` keys for the built-in permission presets. */
export const PERMISSION_ACCESS_LABEL_KEYS = Object.freeze({
  'read-only': 'preset.readOnly',
  'workspace-write': 'preset.workspaceWrite',
  'danger-full-access': 'preset.fullAccess',
  auto: 'auto.label',
});

export function presetLabelKey(id) {
  return Object.prototype.hasOwnProperty.call(PRESET_LABEL_KEYS, id)
    ? PRESET_LABEL_KEYS[id]
    : undefined;
}

export function permissionAccessLabelKey(value) {
  return Object.prototype.hasOwnProperty.call(PERMISSION_ACCESS_LABEL_KEYS, value)
    ? PERMISSION_ACCESS_LABEL_KEYS[value]
    : undefined;
}

export function readCodingTools(configForms) {
  try {
    const form = configForms.get('ui-settings');
    const enabled = form.getSnapshot().value.enabled;
    return typeof enabled === 'boolean' ? enabled : undefined;
  } catch {
    return undefined;
  }
}

export function changedFields(values, current) {
  const v = values ?? {};
  const c = current ?? {};
  return {
    workspace: v.workspaceId != null && v.workspaceId !== c.workspaceId,
    preset: v.preset != null && v.preset !== c.preset,
    permission: v.permission != null && v.permission !== c.permission,
    model:
      v.provider != null &&
      v.model != null &&
      (v.provider !== c.provider ||
        v.model !== c.model ||
        (v.reasoningEffort ?? null) !== (c.reasoningEffort ?? null)),
  };
}

export function riskOf(values, current) {
  const permission = values?.permission;
  const risky =
    permission != null &&
    Object.prototype.hasOwnProperty.call(RISKY_PERMISSIONS, permission)
      ? RISKY_PERMISSIONS[permission]
      : undefined;
  return {
    required: risky != null && permission !== current?.permission,
    kind: risky ?? null,
  };
}

export function messagePreview(text) {
  if (typeof text !== 'string') return '';
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= 160) return collapsed;
  // Append the ellipsis after the first 160 characters.
  return collapsed.slice(0, 160) + '…';
}
