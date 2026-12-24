import { NATIVE_RETRY_DEFAULT } from '../retry-policy.js';
import { qualifies as isQuotaRecoveryCandidate } from '../quota/recovery.js';

/** Restore trusted facts Pi may have flattened into prose. */
export function classifyObservedFailure(failure, { httpStatus: status, cloud }) {
  // Do not overwrite already-classified failures or infer short-term throttle
  // from HTTP 429, which can denote exhausted quota rather than a transient.
  if (failure.code !== 'PI_AI_ERROR' || (failure.status !== undefined && failure.status !== status)) return failure;
  if (status === 408) return { ...failure, code: 'TIMEOUT', status };
  if ([500, 502, 503, 504].includes(status)) return { ...failure, code: 'SERVER', status };
  if (status === 200 && cloud?.statelessSse && cloud.providerFailureCode && !isQuotaRecoveryCandidate(failure, status)) {
    return { ...failure, code: cloud.providerFailureCode };
  }
  return failure;
}

function isClientRejection(status, code) {
  return status >= 400 && status < 500 && !(status === 408 && code === 'TIMEOUT') && !(status === 429 && code === 'RATE_LIMIT');
}

/** Admit safe stateless Cloud retries; DSH still owns every attempt, delay, and limit. */
export function createCloudRetryGate() {
  const attempts = new WeakMap();
  const pendingScopes = new WeakMap();
  return {
    // Record provenance at the adapter, decide from the final typed DSH failure.
    // True means this failure must not be considered for quota parking.
    observeFailure(turnSignal, signal, state, emitted, source, originalCode) {
      if (!turnSignal) return false;
      const cloud = state.cloud, boundary = cloud?.terminalKind;
      const guarded = Boolean(cloud && (emitted || cloud.lateFailure || boundary === 'completion' || boundary === 'blocked'));
      attempts.set(turnSignal, {
        signal, scope: state.scope, httpStatus: state.httpStatus, emitted, source, boundary, guarded, originalCode,
        stateless: cloud?.statelessSse === true, lateFailure: Boolean(cloud?.lateFailure), providerFailureCode: cloud?.providerFailureCode,
      });
      return guarded || signal.aborted || source === 'local';
    },
    /** null: use normal handling; false: stop; true: delegate solely to native retry. */
    decide({ signal, failure }) {
      const attempt = attempts.get(signal);
      if (!attempt) return null;
      attempts.delete(signal);
      const retryable = NATIVE_RETRY_DEFAULT.retryableCodes.includes(failure.code);
      if (signal.aborted || attempt.signal.aborted || attempt.lateFailure || attempt.source === 'local' ||
          attempt.boundary === 'blocked' || (retryable && (isClientRejection(attempt.httpStatus, failure.code) || isClientRejection(failure.status, failure.code)))) return false;
      if (attempt.boundary === 'failure' && (attempt.source !== 'finish' || (retryable && failure.code !== attempt.providerFailureCode))) return false;
      if (attempt.boundary === 'quota') {
        return !attempt.emitted && attempt.source === 'finish' && failure.code === 'PI_AI_ERROR' ? null : false;
      }
      if (!attempt.guarded) {
        if (retryable) pendingScopes.set(signal, attempt.scope);
        return null; // Preserve the existing rate-limit/quota path before output.
      }
      if (!retryable || !attempt.stateless || attempt.httpStatus !== 200 || (failure.status !== undefined && failure.status !== 200)) return false;
      if (attempt.boundary === 'untyped-failure' && !(attempt.source === 'finish' && attempt.originalCode === 'PI_AI_ERROR' && failure.code === 'SERVER')) {
        return false; // Only an installed normalizer's explicit upgrade, not Pi's loose text classification.
      }
      if (failure.code === 'EMPTY_RESPONSE') {
        // A degenerate, truly empty successful terminal is already a native retry class.
        if (attempt.emitted || attempt.source !== 'finish' || attempt.boundary !== 'completion') return false;
      } else if (attempt.boundary === 'completion') {
        return false; // never retry local processing/cleanup after a raw terminal event
      }
      pendingScopes.set(signal, attempt.scope);
      return true;
    },
    admitScope(turnSignal, scope) {
      const expected = pendingScopes.get(turnSignal);
      if (expected !== undefined && expected !== scope) return false;
      pendingScopes.delete(turnSignal);
      return true;
    },
  };
}
