import https from 'node:https';
import { lstat, open } from 'node:fs/promises';
import { win32 } from 'node:path';
import { randomBytes } from 'node:crypto';
import { RigError, createNodeResolver, loadCa, resolveBaseUrl } from './rig-endpoints.mjs';

export { RigError };

export const MODEL = 'qwen3-asr-1.7b';
// The Browser may receive these stable public codes, never the remote message
// or an arbitrary string copied from an upstream response.
const upstreamCodes = new Set([
 'unauthorized', 'upload_busy', 'upload_timeout', 'queue_full', 'work_full', 'delivery_full',
 'draining', 'resource_wait', 'worker_unavailable', 'interrupted', 'cancelled',
 'idempotency_conflict', 'result_erased', 'native_empty', 'native_http', 'native_incomplete',
 'native_protocol', 'native_transport', 'processing_failed', 'invalid_media', 'duration_limit', 'file_too_large',
]);

function upstreamError(status, body) {
 try {
  const error = JSON.parse(body)?.error;
  if(error?.type === 'asr_error' && upstreamCodes.has(error.code)) return new RigError(status, error.code);
 } catch { /* Invalid/foreign/gateway error bodies stay opaque. */ }
 return new RigError(status, 'gateway_refused');
}

export function localPath(path) {
 if(typeof path!=='string'||!win32.isAbsolute(path)||path.startsWith('\\')||path.includes('\0')||!/^([a-z]:)[/\\]/i.test(path))throw new RigError(503,'local_path_required');
 return path;
}
export function parseSecret(text,format='raw') {
 if(!['raw','env'].includes(format)||typeof text!=='string'||Buffer.byteLength(text)>65536)throw new RigError(503,'secret_file_invalid');
 const grammar=format==='env'?/^[A-Z][A-Z0-9_]{1,63}=([A-Za-z0-9_.~+/=-]{16,4096})(?:\r\n|\n)?$/:/^([A-Za-z0-9_.~+/=-]{16,4096})(?:\r\n|\n)?$/;
 const match=text.match(grammar);if(!match||match[0]!==text)throw new RigError(503,'secret_file_invalid');return match[1];
}
function sameSecretIdentity(a,b){return ['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k])}
export async function readSecret(path,format='raw',dependencies={}) {
 localPath(path);if(!['raw','env'].includes(format))throw new RigError(503,'secret_file_invalid');
 const fs=dependencies.fs??{lstat,open};let handle;
 const valid=st=>st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size>=16&&st.size<=(format==='raw'?4098:65536);
 try{
  const before=await fs.lstat(path);if(!valid(before))throw Error();
  handle=await fs.open(path,'r');const opened=await handle.stat();if(!valid(opened)||!sameSecretIdentity(before,opened))throw Error();
  const data=Buffer.alloc(65537);let bytes=0;
  while(bytes<data.length){const result=await handle.read(data,bytes,data.length-bytes,bytes);if(!result.bytesRead)break;bytes+=result.bytesRead}
  if(bytes>65536||bytes!==opened.size)throw Error();
  const after=await handle.stat(),named=await fs.lstat(path);
  if(!valid(after)||!valid(named)||!sameSecretIdentity(opened,after)||!sameSecretIdentity(after,named))throw Error();
  return parseSecret(data.subarray(0,bytes).toString('utf8'),format);
 }catch{throw new RigError(503,'secret_file_invalid')}finally{if(handle)try{await handle.close()}catch{}}
}
// ASR farm scheduling lanes. The DSH dictation routes are interactive by
// definition; an older client that omits the header still gets that lane.
export const ASR_PRIORITIES = ['interactive', 'bulk'];
export function asrPriority(value, fallback = 'interactive') {
 return ASR_PRIORITIES.includes(value) ? value : (ASR_PRIORITIES.includes(fallback) ? fallback : 'interactive');
}
export function transcriptionMetadata(headers) {
 const phase=headers['x-asr-phase'],id=headers['x-asr-utterance-id'],generation=headers['x-asr-generation'];
 if(!['preview','final'].includes(phase)||typeof id!=='string'||!/^[-A-Za-z0-9_.:]{1,120}$/.test(id)||typeof generation!=='string'||!/^\d{1,15}$/.test(generation))throw new RigError(400,'capture_metadata_required');
 const key=headers['idempotency-key'];
 if(typeof key!=='string'||!/^[-A-Za-z0-9_.:]{1,160}$/.test(key))throw new RigError(400,'idempotency_required');
 const priority=headers['x-asr-priority'];
 if(priority!==undefined&&!ASR_PRIORITIES.includes(priority))throw new RigError(400,'asr_priority_invalid');
 return {'X-ASR-Priority':priority===undefined?'interactive':priority,'X-ASR-Class':'interactive','X-ASR-Phase':phase,'X-ASR-Utterance-ID':id,'X-ASR-Generation':generation,'Idempotency-Key':key};
}
export function multipart(file,metadata={}) {
 if(!Buffer.isBuffer(file)||file.length<4||file.subarray(0,4).toString()!=='fLaC')throw new RigError(400,'compressed_flac_required');
 const boundary='dsh-asr-'+randomBytes(18).toString('hex');
 const body=Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${MODEL}\r\n--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\nauto\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="dictation.flac"\r\nContent-Type: audio/flac\r\n\r\n`),file,Buffer.from(`\r\n--${boundary}--\r\n`)]);
 return {body,headers:{...metadata,'Content-Type':`multipart/form-data; boundary=${boundary}`}};
}
export function legacyRigError() {
 const error = new RigError(503, 'legacy_rig_config');
 error.message = 'Rig ASR: legacy_rig_config (remove rig.peer / rig.tailscalePath / rig.tailscaleSha256; set node and rig.caFile)';
 return error;
}
export function createRigTransport(config = {}, dependencies = {}) {
 const cfg = config ?? {};
 if (cfg.peer !== undefined || cfg.tailscalePath !== undefined || cfg.tailscaleSha256 !== undefined) throw legacyRigError();
 const request = dependencies.request ?? https.request;
 const secret = dependencies.secret ?? (() => readSecret(cfg.secretFile, cfg.secretFormat));
 const resolve = dependencies.resolve ?? dependencies.resolver ?? dependencies.nodeResolver ??
  createNodeResolver(dependencies.lookup ? { lookup: dependencies.lookup } : {});
 const caLoader = dependencies.caLoader ?? ((file) => loadCa(file));
 async function loadTransportCa() {
  if (dependencies.ca !== undefined) return dependencies.ca;
  try {
   const ca = await caLoader(cfg.caFile);
   if (!ca) throw new RigError(503, 'ca_file_invalid');
   return ca;
  } catch (error) {
   if (error instanceof RigError) throw error;
   throw new RigError(503, 'ca_file_invalid');
  }
 }
 async function json(method, path, body, headers = {}, signal) {
  if (!['/asr/status', '/asr/prepare', '/asr/pool', '/v1/audio/transcriptions'].includes(path) && !/^\/asr\/jobs\/[-A-Za-z0-9_]{1,80}\/ack$/.test(path)) throw new RigError(400, 'route_not_allowed');
  if (signal?.aborted) throw new RigError(499, 'cancelled');
  const baseUrl = resolveBaseUrl({ node: cfg.node, override: cfg.baseUrl, allowInsecureHttp: cfg.allowInsecureHttp === true });
  const hostname = baseUrl.hostname;
  const port = baseUrl.port ? Number(baseUrl.port) : (baseUrl.protocol === 'https:' ? 443 : 80);
  let resolved;
  try { resolved = await resolve(hostname); } catch (error) {
   if (error instanceof RigError) throw error;
   throw new RigError(502, 'transport_failed');
  }
  const resolvedAddresses = (Array.isArray(resolved) ? resolved : []).filter(value => typeof value === 'string' && value);
  if (!resolvedAddresses.length) throw new RigError(502, 'transport_failed');
  const ca = baseUrl.protocol === 'https:' ? await loadTransportCa() : undefined;
  const token = await secret(); if (signal?.aborted) throw new RigError(499, 'cancelled');
  return new Promise((resolvePromise, reject) => {
   let req, done = false;
   const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); err ? reject(err) : resolvePromise(value); };
   const abort = () => { finish(new RigError(499, 'cancelled')); req?.destroy(); };
   const timeout = path === '/v1/audio/transcriptions' ? (headers['X-ASR-Phase'] === 'preview' ? 25000 : 250000) : 15000;
   const timer = setTimeout(() => { finish(new RigError(504, 'timeout')); req?.destroy(); }, timeout);
   try {
    req = request({
     protocol: baseUrl.protocol, hostname, port, path, method, agent: false,
     ...(baseUrl.protocol === 'https:' ? { servername: hostname, ca } : {}),
     headers: { ...headers, Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Length': body.length } : {}) },
    }, res => {
     const status = res.statusCode;
     const refused = Number.isInteger(status) && status >= 400 && status <= 599;
     const fallback = () => new RigError(refused ? status : 502, 'gateway_refused');
     if (!refused && !(status >= 200 && status < 300)) {
      finish(fallback()); res.destroy(); return; // Never follow redirects.
     }
     const chunks = []; let bytes = 0;
     res.on('data', chunk => {
      if (done) return;
      bytes += chunk.length;
      if (bytes > (refused ? 16384 : 2 * 1024 * 1024)) {
       finish(refused ? fallback() : new RigError(502, 'response_limit')); res.destroy();
      } else chunks.push(chunk);
     });
     const broken = () => finish(refused ? fallback() : new RigError(502, 'response_failed'));
     res.on('error', broken);
     res.on('close', broken);
     res.on('end', () => {
      if (done) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (refused) { finish(upstreamError(status, text)); return; }
      try { const parsed = JSON.parse(text); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error(); finish(null, parsed); }
      catch { finish(new RigError(502, 'response_invalid')); }
     });
    });
   } catch { finish(new RigError(502, 'transport_failed')); return; }
   req.on('socket', socket => {
    const check = () => {
     const ip = typeof socket.remoteAddress === 'string' ? socket.remoteAddress.replace(/^::ffff:/, '') : '';
     if (!resolvedAddresses.includes(ip) || socket.remotePort !== port) {
      try { req.destroy(); } catch { /* Already gone. */ }
      finish(new RigError(503, 'connected_peer_mismatch'));
     }
    };
    if (!socket.connecting) { check(); return; }
    if (typeof socket.once !== 'function') { check(); return; }
    if (socket.encrypted === false) socket.once('connect', check);
    else if (socket.encrypted === true) socket.once('secureConnect', check);
    else { socket.once('secureConnect', check); socket.once('connect', check); }
   });
   req.on('error', () => finish(new RigError(502, 'transport_failed')));
   signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) { abort(); return; } req.end(body);
  });
 }
 return {
  status: () => json('GET', '/asr/status'), prepare: () => json('POST', '/asr/prepare'), pool: () => json('GET', '/asr/pool'),
  ack: id => { if (typeof id !== 'string' || !/^[-A-Za-z0-9_]{1,80}$/.test(id)) throw new RigError(502, 'job_id_invalid'); return json('POST', `/asr/jobs/${id}/ack`); },
  configure: settings => json('PUT', '/asr/pool', Buffer.from(JSON.stringify(settings)), { 'Content-Type': 'application/json' }),
  transcribe: (flac, metadata, signal) => { const form = multipart(flac, metadata); return json('POST', '/v1/audio/transcriptions', form.body, form.headers, signal); },
 };
}
