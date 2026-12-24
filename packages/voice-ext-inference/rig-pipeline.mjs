// Browser-side pipeline helpers. Self-contained: compile-client inlines this
// file into client.js, so it must not import anything and must not touch the
// DOM at module scope. The Host signs the short-lived token; the browser talks
// to the pipeline node directly over HTTPS and never sees a long-lived secret.
export const PIPELINE_TOKEN_ROUTE = '/pipeline/token';
export const PIPELINE_STATUS_ROUTE = '/pipeline/status';
export const PIPELINE_TRANSCRIBE_PATH = '/v1/pipeline/transcribe';
export const PIPELINE_SCOPE = 'pipeline:transcribe';
export const DEDUP_MODES = ['async', 'strict', 'off'];
export const PIPELINE_CODECS = ['auto', 'opus64', 'flac'];
export const PIPELINE_TOKEN_SKEW_MS = 15000;
export const PIPELINE_MAX_AUDIO_BYTES = 20 * 1024 * 1024;
export const PIPELINE_OPUS_BITRATE = 64000;
export const PIPELINE_PCM_RATE = 16000;
// ASR farm scheduling lanes. Browser dictation is always interactive; the bulk
// vocabulary exists so the shared header parser has one reviewed definition.
export const PIPELINE_PRIORITY = 'interactive';
export const PIPELINE_PRIORITIES = ['interactive', 'bulk'];

const STREAM_ID = /^[-A-Za-z0-9_.:]{1,64}$/;
const TOKEN = /^[A-Za-z0-9_-]{2,4096}\.[A-Za-z0-9_-]{2,16384}\.[A-Za-z0-9_-]{16,256}$/;
const BASE_URL = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?\/?$/i;

// Stable per-session stream id: dedup scope stays inside one DSH session and
// the Host session id itself never leaves the browser.
export function pipelineStreamId(cryptoRef) {
  const map = new Map();
  return (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
    if (!map.has(sessionId)) {
      const bytes = cryptoRef?.randomUUID?.().replace(/-/g, '') ?? '';
      map.set(sessionId, 'st-' + (bytes.slice(0, 24) || String(map.size).padStart(24, '0')));
    }
    return map.get(sessionId);
  };
}

export function pipelineDedupMode(value, fallback = 'async') {
  return DEDUP_MODES.includes(value) ? value : (DEDUP_MODES.includes(fallback) ? fallback : 'async');
}

// Unknown priorities degrade to the deterministic default, so a caller cannot
// push an arbitrary string into the X-ASR-Priority header.
export function pipelinePriority(value, fallback = PIPELINE_PRIORITY) {
  return PIPELINE_PRIORITIES.includes(value) ? value : (PIPELINE_PRIORITIES.includes(fallback) ? fallback : PIPELINE_PRIORITY);
}

export function pipelineStreamIdValue(value) {
  return typeof value === 'string' && STREAM_ID.test(value) ? value : undefined;
}

// A raw URL is only accepted when it is an absolute https origin without
// credentials, path, query or fragment. The Host config already enforces this;
// the browser re-checks because the value arrives as JSON.
export function pipelineBaseUrl(value) {
  if (typeof value !== 'string' || !BASE_URL.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.pathname !== '/') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function pipelineEndpoint(baseUrl, path = PIPELINE_TRANSCRIBE_PATH) {
  const origin = pipelineBaseUrl(baseUrl);
  if (!origin || typeof path !== 'string' || !path.startsWith('/') || path.includes('..')) throw new Error('pipeline_endpoint_invalid');
  return origin + path;
}

// Token ticket returned by the same-origin Host route. Only the short-lived
// bearer token and its public parameters cross into the browser.
export function decodeTokenTicket(payload, now = Date.now()) {
  if (!payload || typeof payload !== 'object') return null;
  const token = payload.token;
  const expiresAt = Number(payload.expiresAt);
  const baseUrl = pipelineBaseUrl(payload.baseUrl);
  if (typeof token !== 'string' || !TOKEN.test(token) || !Number.isFinite(expiresAt) || expiresAt <= now || !baseUrl) return null;
  if (payload.scope !== PIPELINE_SCOPE) return null;
  return {
    token,
    expiresAt,
    baseUrl,
    scope: PIPELINE_SCOPE,
    streamId: pipelineStreamIdValue(payload.streamId),
    dedupMode: pipelineDedupMode(payload.dedupMode),
    codec: PIPELINE_CODECS.includes(payload.codec) ? payload.codec : 'auto',
    earlySend: payload.earlySend === true,
    asyncFinal: payload.asyncFinal !== false,
    fallbackDirectAsr: payload.fallbackDirectAsr !== false,
    timeoutMs: Number.isFinite(Number(payload.timeoutMs)) ? Number(payload.timeoutMs) : 180000,
    maxRecordingSeconds: Number(payload.maxRecordingSeconds) || 240,
    tokenTtlSeconds: Number(payload.tokenTtlSeconds) || 0,
  };
}

export function tokenTicketFresh(ticket, now = Date.now(), skewMs = PIPELINE_TOKEN_SKEW_MS) {
  return Boolean(ticket) && typeof ticket.token === 'string' && Number(ticket.expiresAt) - now > skewMs;
}

// Request headers for one pipeline upload. The dedup mode and the interactive
// priority are clamped to the protocol vocabulary and the capture headers
// always win over caller extras.
export function pipelineHeaders({ token, streamId, dedupMode = 'async', capture = {}, language = '', priority = PIPELINE_PRIORITY } = {}) {
  if (typeof token !== 'string' || TOKEN.test(token) === false) throw new Error('pipeline_token_missing');
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
    'x-asr-priority': pipelinePriority(priority),
    'x-asr-phase': 'final',
    'x-dedup-mode': pipelineDedupMode(dedupMode),
    ...(typeof language === 'string' && language ? { 'x-dictation-language': language.slice(0, 35) } : {}),
    ...(pipelineStreamIdValue(streamId) ? { 'x-stream-id': streamId } : {}),
    ...capture,
  };
  headers['x-asr-priority'] = pipelinePriority(headers['x-asr-priority']);
  headers['x-asr-phase'] = 'final';
  if (!pipelineStreamIdValue(headers['x-stream-id'])) delete headers['x-stream-id'];
  return headers;
}

// What to do with a pipeline reply: rewrite an owned draft, or only offer a
// suggestion after the message was already sent.
export function classifyPipelineResult(result, { sentText = null } = {}) {
  const text = String(result?.text ?? '').trim();
  const fallback = typeof result?.fallback === 'string' ? result.fallback : 'none';
  const degraded = result?.degraded === true || fallback !== 'none';
  const dedup = result?.dedup && typeof result.dedup === 'object' ? {
    status: ['new', 'duplicate', 'skipped', 'error'].includes(result.dedup.status) ? result.dedup.status : 'skipped',
    qwenScore: Number.isFinite(result.dedup.qwenScore) ? result.dedup.qwenScore : null,
    rerankScore: Number.isFinite(result.dedup.rerankScore) ? result.dedup.rerankScore : null,
  } : null;
  if (!text) return { kind: 'empty', text: '', degraded, dedup };
  if (typeof sentText === 'string') {
    return { kind: text === sentText.trim() ? 'confirmed' : 'suggestion', text, degraded, dedup };
  }
  return { kind: 'correction', text, degraded, dedup };
}

// Early send is only admissible while recording, with preview text beyond the
// pre-recording draft, and only when the composer streams a live draft.
export function earlySendPlan({ enabled = false, recording = false, streaming = false, draft = '', baseDraft = '' } = {}) {
  if (!enabled || !recording || !streaming) return 'wait';
  const visible = String(draft ?? '').trim();
  const base = String(baseDraft ?? '').trim();
  return visible.length > 0 && visible !== base ? 'early' : 'wait';
}

// Direct ASR keeps the recording when the pipeline cannot finish it. 4xx that
// describe the audio itself (empty/too large) stay visible instead of silent.
export function shouldFallbackToDirect(error, { fallbackDirect = true } = {}) {
  if (!fallbackDirect || !error) return false;
  if (error.status === 0) return true;
  if ([401, 403, 502, 503, 504].includes(error.status)) return true;
  return ['pipeline_unavailable', 'pipeline_timeout', 'pipeline_refused', 'pipeline_credentials',
    'pipeline_unauthorized', 'pipeline_forbidden', 'pipeline_busy', 'pipeline_disabled'].includes(error.code);
}

// Stable browser-visible code; never the upstream message or an arbitrary
// string copied from the response body.
export function pipelineErrorCode(status, payload) {
  if (status === 0) return 'pipeline_unavailable';
  if (status === 401) return 'pipeline_unauthorized';
  if (status === 403) return 'pipeline_forbidden';
  if (status === 413) return 'pipeline_too_large';
  if (status === 415) return 'pipeline_media_type';
  if (status === 429) return 'pipeline_busy';
  if (status === 504) return 'pipeline_timeout';
  if (Number.isInteger(status) && status >= 500) return 'pipeline_refused';
  const code = typeof payload?.code === 'string' ? payload.code : typeof payload?.error === 'string' ? payload.error : '';
  return /^pipeline_[a-z_]{1,40}$/.test(code) ? code : 'pipeline_bad_request';
}

export function pipelineError(status, code) {
  const error = new Error(code);
  error.status = status;
  error.code = code;
  return error;
}

// Which audio encoding a take uses. FLAC is attempted only when WebCodecs
// reports support and the caller asked for it; Opus 64k is the safe default.
export function selectPipelineCodec({ configured = 'auto', flac = false, opus = true } = {}) {
  if (!opus && !flac) return null;
  if (configured === 'flac' && flac) return 'flac';
  if (configured === 'opus64' && opus) return 'opus64';
  if (configured === 'auto') {
    if (flac) return 'flac';
    if (opus) return 'opus64';
  }
  return opus ? 'opus64' : flac ? 'flac' : null;
}

export function pipelineMime(codec) {
  return codec === 'flac' ? 'audio/flac' : 'audio/webm;codecs=opus';
}

// Minimal native FLAC stream wrapper for WebCodecs frames: fLaC marker, one
// STREAMINFO block, then the encoder's frames. Total sample count is the only
// value the wrapper must know; frame sizes and MD5 stay zero = unknown.
export function flacStreamHeader({ sampleRate = PIPELINE_PCM_RATE, channels = 1, bitsPerSample = 16, totalSamples = 0 } = {}) {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error('flac_sample_rate_invalid');
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new Error('flac_channels_invalid');
  if (!Number.isInteger(bitsPerSample) || bitsPerSample < 4 || bitsPerSample > 32) throw new Error('flac_bits_invalid');
  const samples = Number.isSafeInteger(totalSamples) && totalSamples >= 0 ? totalSamples : -1;
  if (samples < 0 || samples >= 2 ** 36) throw new Error('flac_samples_invalid');
  const header = new Uint8Array(4 + 4 + 34);
  header[0] = 0x66; header[1] = 0x4c; header[2] = 0x61; header[3] = 0x43; // 'fLaC'
  header[4] = 0x80; header[5] = 0x00; header[6] = 0x00; header[7] = 0x22; // last block, type 0, length 34
  header[8] = 0x10; header[9] = 0x00; // min block size 4096
  header[10] = 0x10; header[11] = 0x00; // max block size 4096
  // bytes 12..17: min/max frame size (unknown -> zero)
  header[18] = (sampleRate >> 12) & 0xff;
  header[19] = (sampleRate >> 4) & 0xff;
  header[20] = ((sampleRate & 0x0f) << 4) | (((channels - 1) & 0x07) << 1) | (((bitsPerSample - 1) >> 4) & 0x01);
  header[21] = (((bitsPerSample - 1) & 0x0f) << 4) | (Math.floor(samples / 2 ** 32) & 0x0f);
  header[22] = (Math.floor(samples / 2 ** 24) & 0xff);
  header[23] = (Math.floor(samples / 2 ** 16) & 0xff);
  header[24] = (Math.floor(samples / 2 ** 8) & 0xff);
  header[25] = (samples & 0xff);
  // bytes 26..41: MD5 of the raw PCM (unknown -> zero)
  return header;
}

export function pipelineAudioBytes(blob) {
  const size = Number(blob?.size);
  return Number.isFinite(size) && size >= 512 && size <= PIPELINE_MAX_AUDIO_BYTES;
}


// --- Phase A: ASR-first pipeline jobs ---------------------------------------
// The job route reports the final Qwen ASR draft in a polled response, long
// before Gemma correction finishes. Everything below is pure and takes its
// transport, clock and timers as dependencies, so the browser workflow can be
// tested without a DOM, a network or a real pipeline server.
export const PIPELINE_JOBS_PATH = '/v1/pipeline/jobs';
export const PIPELINE_JOB_POLL_MS = 350;
export const PIPELINE_JOB_MAX_MS = 180000;
export const PIPELINE_JOB_UPLOAD_ATTEMPTS = 2;
export const PIPELINE_JOB_POLL_FAILURES = 5;
export const PIPELINE_JOB_TOKEN_REFRESHES = 4;
export const PIPELINE_JOB_ID = /^[-A-Za-z0-9_]{1,80}$/;
export const PIPELINE_JOB_STATUSES = ['queued', 'running', 'done', 'error', 'cancelled'];
export const PIPELINE_JOB_STAGES = ['queued', 'asr', 'correcting', 'done', 'error', 'cancelled'];
export const PIPELINE_JOB_FALLBACKS = ['none', 'gemma_guard', 'gemma_error', 'decode_error'];
export const PIPELINE_JOB_ACTIONS = ['ack', 'cancel'];
const PIPELINE_JOB_TEXT_LIMIT = 2 * 1024 * 1024;

function jobText(value) {
  return typeof value === 'string' && value.length <= PIPELINE_JOB_TEXT_LIMIT ? value : '';
}

function jobScore(value) {
  return Number.isFinite(value) ? value : null;
}

function jobStatusOf(response) {
  return Number.isInteger(response?.status) ? response.status : 0;
}

function jobPayload(response) {
  return response?.payload ?? null;
}

function jobRetryableStatus(status) {
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
}

function jobBackoff(attempt, pollMs) {
  const base = Number.isFinite(pollMs) && pollMs > 0 ? pollMs : PIPELINE_JOB_POLL_MS;
  return Math.min(2000, base * (2 ** Math.max(1, attempt)));
}

function jobMark(error, beforeAsr) {
  if (error && typeof error === 'object') {
    error.beforeAsr = beforeAsr === true;
    error.jobAccepted = beforeAsr !== true;
  }
  return error;
}

export function sanitizeJobDedup(dedup) {
  if (!dedup || typeof dedup !== 'object' || Array.isArray(dedup)) return null;
  return {
    status: ['new', 'duplicate', 'skipped', 'error'].includes(dedup.status) ? dedup.status : 'skipped',
    qwenScore: jobScore(dedup.qwenScore ?? dedup.qwen_score),
    rerankScore: jobScore(dedup.rerankScore ?? dedup.rerank_score),
  };
}

export function pipelineJobEndpoint(baseUrl) {
  return pipelineEndpoint(baseUrl, PIPELINE_JOBS_PATH);
}

export function pipelineJobUrl(baseUrl, id, action) {
  if (typeof id !== 'string' || !PIPELINE_JOB_ID.test(id)) throw new Error('pipeline_job_id_invalid');
  const base = pipelineJobEndpoint(baseUrl);
  const url = base + '/' + encodeURIComponent(id);
  if (action === undefined || action === null || action === '') return url;
  if (!PIPELINE_JOB_ACTIONS.includes(action)) throw new Error('pipeline_job_action_invalid');
  return url + '/' + action;
}

// Job upload headers reuse the reviewed pipeline header builder; the job route
// additionally needs the audio media type, the interactive priority and a
// stable Idempotency-Key.
export function pipelineJobHeaders({ token, streamId, dedupMode = 'async', capture = {}, language = '', contentType, priority = PIPELINE_PRIORITY } = {}) {
  if (typeof contentType !== 'string' ||
      (!/^audio\/flac$/i.test(contentType) && !/^audio\/webm(?:;|$)/i.test(contentType))) {
    throw new Error('pipeline_job_media_type');
  }
  const headers = pipelineHeaders({ token, streamId, dedupMode, capture, language, priority });
  headers['content-type'] = contentType;
  if (typeof headers['idempotency-key'] !== 'string' || !/^[-A-Za-z0-9_.:]{1,160}$/.test(headers['idempotency-key'])) {
    throw new Error('pipeline_job_idempotency_required');
  }
  return headers;
}

// Stable, bounded view of one job state. Unknown strings are dropped rather
// than forwarded, and both snake_case and camelCase aliases are accepted.
export function classifyJobStage(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const correctedText = jobText(payload.correctedText) || jobText(payload.corrected_text);
  let draftText = jobText(payload.draftText) || jobText(payload.draft_text);
  const rawText = jobText(payload.text) || correctedText;
  if (!draftText) draftText = rawText;
  const text = rawText || draftText;
  let stage = PIPELINE_JOB_STAGES.includes(payload.stage) ? payload.stage : '';
  let status = PIPELINE_JOB_STATUSES.includes(payload.status) ? payload.status : '';
  if (!stage) {
    stage = status === 'done' ? 'done'
      : status === 'error' ? 'error'
      : status === 'cancelled' ? 'cancelled'
      : status === 'queued' ? 'queued'
      : draftText ? 'asr' : 'queued';
  }
  if (!status) {
    status = stage === 'done' ? 'done'
      : stage === 'error' ? 'error'
      : stage === 'cancelled' ? 'cancelled'
      : stage === 'queued' ? 'queued' : 'running';
  }
  const rawFallback = jobText(payload.fallback);
  const fallback = PIPELINE_JOB_FALLBACKS.includes(rawFallback) ? rawFallback : (rawFallback ? 'degraded' : 'none');
  const correction = { enabled: payload.correction?.enabled === true };
  const failed = status === 'error' || stage === 'error';
  return {
    stage,
    text,
    draftText,
    correctedText,
    fallback,
    dedup: sanitizeJobDedup(payload.dedup),
    correction,
    status,
    error: failed ? jobText(payload.error || payload.reason).slice(0, 200) : '',
  };
}

// The ASR stage is actioned through the same ownership rules as the old sync
// result: insert only an owned draft, otherwise offer a suggestion.
export function classifyJobAsr(classified, { sentText = null } = {}) {
  const text = String(classified?.draftText ?? classified?.text ?? '').trim();
  const fallback = typeof classified?.fallback === 'string' ? classified.fallback : 'none';
  const degraded = classified?.status === 'error' || fallback !== 'none';
  const duplicate = classified?.dedup?.status === 'duplicate';
  if (!text) return { kind: 'empty', text: '', degraded, duplicate };
  if (typeof sentText === 'string') {
    return { kind: text === sentText.trim() ? 'confirmed' : 'suggestion', text, degraded, duplicate };
  }
  return { kind: 'draft', text, degraded, duplicate };
}

// Decide what the late correction may do. Auto-replace is admissible only
// while the take still owns the composer and the draft is exactly the value
// the ASR stage wrote; any user edit (or an early send) becomes an offer.
export function correctionStageDecision({
  asrText = '', asrDraft = null, correctedText = '', sentText = null,
  ownsDraft = false, currentDraft = '',
} = {}) {
  const asr = String(asrText ?? '').trim();
  const corrected = String(correctedText ?? '').trim();
  const finalText = corrected || asr;
  if (!finalText) return { kind: 'empty', text: '' };
  if (typeof sentText === 'string') {
    return { kind: finalText === sentText.trim() ? 'confirmed' : 'suggestion', text: finalText };
  }
  if (!corrected) return { kind: 'keepAsr', text: asr };
  if (ownsDraft === true && typeof asrDraft === 'string' && currentDraft === asrDraft) {
    return { kind: finalText === asr ? 'confirmed' : 'replace', text: finalText };
  }
  return { kind: 'suggestion', text: finalText };
}

// A local failure after the ASR stage is a correction failure, never a reason
// to erase the draft that is already in the composer.
export function classifyJobFailure(error, { draftText = '', dedup = null } = {}) {
  const code = typeof error?.code === 'string' && /^pipeline_[a-z_]{1,40}$/.test(error.code)
    ? error.code
    : 'pipeline_job_error';
  return {
    stage: 'error',
    status: 'error',
    text: '',
    draftText: jobText(draftText),
    correctedText: '',
    fallback: 'gemma_error',
    dedup: sanitizeJobDedup(dedup),
    correction: { enabled: false },
    error: code,
  };
}

// The sync route is retried only when no job was accepted; replaying audio
// after a 202 would upload the same take twice.
export function shouldFallbackToSyncJob(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.jobAccepted === true) return false;
  if (error.code === 'pipeline_jobs_unsupported') return true;
  if (error.code === 'pipeline_idempotency_conflict' || error.code === 'cancelled') return false;
  return error.beforeAsr === true;
}

// --- exactly-once take insertion -------------------------------------------
// One take may commit its ASR text and its correction once. These helpers are
// pure and are the only place that owns the flags, so a repeated callback, a
// second finish or a duplicate poll cannot insert a second copy.
export function createTakeInsertion(takeId) {
  return {
    takeId: typeof takeId === 'string' ? takeId : '',
    asrApplied: false,
    asrText: '',
    asrDraft: null,
    asrRevision: null,
    correctionApplied: false,
    correctionText: '',
    asrStageHandled: false,
    correctionStageHandled: false,
  };
}

export function claimAsrStage(state) {
  if (!state || state.asrStageHandled === true) return false;
  state.asrStageHandled = true;
  return true;
}

export function claimCorrectionStage(state) {
  if (!state || state.correctionStageHandled === true) return false;
  state.correctionStageHandled = true;
  return true;
}

// An explicit user retry is the only way a take may action its stages again.
export function resetTakeStages(state) {
  if (!state) return false;
  state.asrStageHandled = false;
  state.correctionStageHandled = false;
  return true;
}

export function commitAsr(state, text, draft, revision) {
  if (!state || state.asrApplied === true) return false;
  state.asrApplied = true;
  state.asrText = String(text ?? '');
  state.asrDraft = typeof draft === 'string' ? draft : null;
  state.asrRevision = Number.isFinite(revision) ? revision : null;
  return true;
}

export function commitCorrection(state, text) {
  if (!state || state.correctionApplied === true) return false;
  state.correctionApplied = true;
  state.correctionText = String(text ?? '');
  return true;
}

// Insertion coordinates were captured against the pre-recording draft, so they
// are only admissible while the composer still holds exactly that string.
export function insertionAdmissible({ insertion, insertionDraft, currentDraft } = {}) {
  if (!insertion || !Number.isFinite(insertion.start) || !Number.isFinite(insertion.end)) return false;
  if (typeof insertionDraft !== 'string' || typeof currentDraft !== 'string') return false;
  if (insertion.start < 0 || insertion.end < insertion.start || insertion.end > insertionDraft.length) return false;
  return currentDraft === insertionDraft;
}

// The result of one insertText attempt, judged only by the draft itself. A
// changed draft is never retried blindly; an unchanged draft may be retried.
export function insertionOutcome({ beforeDraft, afterDraft, expected } = {}) {
  const before = typeof beforeDraft === 'string' ? beforeDraft : '';
  const after = typeof afterDraft === 'string' ? afterDraft : '';
  if (after !== before) {
    return {
      applied: true,
      retry: false,
      confirmed: typeof expected === 'string' && expected.length > 0 && after.includes(expected),
    };
  }
  return { applied: false, retry: true, confirmed: false };
}

// One measured composer insertion. `read()` returns the live draft snapshot,
// `insertText(value, span)` applies it and `captureInsertion()` offers the
// caret span. A changed draft is never retried; the fresh-caret path is
// admissible only when the draft is proven unchanged.
export function insertDraftOnce({
  text = '', insertion, insertionDraft,
  read, insertText, captureInsertion, decorate = (value) => value,
} = {}) {
  const measured = {
    method: 'none', beforeDraft: '', afterDraft: '', beforeRevision: null, afterRevision: null,
    applied: false, confirmed: false,
  };
  const clean = String(text ?? '').trim();
  if (typeof read !== 'function' || typeof insertText !== 'function' || clean.length === 0) return measured;
  const observe = (snapshot) => {
    measured.afterDraft = String(snapshot?.draft ?? '');
    measured.afterRevision = Number.isFinite(snapshot?.draftRev) ? snapshot.draftRev : null;
    const outcome = insertionOutcome({ beforeDraft: measured.beforeDraft, afterDraft: snapshot?.draft, expected: clean });
    measured.applied = outcome.applied;
    measured.confirmed = outcome.confirmed;
    return outcome;
  };
  const before = read();
  measured.beforeDraft = String(before?.draft ?? '');
  measured.beforeRevision = Number.isFinite(before?.draftRev) ? before.draftRev : null;
  if (insertionAdmissible({ insertion, insertionDraft, currentDraft: measured.beforeDraft })) {
    measured.method = 'insertion';
    try {
      insertText(decorate(clean, insertionDraft, insertion), insertion);
    } catch {
      // A throw can still leave a partial insertion; only the draft decides.
    }
    if (!observe(read()).retry) return measured;
    measured.method = 'fresh-insert-after-noop';
  } else {
    measured.method = 'fresh-insert';
  }
  const fresh = typeof captureInsertion === 'function' ? captureInsertion() : undefined;
  if (fresh) {
    try {
      insertText(decorate(clean, read()?.draft ?? measured.beforeDraft, fresh), fresh);
    } catch {
      // The post-state below still decides.
    }
  }
  observe(read());
  return measured;
}

// Stable, text-free fingerprint for comparing a raw payload with what the
// composer actually received. FNV-1a keeps it synchronous and allocation-light.
export function textFingerprint(value) {
  const text = String(value ?? '');
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= (text.charCodeAt(index) >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return { length: text.length, hash: hash.toString(16).padStart(8, '0') };
}

// One final commit gate per take. Text that already reached the composer is
// never inserted again: a late sync/direct result may only keep or replace it.
export function commitGate({ asrApplied = false, asrSendable = false, sentText = null } = {}) {
  if (typeof sentText === 'string') return { action: 'suggest', insert: false, replace: false };
  if (asrApplied === true) return { action: 'keep-asr', insert: false, replace: false };
  return { action: 'insert', insert: true, replace: false };
}

// A pipeline failure after the ASR draft was committed must not start a second
// final ASR: the take is already usable, only its correction failed.
export function fallbackDecision({ asrApplied = false, fallbackDirect = true } = {}) {
  if (asrApplied === true) return 'suppress-asr-applied';
  return fallbackDirect === true ? 'direct' : 'fail';
}

// Structural guard for the late correction: never replace a clean ASR draft
// with a payload that is just that draft repeated. The text is not rewritten
// or deleted; it stays available as an explicit suggestion.
export function correctionGuard({ asrText = '', correctedText = '', sentText = null } = {}) {
  const corrected = String(correctedText ?? '').trim();
  if (typeof sentText === 'string') return { allow: false, reason: 'sent', hint: null };
  if (!corrected) return { allow: false, reason: 'empty', hint: null };
  const correctedHint = draftDuplicateHint(corrected);
  const asrHint = draftDuplicateHint(asrText);
  if (correctedHint.hint === true && asrHint.hint === false) {
    return { allow: false, reason: 'structural_duplicate', hint: correctedHint };
  }
  return { allow: true, reason: '', hint: correctedHint };
}

// Diagnostics only: does the raw job text already contain a structural repeat?
// A legitimate repeated phrase is reported as a hint and never removed.
function hintTokens(value) {
  return String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

// Multiset overlap between two token lists: shared tokens / max size.
function tokenOverlap(left, right) {
  const bag = new Map();
  for (const token of right) bag.set(token, (bag.get(token) ?? 0) + 1);
  let shared = 0;
  for (const token of left) {
    const count = bag.get(token) ?? 0;
    if (count > 0) { shared += 1; bag.set(token, count - 1); }
  }
  return shared / Math.max(1, Math.max(left.length, right.length));
}

// Diagnostics only: does the text already contain a structural repeat? A
// repeated phrase in speech is reported as a hint and never removed. The
// near-duplicate case matters because the correction model re-renders the same
// utterance twice with small wording changes, which no exact match can catch.
export function draftDuplicateHint(value) {
  const text = String(value ?? '');
  const dense = text.replace(/\s+/g, ' ').trim();
  if (dense.length < 40) return { hint: false, reason: '', repeats: 1, unit: 0 };
  const sentences = dense.split(/(?<=[.!?…])\s+/u).map(part => part.trim()).filter(part => part.length >= 40);
  const seen = new Map();
  for (const sentence of sentences) {
    const count = (seen.get(sentence) ?? 0) + 1;
    seen.set(sentence, count);
    if (count >= 2) return { hint: true, reason: 'repeat_sentence', repeats: count, unit: sentence.length };
  }
  // Whole text or a large leading block repeated verbatim.
  for (let size = Math.floor(dense.length / 2); size >= 24; size = Math.floor(size * 0.75)) {
    if (dense.slice(0, size) === dense.slice(size, size * 2)) {
      return { hint: true, reason: 'repeat_prefix', repeats: 2, unit: size };
    }
  }
  // Three verbatim copies of the same block.
  {
    const third = Math.floor(dense.length / 3);
    if (third >= 16) {
      const unit = dense.slice(0, third);
      if (dense.slice(third, third * 2) === unit && dense.slice(third * 2, third * 3) === unit) {
        return { hint: true, reason: 'repeat_prefix', repeats: 3, unit: third };
      }
    }
  }
  // Near-duplicate: two consecutive halves that carry the same words in a
  // slightly different wording ("какую последовательность" vs "какой
  // последовательности"). Both halves must be comparable in size and share
  // most tokens, otherwise a normal expansion or a genuine repeat is left alone.
  const words = hintTokens(dense);
  // Three near-duplicate blocks: each third of the text repeats the others.
  if (words.length >= 18) {
    const third = Math.floor(words.length / 3);
    const chunks = [words.slice(0, third), words.slice(third, third * 2), words.slice(third * 2, third * 3)];
    const minLength = Math.min(...chunks.map(chunk => chunk.length));
    const maxLength = Math.max(...chunks.map(chunk => chunk.length));
    const balanced = minLength / maxLength >= 0.7;
    const pairings = [tokenOverlap(chunks[0], chunks[1]), tokenOverlap(chunks[1], chunks[2]), tokenOverlap(chunks[0], chunks[2])];
    if (balanced && Math.min(...pairings) >= 0.68) {
      return { hint: true, reason: 'near_triple', repeats: 3, unit: third };
    }
  }
  if (words.length >= 12) {
    const half = Math.floor(words.length / 2);
    const first = words.slice(0, half);
    const second = words.slice(words.length - half);
    const balance = Math.min(first.length, second.length) / Math.max(first.length, second.length);
    if (balance >= 0.7 && tokenOverlap(first, second) >= 0.68) {
      return { hint: true, reason: 'near_duplicate', repeats: 2, unit: second.length };
    }
  }
  return { hint: false, reason: '', repeats: 1, unit: 0 };
}


// Create + poll one ASR-first job. Resolves as soon as the final ASR draft is
// available; the returned completion promise keeps polling for the correction
// and acks the job. Poll failures only ever retry GET; a lost upload response
// is retried with the same Idempotency-Key and the same audio body.
export async function runPipelineJob(options = {}) {
  const {
    body, contentType, streamId, dedupMode = 'async', capture = {}, language = '', priority = PIPELINE_PRIORITY,
    ticket, request, onAsrStage, onCorrectionStage, onJobCreated, signal,
  } = options;
  const pollMs = Number.isFinite(options.pollMs) ? Math.max(1, options.pollMs) : PIPELINE_JOB_POLL_MS;
  const maxPollMs = Number.isFinite(options.maxPollMs) ? Math.max(pollMs, options.maxPollMs) : PIPELINE_JOB_MAX_MS;
  const maxUploads = Number.isInteger(options.maxUploads) && options.maxUploads > 0 ? options.maxUploads : PIPELINE_JOB_UPLOAD_ATTEMPTS;
  const maxPollFailures = Number.isInteger(options.maxPollFailures) && options.maxPollFailures > 0 ? options.maxPollFailures : PIPELINE_JOB_POLL_FAILURES;
  const maxTokenRefreshes = Number.isInteger(options.maxTokenRefreshes) && options.maxTokenRefreshes > 0 ? options.maxTokenRefreshes : PIPELINE_JOB_TOKEN_REFRESHES;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const delay = typeof options.delay === 'function'
    ? options.delay
    : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (typeof ticket !== 'function' || typeof request !== 'function') throw new Error('pipeline_job_invalid');
  if (body === undefined || body === null) throw new Error('pipeline_job_audio_required');
  if (typeof contentType !== 'string' ||
      (!/^audio\/flac$/i.test(contentType) && !/^audio\/webm(?:;|$)/i.test(contentType))) {
    throw new Error('pipeline_job_media_type');
  }
  const check = () => { if (signal?.aborted) throw pipelineError(499, 'cancelled'); };
  const pause = (ms) => Promise.resolve(delay(ms));

  let auth = await ticket(false);
  if (!auth?.token || !auth?.baseUrl) throw pipelineError(502, 'pipeline_token_invalid');
  let tokenRefreshes = 0;
  const refresh = async () => {
    if (tokenRefreshes >= maxTokenRefreshes) throw pipelineError(401, 'pipeline_unauthorized');
    tokenRefreshes += 1;
    auth = await ticket(true);
    if (!auth?.token || !auth?.baseUrl) throw pipelineError(502, 'pipeline_token_invalid');
    return auth;
  };
  // The interactive lane must survive every leg of the job lifecycle: create,
  // poll and ack each carry the same reviewed priority value.
  const jobPriority = pipelinePriority(priority);
  const uploadHeaders = () => pipelineJobHeaders({
    token: auth.token, streamId: streamId ?? auth.streamId, dedupMode, capture, language, contentType, priority: jobPriority,
  });
  const pollHeaders = () => ({
    authorization: 'Bearer ' + auth.token,
    accept: 'application/json',
    'x-asr-priority': jobPriority,
    ...(pipelineStreamIdValue(streamId) ? { 'x-stream-id': streamId } : {}),
  });

  // 1. Create the job. A 404 means the server has no job route yet; the caller
  // then keeps the reviewed sync upload as its fallback.
  let id = null;
  let uploads = 0;
  while (id === null) {
    check();
    const response = await request({
      method: 'POST', url: pipelineJobEndpoint(auth.baseUrl), headers: uploadHeaders(), body, signal,
    });
    const status = jobStatusOf(response);
    if (status === 202 || status === 200 || status === 201) {
      const candidate = jobPayload(response)?.id;
      if (typeof candidate !== 'string' || !PIPELINE_JOB_ID.test(candidate)) {
        throw jobMark(pipelineError(502, 'pipeline_job_invalid'), true);
      }
      id = candidate;
      break;
    }
    if (status === 401) { await refresh(); continue; }
    if (status === 404) throw jobMark(pipelineError(404, 'pipeline_jobs_unsupported'), true);
    if (status === 409) throw jobMark(pipelineError(409, 'pipeline_idempotency_conflict'), true);
    if (jobRetryableStatus(status)) {
      uploads += 1;
      if (uploads >= maxUploads) {
        throw jobMark(pipelineError(status || 0, pipelineErrorCode(status, jobPayload(response))), true);
      }
      await pause(jobBackoff(uploads, pollMs));
      continue;
    }
    throw jobMark(pipelineError(status, pipelineErrorCode(status, jobPayload(response))), true);
  }
  try { onJobCreated?.(id); } catch { /* Observers cannot break the upload. */ }

  // 2. Poll for the ASR draft. 401 refreshes the short-lived Host token; other
  // failures retry GET with backoff and never re-upload the audio.
  let failures = 0;
  const pullStage = async () => {
    for (;;) {
      check();
      const response = await request({
        method: 'GET', url: pipelineJobUrl(auth.baseUrl, id), headers: pollHeaders(), signal,
      });
      const status = jobStatusOf(response);
      if (status === 401) { await refresh(); continue; }
      if (status === 404) throw jobMark(pipelineError(404, 'pipeline_job_missing'), false);
      if (jobRetryableStatus(status)) {
        failures += 1;
        if (failures > maxPollFailures) {
          throw jobMark(pipelineError(status || 0, pipelineErrorCode(status, jobPayload(response))), false);
        }
        await pause(jobBackoff(failures, pollMs));
        continue;
      }
      if (status < 200 || status >= 300) {
        throw jobMark(pipelineError(status, pipelineErrorCode(status, jobPayload(response))), false);
      }
      failures = 0;
      const classified = classifyJobStage(jobPayload(response));
      if (!classified) {
        failures += 1;
        if (failures > maxPollFailures) throw jobMark(pipelineError(502, 'pipeline_job_invalid'), false);
        await pause(jobBackoff(failures, pollMs));
        continue;
      }
      return classified;
    }
  };

  const deadline = now() + maxPollMs;
  let lastStage = null;
  let asrStage = null;
  while (asrStage === null) {
    check();
    if (now() > deadline) throw jobMark(pipelineError(504, 'pipeline_timeout'), false);
    const classified = await pullStage();
    lastStage = classified;
    if (classified.status === 'error' || classified.stage === 'error' || classified.status === 'cancelled') {
      throw jobMark(pipelineError(502, 'pipeline_job_error'), false);
    }
    const asrReady = (classified.stage === 'asr' && classified.draftText.length > 0) ||
      classified.stage === 'correcting' ||
      classified.status === 'done';
    if (asrReady) {
      asrStage = { ...classified, draftText: classified.draftText };
      break;
    }
    await pause(pollMs);
  }
  try { onAsrStage?.(asrStage); } catch { /* Observers cannot break the poll. */ }

  // 3. Keep polling for the correction in the background; the take is already
  // usable. Ack only after the terminal state, so the server can release the
  // audio and the job record.
  const completionDeadline = now() + maxPollMs;
  const ackJob = async () => {
    if (signal?.aborted) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request({
        method: 'POST',
        url: pipelineJobUrl(auth.baseUrl, id, 'ack'),
        headers: { ...pollHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ ok: true }),
        signal,
      });
      if (jobStatusOf(response) !== 401) return;
      await refresh();
    }
  };
  const completion = (async () => {
    try {
      let classified = lastStage;
      let finalStage = null;
      while (finalStage === null) {
        check();
        if (now() > completionDeadline) throw jobMark(pipelineError(504, 'pipeline_timeout'), false);
        if (classified?.status === 'done' || classified?.stage === 'done') {
          finalStage = classified;
          break;
        }
        if (classified?.status === 'error' || classified?.stage === 'error') {
          throw jobMark(pipelineError(502, 'pipeline_job_error'), false);
        }
        await pause(pollMs);
        classified = await pullStage();
      }
      try { onCorrectionStage?.(finalStage); } catch { /* Observer only. */ }
      try { await ackJob(); } catch { /* The job TTL cleans up. */ }
      return finalStage;
    } catch (error) {
      if (error?.code === 'cancelled' || signal?.aborted) return null;
      const failure = classifyJobFailure(error, { draftText: asrStage.draftText, dedup: lastStage?.dedup ?? null });
      try { onCorrectionStage?.(failure); } catch { /* Observer only. */ }
      return failure;
    }
  })();
  void completion.catch(() => {});
  return { id, asr: asrStage, completion };
}


// --- manual insert ledger (pending / correction chips) ---------------------
// A take gets at most ONE manual insert transaction, from one source. The
// ledger is independent from the UI phase: a second click that sees
// applying/applied cannot touch the composer.
export function createManualInsertState(takeId) {
  return {
    takeId: typeof takeId === 'string' ? takeId : '',
    status: 'idle', // idle | applying | applied | blocked | rejected
    source: null,   // pending | correction | null
    clicks: 0,
    pendingApplied: false,
    correctionApplied: false,
    appliedText: '',
    appliedRevision: null,
    beforeRevision: null,
    afterRevision: null,
    composerBeforeLength: null,
    composerAfterLength: null,
    reason: '',
  };
}

export function beginManualInsert(state, source) {
  if (!state || state.status !== 'idle') return false;
  if (source !== 'pending' && source !== 'correction') return false;
  state.status = 'applying';
  state.source = source;
  return true;
}

export function finishManualInsert(state, outcome = {}) {
  if (!state || state.status !== 'applying') return false;
  const ok = outcome.ok === true;
  const reason = ok ? '' : String(outcome.reason ?? 'rejected');
  state.status = ok ? 'applied' : (reason === 'structural_duplicate' || reason === 'blocked' ? 'blocked' : 'rejected');
  state.reason = reason;
  state.beforeRevision = Number.isFinite(outcome.beforeRevision) ? outcome.beforeRevision : null;
  state.afterRevision = Number.isFinite(outcome.revision) ? outcome.revision : null;
  state.composerBeforeLength = Number.isFinite(outcome.beforeLength) ? outcome.beforeLength : null;
  state.composerAfterLength = Number.isFinite(outcome.afterLength) ? outcome.afterLength : null;
  if (ok) {
    state.appliedText = String(outcome.text ?? '');
    state.appliedRevision = state.afterRevision;
    state.pendingApplied = state.source === 'pending';
    state.correctionApplied = state.source === 'correction';
  }
  return true;
}

export function manualInsertEnabled(state) {
  return Boolean(state) && state.status === 'idle';
}
