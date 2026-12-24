// Persistent per-session dispatcher records and custom tool presets.
//
// Storage is a single KV domain ("session_dispatcher", version 1) with two
// tables keyed by base64url-encoded record keys, plus a global document that
// only carries the presets revision. When the storage facility is absent or
// fails to open, the store works fully in memory (storageReady() === false)
// instead of failing plugin activation. All writes are serialized on one
// promise chain and every mutation is guarded by a compare-and-set revision.

import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import {
  BUILTIN_PRESETS,
  DOMAIN_NAME,
  PRESET_TABLE,
  SESSION_TABLE,
  emptyRecord,
  parsePresetInput,
  parsePresetRecord,
  parseRecord,
  parseRevision,
  parseSessionId,
  parseSessionPatch,
} from '../src/protocol.js'

const GLOBAL_SCHEMA_VERSION = 1
const BUILTIN_IDS = new Set(BUILTIN_PRESETS.map((preset) => preset.id))
const BUILTIN_NAMES = new Set(BUILTIN_PRESETS.map((preset) => preset.name.toLowerCase()))

/** Encode a raw table key the way the host KV layer expects: `k_<base64url>` (or `u_…` for ill-formed UTF-16). */
export function encodeRecordKey(rawKey) {
  if (typeof rawKey !== 'string') throw new TypeError('record key must be a string')
  return rawKey.isWellFormed()
    ? `k_${Buffer.from(rawKey, 'utf8').toString('base64url')}`
    : `u_${Buffer.from(rawKey, 'utf16le').toString('base64url')}`
}

export function decodeRecordKey(encodedKey) {
  if (typeof encodedKey !== 'string' || !/^(?:k|u)_[A-Za-z0-9_-]*$/.test(encodedKey)) {
    throw new TypeError('invalid encoded record key')
  }
  const rawKey = Buffer.from(encodedKey.slice(2), 'base64url')
    .toString(encodedKey.startsWith('k_') ? 'utf8' : 'utf16le')
  if (encodeRecordKey(rawKey) !== encodedKey) throw new TypeError('invalid encoded record key')
  return rawKey
}

const failure = (code, message) => ({ ok: false, error: { code, message } })
const errorMessage = (error) => (typeof error?.message === 'string' ? error.message : String(error))
const clone = (value) => (value === null || value === undefined ? value : structuredClone(value))
const isPlain = (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// protocol.parsePresetRecord delegates to parsePresetInput, which rejects
// unknown fields — including the very `updatedAt` parsePresetRecord then
// requires. Validate through a candidate whose `updatedAt` is non-enumerable
// so Object.keys-based field checks skip it while the reader still sees it.
function validatePresetRecord(value) {
  if (!isPlain(value)) return parsePresetRecord(value)
  const candidate = {
    id: value.id,
    name: value.name,
    tools: value.tools,
    ...(value.guidance === undefined ? {} : { guidance: value.guidance }),
    ...(value.webSearchReminder === undefined ? {} : { webSearchReminder: value.webSearchReminder }),
  }
  Object.defineProperty(candidate, 'updatedAt', { value: value.updatedAt, enumerable: false })
  return parsePresetRecord(candidate)
}

function parseGlobal(raw) {
  if (raw === null || raw === undefined) return { schemaVersion: GLOBAL_SCHEMA_VERSION, revision: 0 }
  if (isPlain(raw) && raw.schemaVersion === GLOBAL_SCHEMA_VERSION &&
      Number.isSafeInteger(raw.revision) && raw.revision >= 0) {
    return { schemaVersion: GLOBAL_SCHEMA_VERSION, revision: raw.revision }
  }
  return { schemaVersion: GLOBAL_SCHEMA_VERSION, revision: 0 }
}

/**
 * Create the dispatcher store.
 *
 * Accepts `{ ctx, facility, logger }`, a bare host context (with `get`), or a
 * bare storage facility (with `open`). Only `storageDomain` is read from the
 * context, and any failure to resolve or open it downgrades to memory mode.
 */
export function createStore(options = {}) {
  const ctx = options?.ctx ??
    (typeof options?.get === 'function' || typeof options?.provide === 'function' ? options : undefined)
  let facility = options?.facility ?? options?.storageDomain ??
    (typeof options?.open === 'function' ? options : undefined)
  if (facility === undefined && ctx !== undefined) {
    try {
      facility = ctx.get?.('storageDomain') ?? ctx.storageDomain
    } catch {
      facility = undefined
    }
  }
  const logger = options?.logger ?? ctx?.logger
  const warn = (message) => {
    try { logger?.warn?.(`session-dispatcher: ${message}`) } catch { /* logging must not break the store */ }
  }

  const records = new Map()
  const clearedRevisions = new Map()
  const presets = new Map()
  let presetsRev = 0
  let domain
  let sessionsTable
  let presetsTable
  let persistent = false
  let stopping = false
  let closing
  let tail = Promise.resolve()
  let invalidGlobal = false

  const globalSchema = {
    parse(raw) {
      const parsed = parseGlobal(raw)
      // parseGlobal falls back to revision 0 for anything malformed; flag it
      // when the raw value was present but not a valid global document.
      if (raw !== null && raw !== undefined &&
          !(isPlain(raw) && raw.schemaVersion === GLOBAL_SCHEMA_VERSION &&
            Number.isSafeInteger(raw.revision) && raw.revision >= 0)) {
        invalidGlobal = true
      }
      return parsed
    },
    safeParse(raw) {
      try {
        return { success: true, data: globalSchema.parse(raw) }
      } catch (error) {
        return { success: false, error }
      }
    },
  }

  const corrupt = (parse) => ({
    parse(raw) {
      try {
        return parse(raw)
      } catch {
        return { __corrupt: true, rawType: typeof raw }
      }
    },
  })

  const domainSpec = {
    name: DOMAIN_NAME,
    version: 1,
    layout: 'single',
    tables: {
      [SESSION_TABLE]: { valueSchema: corrupt(parseRecord) },
      [PRESET_TABLE]: { valueSchema: corrupt((raw) => validatePresetRecord(raw)) },
    },
    global: {
      schema: globalSchema,
      initial: { schemaVersion: GLOBAL_SCHEMA_VERSION, revision: 0 },
    },
  }

  const tableEntries = (table) => {
    if (table === undefined || table === null) return []
    if (typeof table.entries === 'function') return [...table.entries()]
    if (typeof table[Symbol.iterator] === 'function') return [...table]
    if (typeof table === 'object') return Object.entries(table)
    return []
  }

  const ready = (async () => {
    if (typeof facility?.open !== 'function') return
    try {
      const candidate = await facility.open(domainSpec)
      const nextSessions = new Map()
      const nextPresets = new Map()
      const candidateSessions = candidate.table(SESSION_TABLE)
      for (const [key, value] of tableEntries(candidateSessions)) {
        let row
        try {
          row = parseRecord(value)
        } catch {
          continue
        }
        if (encodeRecordKey(row.sessionId) !== key) continue
        nextSessions.set(row.sessionId, row)
      }
      const candidatePresets = candidate.table(PRESET_TABLE)
      for (const [key, value] of tableEntries(candidatePresets)) {
        let row
        try {
          row = validatePresetRecord(value)
        } catch {
          continue
        }
        if (encodeRecordKey(row.id) !== key) continue
        nextPresets.set(row.id, row)
      }
      let nextPresetsRevision = 0
      if (typeof candidate.global?.get === 'function') {
        nextPresetsRevision = parseGlobal(candidate.global.get()).revision
      }
      for (const [id, row] of nextSessions) records.set(id, row)
      for (const [id, row] of nextPresets) presets.set(id, row)
      presetsRev = nextPresetsRevision
      sessionsTable = candidateSessions
      presetsTable = candidatePresets
      domain = candidate
      persistent = true
      if (invalidGlobal) warn('stored global document was invalid; presets revision reset to 0')
    } catch (error) {
      warn(`storage could not be opened; working in memory: ${errorMessage(error)}`)
    }
  })()

  function enqueue(operation) {
    const next = tail.then(async () => {
      await ready
      if (stopping) return failure('STORAGE_WRITE_FAILED', 'session-dispatcher store is closing')
      try {
        return await operation()
      } catch (error) {
        return failure('STORAGE_WRITE_FAILED', errorMessage(error))
      }
    })
    tail = next.then(() => {}, () => {})
    return next
  }

  async function persistPut(table, key, value) {
    if (!persistent || table === undefined || table === null) return
    if (await table.put(key, clone(value)) === false) throw new Error('storage write was not confirmed')
  }

  async function persistDelete(table, key) {
    if (!persistent || table === undefined || table === null) return
    if (await table.delete(key) === false) throw new Error('storage delete was not confirmed')
  }

  async function persistPresetsRevision(revision) {
    if (!persistent || typeof domain?.global?.set !== 'function') return
    if (await domain.global.set({ schemaVersion: GLOBAL_SCHEMA_VERSION, revision }) === false) {
      throw new Error('storage global write was not confirmed')
    }
  }

  const revisionOf = (sessionId) => records.get(sessionId)?.revision ?? clearedRevisions.get(sessionId) ?? 0

  function getRecord(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return null
    const row = records.get(sessionId)
    return row === undefined ? null : clone(row)
  }

  function setRecord(sessionId, patch, expectedRevision) {
    let id
    let parsedPatch
    let expected
    try {
      id = parseSessionId(sessionId)
      parsedPatch = parseSessionPatch(patch)
      expected = parseRevision(expectedRevision)
    } catch (error) {
      return Promise.resolve(failure('INVALID_ARGUMENT', errorMessage(error)))
    }
    return enqueue(async () => {
      const currentRevision = revisionOf(id)
      if (expected !== currentRevision) {
        return failure('REVISION_CONFLICT', 'session record revision changed; reload and try again')
      }
      const base = records.get(id) ?? emptyRecord(id)
      let row
      try {
        row = parseRecord({
          ...clone(base),
          ...parsedPatch,
          sessionId: id,
          revision: currentRevision + 1,
          updatedAt: Date.now(),
        })
      } catch (error) {
        return failure('INVALID_ARGUMENT', errorMessage(error))
      }
      await persistPut(sessionsTable, encodeRecordKey(id), row)
      records.set(id, row)
      clearedRevisions.delete(id)
      return { ok: true, record: clone(row), revision: row.revision }
    })
  }

  function clearRecord(sessionId, expectedRevision) {
    let id
    let expected
    try {
      id = parseSessionId(sessionId)
      expected = parseRevision(expectedRevision)
    } catch (error) {
      return Promise.resolve(failure('INVALID_ARGUMENT', errorMessage(error)))
    }
    return enqueue(async () => {
      const currentRevision = revisionOf(id)
      if (expected !== currentRevision) {
        return failure('REVISION_CONFLICT', 'session record revision changed; reload and try again')
      }
      if (!records.has(id)) return { ok: true, record: null, revision: currentRevision }
      await persistDelete(sessionsTable, encodeRecordKey(id))
      records.delete(id)
      clearedRevisions.set(id, currentRevision + 1)
      return { ok: true, record: null, revision: currentRevision + 1 }
    })
  }

  function listCustomPresets() {
    return [...presets.values()].map((preset) => clone(preset))
  }

  function presetsRevision() {
    return presetsRev
  }

  function generatePresetId() {
    let id
    do {
      id = `preset-${randomBytes(6).toString('hex')}`
    } while (presets.has(id) || BUILTIN_IDS.has(id))
    return id
  }

  function savePreset(sessionId, presetInput, expectedRevision) {
    let parsed
    let expected
    try {
      parseSessionId(sessionId)
      parsed = parsePresetInput(presetInput)
      expected = parseRevision(expectedRevision)
    } catch (error) {
      return Promise.resolve(failure('INVALID_ARGUMENT', errorMessage(error)))
    }
    return enqueue(async () => {
      if (expected !== presetsRev) {
        return failure('REVISION_CONFLICT', 'presets revision changed; reload and try again')
      }
      const id = parsed.id ?? generatePresetId()
      if (BUILTIN_IDS.has(id)) {
        return failure('INVALID_ARGUMENT', `preset id "${id}" is reserved by a built-in preset`)
      }
      if (BUILTIN_NAMES.has(parsed.name.toLowerCase())) {
        return failure('INVALID_ARGUMENT', `preset name "${parsed.name}" is reserved by a built-in preset`)
      }
      for (const existing of presets.values()) {
        if (existing.id !== id && existing.name.toLowerCase() === parsed.name.toLowerCase()) {
          return failure('INVALID_ARGUMENT', `a preset named "${parsed.name}" already exists`)
        }
      }
      let row
      try {
        row = validatePresetRecord({
          id,
          name: parsed.name,
          tools: parsed.tools,
          guidance: parsed.guidance === true,
          webSearchReminder: parsed.webSearchReminder === true,
          updatedAt: Date.now(),
        })
      } catch (error) {
        return failure('INVALID_ARGUMENT', errorMessage(error))
      }
      const nextRevision = presetsRev + 1
      await persistPut(presetsTable, encodeRecordKey(id), row)
      await persistPresetsRevision(nextRevision)
      presets.set(id, row)
      presetsRev = nextRevision
      return { ok: true, preset: clone(row), presetsRevision: nextRevision }
    })
  }

  function deletePreset(sessionId, id, expectedRevision) {
    let presetId
    let expected
    try {
      parseSessionId(sessionId)
      if (typeof id !== 'string' || id === '') throw new TypeError('presetId must be a non-empty string')
      presetId = id
      expected = parseRevision(expectedRevision)
    } catch (error) {
      return Promise.resolve(failure('INVALID_ARGUMENT', errorMessage(error)))
    }
    return enqueue(async () => {
      if (expected !== presetsRev) {
        return failure('REVISION_CONFLICT', 'presets revision changed; reload and try again')
      }
      if (BUILTIN_IDS.has(presetId)) {
        return failure('INVALID_ARGUMENT', `built-in preset "${presetId}" cannot be deleted`)
      }
      const existing = presets.get(presetId)
      if (existing === undefined) {
        return failure('INVALID_ARGUMENT', `preset "${presetId}" does not exist`)
      }
      const nextRevision = presetsRev + 1
      await persistDelete(presetsTable, encodeRecordKey(presetId))
      await persistPresetsRevision(nextRevision)
      presets.delete(presetId)
      presetsRev = nextRevision
      return { ok: true, preset: clone(existing), presetsRevision: nextRevision }
    })
  }

  function close() {
    if (closing) return closing
    stopping = true
    closing = (async () => {
      await ready
      await tail
      try {
        await domain?.close?.()
      } catch (error) {
        warn(`cannot close storage domain: ${errorMessage(error)}`)
      }
    })()
    return closing
  }

  return {
    ready,
    close,
    storageReady: () => persistent && !stopping,
    getRecord,
    revisionOf,
    setRecord,
    clearRecord,
    listCustomPresets,
    presetsRevision,
    savePreset,
    deletePreset,
  }
}

export { createStore as createDispatcherStore }
