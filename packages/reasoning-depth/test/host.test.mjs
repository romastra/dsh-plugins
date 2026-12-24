import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';

const REASONING = { defaultEffort: 'high', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] };

function setup({
  reasoning = REASONING,
  projectionKind = 'sequenced',
  projectionSelection = { provider: 'codex', model: 'gpt', reasoningEffort: 'high' },
  defaultSelection = { provider: 'other', model: 'fallback' },
  brokenProviders = [],
  models = [{ id: 'gpt', name: 'GPT' }],
} = {}) {
  let tool;
  const writes = [];
  const controller = {
    async projections() {
      return { kind: projectionKind, values: projectionSelection === null ? {} : { modelSelection: { next: projectionSelection } } };
    },
    async selectModel(value) { writes.push(value); return { selected: value }; },
  };
  const llm = {
    listProviders() {
      return [{ id: 'codex', name: 'Codex' }, ...brokenProviders.map(id => ({ id, name: id }))];
    },
    async listModels(provider) {
      if (brokenProviders.includes(provider)) throw new Error(`catalog unavailable for ${provider}`);
      return models;
    },
    async resolveModelInfo(provider, model) {
      return { provider, id: model, name: 'GPT', ...(reasoning === null ? {} : { reasoning }) };
    },
  };
  const agentDefaultModel = { currentSelection() { return defaultSelection; } };
  apply({
    sessionController: controller,
    llm,
    agentDefaultModel,
    tools: { register(value) { tool = value; return () => {}; } },
    effect(callback) { return callback(); },
  });
  const exec = { agent: { id: 'own-session' }, signal: new AbortController().signal };
  return { tool, exec, writes };
}

test('get returns current session choices without mutating selection', async () => {
  const { tool, exec, writes } = setup();
  const result = await tool.execute({ action: 'get' }, exec);
  assert.equal(result.selected.reasoningEffort, 'high');
  assert.equal(result.choices.length, 2);
  assert.equal(writes.length, 0);
  assert.deepEqual(tool.output.render({}, result), [{ type: 'text', text: JSON.stringify(result) }]);
});
test('set calls the shared Host entry point, retaining model and own session', async () => {
  const { tool, exec, writes } = setup();
  await tool.execute({ action: 'set', effort: 'low' }, exec);
  assert.deepEqual(writes, [{ sessionId: 'own-session', provider: 'codex', model: 'gpt', reasoningEffort: 'low' }]);
});
test('omitting effort restores adapter default without a synthetic effort id', async () => {
  const { tool, exec, writes } = setup();
  await tool.execute({ action: 'set' }, exec);
  assert.deepEqual(writes, [{ sessionId: 'own-session', provider: 'codex', model: 'gpt' }]);
});
test('invalid choices never mutate the session', async () => {
  const { tool, exec, writes } = setup();
  await assert.rejects(tool.execute({ action: 'set', effort: 'invented' }, exec), /Unsupported/);
  await assert.rejects(tool.execute({ action: 'get', effort: 'low' }, exec), /only accepted/);
  await assert.rejects(tool.execute({ action: 'other' }, exec), /Unknown/);
  await assert.rejects(tool.execute({ action: 'set', effort: 7 }, exec), /Invalid/);
  assert.equal(writes.length, 0);
});
test('rejects missing owner and projections requiring migration', async () => {
  const fixture = setup();
  await assert.rejects(fixture.tool.execute({ action: 'get' }, {}), /current session/);
  const pending = setup({ projectionKind: 'migration-required' });
  await assert.rejects(pending.tool.execute({ action: 'set', effort: 'low' }, pending.exec), /not ready/);
  assert.equal(pending.writes.length, 0);
});
test('does not expose a fake adjustable level for a model without reasoning', async () => {
  const { tool, exec, writes } = setup({ reasoning: null });
  assert.deepEqual((await tool.execute({ action: 'get' }, exec)).choices, []);
  await assert.rejects(tool.execute({ action: 'set', effort: 'low' }, exec), /does not advertise/);
  assert.equal(writes.length, 0);
});
test('falls back to the configured default selection when the session has none', async () => {
  const { tool, exec } = setup({
    projectionSelection: null,
    defaultSelection: { provider: 'codex', model: 'gpt', reasoningEffort: 'low' },
  });
  const result = await tool.execute({ action: 'get' }, exec);
  assert.deepEqual(result.selected, { provider: 'codex', model: 'gpt', reasoningEffort: 'low' });
  assert.equal(result.defaultEffort, 'high');
  assert.equal(result.choices.length, 2);
});
test('an unrelated provider catalog failure does not hide the selected model', async () => {
  const { tool, exec } = setup({ brokenProviders: ['broken'] });
  const result = await tool.execute({ action: 'get' }, exec);
  assert.equal(result.selected.model, 'gpt');
  assert.equal(result.choices.length, 2);
});
test('a failed catalog for the selected provider reports its reason', async () => {
  const { tool, exec } = setup({
    projectionSelection: null,
    defaultSelection: { provider: 'broken', model: 'gpt' },
    brokenProviders: ['broken'],
  });
  await assert.rejects(tool.execute({ action: 'get' }, exec), /could not be listed: catalog unavailable for broken/);
});
