import { scheduler } from 'node:timers/promises';

export const LIMIT = 20;
const SNIPPET_LIMIT = 125; // The native sidebar displays at most two lines.
const plain = value => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

function textOf(content) {
  return plain((content ?? []).filter(b => b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n'));
}

// Fold committed history (not the model's compacted context). The chat shows the
// answer of the latest step as the turn's reply, never a step that called tools.
export function foldConversation(events, state = { documents: [], turn: null }) {
  for (const event of events) {
    const d = event.data;
    switch (event.type) {
      case 'user/message': {
        if (event.surfaceOp !== 'append' || d.role !== 'user' || d.source?.kind !== 'user') break;
        const text = textOf(d.content);
        if (text) state.documents.push({ text, time: event.time, seq: event.seq, key: `13:input-message${d.id}`, role: 'user' });
        break;
      }
      case 'turn/start':
        state.turn = { number: d.turn, step: null, answer: null, tool: false };
        break;
      case 'step/start':
        if (state.turn?.number === d.turn) Object.assign(state.turn, { step: d.step, answer: null, tool: false });
        break;
      case 'assistant/message':
        if (event.surfaceOp === 'append' && state.turn?.number === d.turn && state.turn.step === d.step) {
          const blocks = d.message?.content ?? [];
          state.turn.answer = d.interrupted || d.message?.role !== 'assistant' || blocks.some(b => b.type === 'tool-call')
            ? null : { event, blocks };
        }
        break;
      case 'tool/call':
        if (state.turn?.number === d.turn && state.turn.step === d.step) state.turn.tool = true;
        break;
      case 'turn/end': {
        if (state.turn?.number !== d.turn) break;
        const { answer, tool } = state.turn;
        if (d.reason?.kind === 'completed' && answer && !tool) {
          const text = textOf(answer.blocks);
          if (text) state.documents.push({ text, time: answer.event.time, seq: answer.event.seq, key: `14:assistant-step${answer.event.data.turn}:${answer.event.data.step}`, role: 'assistant' });
        }
        state.turn = null;
      }
    }
  }
  return state;
}

export function compileQuery(value) {
  if (typeof value !== 'string' || value.length > 500 || value.includes('\0')) return null;
  const query = plain(value);
  return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : null;
}

export function makeSnippet(text, index, length) {
  const start = Math.max(0, index - 23);
  const end = Math.min(text.length, index + Math.max(76, Math.min(length, SNIPPET_LIMIT - 25)));
  // Slice at code-point boundaries even when a UTF-16 offset lands on a low surrogate.
  const low = i => /[\uDC00-\uDFFF]/u.test(text.charAt(i));
  return (start > 0 ? '…' : '') + text.slice(start + Number(low(start)), end - Number(low(end))).trim() + (end < text.length ? '…' : '');
}

export async function searchCache(entries, expression, signal, limit = LIMIT) {
  const hits = [];
  let deadline = performance.now() + 12;
  for (const [sessionId, entry] of entries) {
    signal.throwIfAborted();
    const documents = entry.fold.documents;
    for (let i = documents.length - 1; i >= 0; i--) {
      const { text, time, seq, key } = documents[i];
      const match = expression.exec(text);
      if (!match) continue;
      hits.push({ sessionId, time, seq, key, snippet: makeSnippet(text, match.index, match[0].length) });
    }
    if (performance.now() >= deadline) {
      await scheduler.yield();
      deadline = performance.now() + 12;
    }
  }
  signal.throwIfAborted();
  hits.sort((a, b) => b.time - a.time || a.sessionId.localeCompare(b.sessionId));
  return { items: hits.slice(0, limit).map(({ sessionId, snippet, seq, key }) => ({ sessionId, snippet: JSON.stringify([seq, key, snippet]) })), hasMore: hits.length > limit };
}

export class ConversationIndex {
  entries = new Map();
  failures = 0;
  #pending;
  #stop = new AbortController();
  constructor(sessions, query, persistence) {
    Object.assign(this, { sessions, query, persistence });
  }
  close() {
    this.#stop.abort();
    this.entries.clear();
  }
  async #update() {
    const signal = this.#stop.signal;
    signal.throwIfAborted();
    const stored = await this.persistence.list({ signal });
    signal.throwIfAborted();
    const sources = new Map(stored.filter(s => s.header.cwd !== undefined).map(s => [s.header.id, s]));
    for (const session of this.sessions.list()) {
      if (session.header.cwd !== undefined && !sources.has(session.id)) sources.set(session.id, undefined);
    }
    for (const id of this.entries.keys()) if (!sources.has(id)) this.entries.delete(id);
    const queue = [...sources];
    let i = 0;
    let failures = 0;
    const next = async () => {
      let deadline = performance.now() + 12;
      while (i < queue.length) {
        signal.throwIfAborted();
        const [id, stored] = queue[i++];
        const live = this.sessions.get(id);
        const prior = this.entries.get(id);
        if (live) {
          const same = prior?.live === live && prior?.length <= live.seq;
          if (!same || prior.length !== live.seq) {
            const fold = foldConversation(live.snapshotEvents(same ? prior.length : 0), same ? prior.fold : undefined);
            this.entries.set(id, { live, length: live.seq, fold });
          }
        } else if (prior?.live || prior?.revision !== stored?.revision) {
          if (stored?.formatStatus === 'migration-required') {
            // Keep the title searchable in the native list; do not migrate a log from search.
            this.entries.set(id, { revision: stored.revision, unreadable: true, fold: foldConversation([]) });
          } else {
            try {
              const observation = await this.query.observeSession(id, { signal, projectionMode: 'none' });
              try {
                signal.throwIfAborted();
                const attached = this.sessions.get(id);
                const fold = foldConversation(observation.events);
                this.entries.set(id, observation.source === 'live' && attached?.seq === observation.cursor + 1
                  ? { live: attached, length: observation.cursor + 1, fold }
                  : { revision: observation.revision, fold });
              } finally {
                observation[Symbol.dispose]();
              }
            } catch {
              signal.throwIfAborted();
              // One missing/corrupt log must not take down all other search results.
              this.entries.delete(id);
              failures++;
            }
          }
        }
        if (performance.now() >= deadline) {
          await scheduler.yield();
          deadline = performance.now() + 12;
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, next));
    this.failures = failures + [...this.entries.values()].filter(e => e.unreadable).length;
  }
  refresh() {
    return this.#pending ??= this.#update().finally(() => { this.#pending = undefined; });
  }
  async search(query, signal) {
    const expression = compileQuery(query);
    if (!expression) return { items: [], hasMore: false };
    const lifetime = AbortSignal.any([signal, this.#stop.signal]);
    lifetime.throwIfAborted();
    // Keep one shared backfill going when the UI cancels stale queries while typing.
    await untilAborted(this.refresh(), lifetime);
    return searchCache([...this.entries], expression, lifetime);
  }
}

function untilAborted(work, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
