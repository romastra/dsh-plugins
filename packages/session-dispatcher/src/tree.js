// Provider -> model -> reasoning effort tree: building, visible rows, picking.

export function buildModelTree(groups, failures, current) {
  const providers = [];

  const groupList = Array.isArray(groups) ? groups : [];
  for (const group of groupList) {
    if (!group || typeof group.id !== 'string' || group.id === '') continue;

    const models = [];
    const modelList = Array.isArray(group.models) ? group.models : [];
    for (const model of modelList) {
      if (!model || typeof model.id !== 'string' || model.id === '') continue;

      const efforts = [];
      const rawEfforts =
        model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning.efforts : [];
      for (const raw of rawEfforts) {
        if (!raw || typeof raw.id !== 'string' || raw.id === '') continue;
        const effort = {
          key: `e:${group.id}/${model.id}/${raw.id}`,
          id: raw.id,
          name: raw.name || raw.id,
        };
        if (raw.description !== undefined) effort.description = raw.description;
        efforts.push(effort);
      }

      const defaultEffort =
        model.reasoning && typeof model.reasoning.defaultEffort === 'string'
          ? model.reasoning.defaultEffort
          : undefined;

      // Efforts without a string defaultEffort get a synthetic default row first.
      if (efforts.length > 0 && typeof defaultEffort !== 'string') {
        efforts.unshift({
          key: `e:${group.id}/${model.id}/__default`,
          id: '__default',
          name: null,
          default: true,
        });
      }

      const modelNode = {
        key: `m:${group.id}/${model.id}`,
        id: model.id,
        name: model.name || model.id,
        kind: 'model',
        efforts,
      };
      if (typeof defaultEffort === 'string') modelNode.defaultEffort = defaultEffort;
      models.push(modelNode);
    }

    providers.push({
      key: `p:${group.id}`,
      id: group.id,
      name: group.name || group.id,
      kind: 'provider',
      models,
    });
  }

  const failureList = Array.isArray(failures) ? failures : [];
  for (const failure of failureList) {
    if (!failure || typeof failure.id !== 'string' || failure.id === '') continue;
    if (providers.some((provider) => provider.id === failure.id)) continue;
    providers.push({
      key: `p:${failure.id}`,
      id: failure.id,
      name: failure.name || failure.id,
      kind: 'provider',
      models: [],
      failure: typeof failure.message === 'string' ? failure.message : '',
    });
  }

  const cur = current ?? null;
  let retained = false;
  if (
    cur &&
    typeof cur.provider === 'string' &&
    cur.provider !== '' &&
    typeof cur.model === 'string' &&
    cur.model !== ''
  ) {
    const found = providers.some(
      (provider) =>
        provider.id === cur.provider &&
        provider.models.some((model) => model.id === cur.model),
    );
    if (!found) {
      retained = true;
      providers.unshift({
        key: 'p:__current',
        id: '__current',
        name: cur.provider,
        kind: 'provider',
        retained: true,
        models: [
          {
            key: 'm:__current',
            id: '__current',
            name: cur.model,
            kind: 'model',
            retained: true,
            efforts: cur.reasoningEffort
              ? [{ key: 'e:__current', id: cur.reasoningEffort, name: cur.reasoningEffort }]
              : [],
            defaultEffort: undefined,
          },
        ],
      });
    }
  }

  return { providers, retained, current: cur };
}

export function initialExpanded(tree, selection) {
  const expanded = { providers: {}, models: {}, showAll: {} };
  if (!tree || !Array.isArray(tree.providers) || !selection) return expanded;

  let provider = tree.providers.find((entry) => entry && entry.id === selection.provider);
  let model = provider
    ? (Array.isArray(provider.models) ? provider.models : []).find((entry) => entry && entry.id === selection.model)
    : undefined;
  // A provider that survived while its model was dropped keeps the current
  // pair only in the retained synthetic branch; that branch is the selection.
  if (!provider || !model) {
    const retained = tree.providers.find((entry) => entry && entry.key === 'p:__current');
    if (retained) {
      provider = retained;
      model = (Array.isArray(retained.models) ? retained.models : [])[0];
    }
  }
  if (!provider) return expanded;

  expanded.providers[provider.key] = true;
  if (model && Array.isArray(model.efforts) && model.efforts.length > 0) {
    expanded.models[model.key] = true;
  }
  return expanded;
}

export function visibleRows(tree, expanded, filter, selection, limit = 250) {
  const rows = [];
  if (!tree || !Array.isArray(tree.providers)) return rows;

  const providerExpandedMap = expanded?.providers ?? {};
  const modelExpandedMap = expanded?.models ?? {};
  const showAllMap = expanded?.showAll ?? {};
  const lim = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 250;
  const query = typeof filter === 'string' ? filter.trim().toLowerCase() : '';
  const hasFilter = query.length > 0;
  const cur = tree.current ?? null;

  const isRetainedProvider = (provider) =>
    provider.retained === true || provider.key === 'p:__current';

  function providerSelected(provider) {
    if (!selection) return false;
    if (isRetainedProvider(provider)) {
      return (
        (cur != null && selection.provider === cur.provider) ||
        selection.provider === provider.id
      );
    }
    return selection.provider === provider.id;
  }

  function modelSelected(provider, model) {
    if (!selection) return false;
    if (isRetainedProvider(provider) || model.retained === true) {
      return (
        (cur != null && selection.provider === cur.provider && selection.model === cur.model) ||
        (selection.provider === provider.id && selection.model === model.id)
      );
    }
    return selection.provider === provider.id && selection.model === model.id;
  }

  function effectiveEffort(model) {
    if (!selection) return null;
    if (selection.reasoningEffort != null) return selection.reasoningEffort;
    if (model.defaultEffort != null) return model.defaultEffort;
    const efforts = Array.isArray(model.efforts) ? model.efforts : [];
    if (efforts.some((effort) => effort && effort.id === '__default')) return '__default';
    return null;
  }

  function effortSelected(provider, model, effort) {
    if (!modelSelected(provider, model)) return false;
    const effective = effectiveEffort(model);
    return effective != null && effective === effort.id;
  }

  for (const provider of tree.providers) {
    if (!provider) continue;
    const isFailure = provider.failure !== undefined;
    const allModels = Array.isArray(provider.models) ? provider.models : [];

    let shownModels = allModels;
    let isExpanded;
    if (!hasFilter) {
      isExpanded = Boolean(providerExpandedMap[provider.key]);
    } else {
      const providerName = typeof provider.name === 'string' ? provider.name.toLowerCase() : '';
      const providerMatches = providerName.includes(query);
      if (isFailure) {
        if (!providerMatches) continue;
        shownModels = [];
      } else if (providerMatches) {
        shownModels = allModels;
      } else {
        shownModels = allModels.filter(
          (model) => model && typeof model.name === 'string' && model.name.toLowerCase().includes(query),
        );
        if (shownModels.length === 0) continue;
      }
      // A filter forcibly expands every provider it shows.
      isExpanded = true;
    }

    const providerRow = {
      kind: 'provider',
      key: provider.key,
      level: 1,
      providerId: provider.id,
      name: provider.name,
      modelCount: allModels.length,
      hasChildren: isFailure || allModels.length > 0,
      expanded: isExpanded,
      selected: providerSelected(provider),
    };
    if (provider.retained === true) providerRow.retained = true;
    if (isFailure) providerRow.failure = provider.failure;
    rows.push(providerRow);

    if (!isExpanded) continue;

    if (isFailure) {
      rows.push({
        kind: 'failure',
        key: `f:${provider.id}`,
        level: 2,
        providerId: provider.id,
        message: provider.failure,
      });
      continue;
    }

    const truncated = shownModels.length > lim && !showAllMap[provider.key];
    const modelsToShow = truncated ? shownModels.slice(0, lim) : shownModels;

    for (const model of modelsToShow) {
      if (!model) continue;
      const efforts = Array.isArray(model.efforts) ? model.efforts : [];
      const modelIsExpanded = hasFilter ? false : Boolean(modelExpandedMap[model.key]);
      const modelRow = {
        kind: 'model',
        key: model.key,
        level: 2,
        providerId: provider.id,
        modelId: model.id,
        name: model.name,
        effortCount: efforts.length,
        hasChildren: efforts.length > 0,
        expanded: modelIsExpanded,
        selected: modelSelected(provider, model),
      };
      if (model.retained === true) modelRow.retained = true;
      rows.push(modelRow);

      // Effort rows are never shown while a filter is active.
      if (!hasFilter && modelIsExpanded) {
        for (const effort of efforts) {
          if (!effort) continue;
          const effortRow = {
            kind: 'effort',
            key: effort.key,
            level: 3,
            providerId: provider.id,
            modelId: model.id,
            effortId: effort.id,
            name: effort.name,
            selected: effortSelected(provider, model, effort),
          };
          if (effort.description !== undefined) effortRow.description = effort.description;
          if (effort.default === true) effortRow.default = true;
          rows.push(effortRow);
        }
      }
    }

    if (truncated) {
      rows.push({
        kind: 'more',
        key: `more:${provider.key}`,
        level: 2,
        providerId: provider.id,
        count: shownModels.length - lim,
      });
    }
  }

  return rows;
}

export function selectionForPick(row, tree) {
  if (!row) return null;

  if (row.kind === 'provider' || row.kind === 'failure' || row.kind === 'more') return null;

  if (row.kind === 'model') {
    const isRetained =
      row.retained === true || row.providerId === '__current' || row.key === 'm:__current';
    if (isRetained) return tree?.current ? { ...tree.current } : null;
    const provider = (tree?.providers ?? []).find((entry) => entry && entry.id === row.providerId);
    const model = provider?.models?.find((entry) => entry && entry.id === row.modelId);
    const selection = { provider: row.providerId, model: row.modelId };
    if (model && model.defaultEffort) selection.reasoningEffort = model.defaultEffort;
    return selection;
  }

  if (row.kind === 'effort') {
    const isRetained =
      row.retained === true || row.providerId === '__current' || row.key === 'e:__current';
    if (isRetained) return tree?.current ? { ...tree.current } : null;
    return {
      provider: row.providerId,
      model: row.modelId,
      reasoningEffort: row.effortId === '__default' ? undefined : row.effortId,
    };
  }

  return null;
}

export function rowKeyForSelection(tree, selection) {
  if (!tree || !Array.isArray(tree.providers) || !selection) return null;

  let provider = tree.providers.find((entry) => entry && entry.id === selection.provider);
  let model = provider
    ? (Array.isArray(provider.models) ? provider.models : []).find((entry) => entry && entry.id === selection.model)
    : undefined;
  // When only the provider survived, the current model lives in the retained
  // synthetic branch; address that branch instead of returning the provider.
  if (!provider || !model) {
    const retained = tree.providers.find((entry) => entry && entry.key === 'p:__current');
    if (retained) {
      provider = retained;
      model = (Array.isArray(retained.models) ? retained.models : [])[0];
    }
  }
  if (!provider) return null;
  if (!model) return provider.key;

  let effective = selection.reasoningEffort;
  if (effective == null) effective = model.defaultEffort ?? null;
  if (effective == null) {
    const efforts = Array.isArray(model.efforts) ? model.efforts : [];
    if (efforts.some((effort) => effort && effort.id === '__default')) effective = '__default';
  }
  if (effective != null) {
    const efforts = Array.isArray(model.efforts) ? model.efforts : [];
    const effort = efforts.find((entry) => entry && entry.id === effective);
    if (effort) return effort.key;
  }
  return model.key;
}

export function moveRow(rows, key, delta) {
  if (!Array.isArray(rows) || rows.length === 0) return key;
  const index = rows.findIndex((row) => row && row.key === key);
  if (index < 0) return key;
  const step = Number.isFinite(delta) ? delta : 0;
  const target = Math.min(Math.max(index + step, 0), rows.length - 1);
  return rows[target].key;
}

export function childRow(rows, key) {
  if (!Array.isArray(rows)) return undefined;
  const index = rows.findIndex((row) => row && row.key === key);
  if (index < 0 || index + 1 >= rows.length) return undefined;
  const current = rows[index];
  const next = rows[index + 1];
  return next && next.level > current.level ? next : undefined;
}

export function parentRow(rows, key) {
  if (!Array.isArray(rows)) return undefined;
  const index = rows.findIndex((row) => row && row.key === key);
  if (index < 0) return undefined;
  const level = rows[index].level;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (rows[i] && rows[i].level < level) return rows[i];
  }
  return undefined;
}

export function summaryOf(tree, selection) {
  if (!selection) {
    return { providerName: null, modelName: null, effortName: null, effortIsDefault: true };
  }

  const providers = tree && Array.isArray(tree.providers) ? tree.providers : [];
  const realProvider = providers.find((entry) => entry && entry.id === selection.provider);
  const providerName = realProvider ? realProvider.name : selection.provider;

  let modelNode;
  let modelName;
  if (realProvider) {
    const models = Array.isArray(realProvider.models) ? realProvider.models : [];
    modelNode = models.find((entry) => entry && entry.id === selection.model);
    modelName = modelNode ? modelNode.name : selection.model;
  } else {
    modelName = selection.model;
    const cur = tree?.current ?? null;
    const retainedProvider = providers.find((entry) => entry && entry.key === 'p:__current');
    if (
      cur &&
      retainedProvider &&
      selection.provider === cur.provider &&
      selection.model === cur.model
    ) {
      const models = Array.isArray(retainedProvider.models) ? retainedProvider.models : [];
      modelNode = models[0];
    }
  }

  const explicit =
    typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== ''
      ? selection.reasoningEffort
      : null;

  let effortName = null;
  let effortIsDefault = true;

  if (modelNode) {
    const efforts = Array.isArray(modelNode.efforts) ? modelNode.efforts : [];
    if (explicit) {
      const found = efforts.find((entry) => entry && entry.id === explicit);
      if (found) {
        effortName = found.name ?? null;
        effortIsDefault = found.id === '__default' || found.default === true;
      } else {
        // Explicit effort that is not in the catalog: show the id itself.
        effortName = explicit;
        effortIsDefault = false;
      }
    } else if (typeof modelNode.defaultEffort === 'string' && modelNode.defaultEffort !== '') {
      const found = efforts.find((entry) => entry && entry.id === modelNode.defaultEffort);
      effortName = found ? found.name ?? null : modelNode.defaultEffort;
      effortIsDefault = true;
    } else {
      effortName = null;
      effortIsDefault = true;
    }
  } else if (explicit) {
    effortName = explicit;
    effortIsDefault = false;
  }

  return { providerName, modelName, effortName, effortIsDefault };
}
