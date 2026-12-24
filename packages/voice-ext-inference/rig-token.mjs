// Host-side pipeline token: a short-lived HS256 bearer token. The Host signs
// it with a file-backed secret; the pipeline server verifies it before it
// forwards audio to the pipeline. The browser only ever holds the token
// (TTL <= 120s), never the secret and never the long-lived service key.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PIPELINE_TOKEN_SCOPE = 'pipeline:transcribe';
export const PIPELINE_TOKEN_AUDIENCE = 'dsh-voice-pipeline';
export const PIPELINE_TOKEN_ISSUER = 'dsh-voice-ext-inference';
export const PIPELINE_TOKEN_TTL_SECONDS = 120;
export const PIPELINE_TOKEN_MIN_TTL = 60;
export const PIPELINE_TOKEN_MAX_TTL = 120;

const PART = /^[A-Za-z0-9_-]{2,16384}$/;
const STREAM_ID = /^[-A-Za-z0-9_.:]{1,64}$/;
const ORIGIN = /^(?:https?:\/\/[A-Za-z0-9._:-]{1,255}|dsh-app:\/\/app)$/;

export class TokenError extends Error {
  constructor(code) { super(`pipeline token: ${code}`); this.code = code; }
}

export function base64url(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hmac(secret, data) {
  return createHmac('sha256', Buffer.from(String(secret), 'utf8')).update(data).digest();
}

function equal(left, right) {
  return left.length === right.length && timingSafeEqual(left, right);
}

export function pipelineTokenOrigin(req) {
  const header = req?.headers?.origin;
  if (typeof header === 'string' && header.length > 0) {
    if (!ORIGIN.test(header)) throw new TokenError('token_origin');
    return header;
  }
  const referer = req?.headers?.referer;
  if (typeof referer === 'string' && /^dsh-app:\/\/app(?:\/|$)/.test(referer)) return 'dsh-app://app';
  const host = req?.headers?.host;
  if (typeof host !== 'string' || !/^[A-Za-z0-9._:[\]-]{1,255}$/.test(host)) throw new TokenError('token_origin');
  return `${req?.socket?.encrypted ? 'https' : 'http'}://${host}`;
}

// claims are deliberately small: origin + optional streamId + scope + exp.
export function signPipelineToken({ secret, origin, streamId, ttlSeconds = PIPELINE_TOKEN_TTL_SECONDS, now = Date.now(), nonce } = {}) {
  if (typeof secret !== 'string' || secret.length < 16 || secret.length > 4096) throw new TokenError('token_secret');
  if (typeof origin !== 'string' || !ORIGIN.test(origin)) throw new TokenError('token_origin');
  if (streamId !== undefined && (typeof streamId !== 'string' || !STREAM_ID.test(streamId))) throw new TokenError('token_stream');
  const ttl = Number.isInteger(ttlSeconds) ? Math.min(PIPELINE_TOKEN_MAX_TTL, Math.max(PIPELINE_TOKEN_MIN_TTL, ttlSeconds)) : PIPELINE_TOKEN_TTL_SECONDS;
  const issued = Math.floor(now / 1000);
  const claims = {
    iss: PIPELINE_TOKEN_ISSUER,
    aud: PIPELINE_TOKEN_AUDIENCE,
    sub: 'browser',
    iat: issued,
    exp: issued + ttl,
    jti: typeof nonce === 'string' && /^[a-f0-9]{8,64}$/.test(nonce) ? nonce : randomBytes(12).toString('hex'),
    origin,
    scope: PIPELINE_TOKEN_SCOPE,
    ...(streamId === undefined ? {} : { sid: streamId }),
  };
  const header = { alg: 'HS256', typ: 'JWT' };
  const signing = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const token = `${signing}.${base64url(hmac(secret, signing))}`;
  return { token, claims, expiresAt: claims.exp * 1000 };
}

export function readPipelineTokenClaims(token) {
  if (typeof token !== 'string') throw new TokenError('token_malformed');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some(part => !PART.test(part))) throw new TokenError('token_malformed');
  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new TokenError('token_malformed');
  }
  if (header?.alg !== 'HS256' || header?.typ !== 'JWT') throw new TokenError('token_algorithm');
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new TokenError('token_malformed');
  return { header, claims, signing: `${parts[0]}.${parts[1]}`, signature: parts[2] };
}

// The verifier a gateway (or a test) needs: signature, lifetime, audience,
// scope, origin and stream id. Rejections never reveal which secret was used.
export function verifyPipelineToken(token, { secret, now = Date.now(), origin, streamId, scope = PIPELINE_TOKEN_SCOPE, skewSeconds = 30 } = {}) {
  if (typeof secret !== 'string' || secret.length < 16) throw new TokenError('token_secret');
  const parsed = readPipelineTokenClaims(token);
  const expected = hmac(secret, parsed.signing);
  const actual = Buffer.from(parsed.signature, 'base64url');
  if (!equal(expected, actual)) throw new TokenError('token_signature');
  const claims = parsed.claims;
  if (claims.iss !== PIPELINE_TOKEN_ISSUER || claims.aud !== PIPELINE_TOKEN_AUDIENCE) throw new TokenError('token_audience');
  if (claims.scope !== scope) throw new TokenError('token_scope');
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isInteger(claims.exp) || claims.exp <= nowSeconds) throw new TokenError('token_expired');
  if (Number.isInteger(claims.iat) && claims.iat > nowSeconds + skewSeconds) throw new TokenError('token_issued_in_future');
  if (typeof claims.origin !== 'string' || !ORIGIN.test(claims.origin)) throw new TokenError('token_origin');
  if (typeof origin === 'string' && claims.origin !== origin) throw new TokenError('token_origin_mismatch');
  if (typeof streamId === 'string' && claims.sid !== streamId) throw new TokenError('token_stream_mismatch');
  return claims;
}


