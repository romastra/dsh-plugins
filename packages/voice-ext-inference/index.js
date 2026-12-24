/** Staged Rig adapter. No deployment or local-worker fallback side effects. */
import { assertSameOrigin, readBody, HttpError } from './local-legacy.js';
import { createRigTransport, legacyRigError, readSecret, localPath, RigError, MODEL, transcriptionMetadata } from './rig-transport.mjs';
import { normalizeNode, resolveBaseUrl, createNodeResolver, loadCa } from './rig-endpoints.mjs';
import { createFlacEncoder } from './pcm-flac.mjs';
import { RIG_MAX_RECORDING_SECONDS, RIG_WINDOW_SECONDS } from './recording-limit.mjs';
import { signPipelineToken, pipelineTokenOrigin, PIPELINE_TOKEN_SCOPE, PIPELINE_TOKEN_MIN_TTL, PIPELINE_TOKEN_MAX_TTL } from './rig-token.mjs';
export const inject=['webServer'];
export const VERSION='1.4.2';
const ROUTE='/local-parakeet';
const PIPELINE_KEYS=['enabled','baseUrl','tokenPath','tokenSecretFile','tokenTtlSeconds','timeoutMs','dedupMode','earlySend','asyncFinal','codec','fallbackDirectAsr','maxRecordingSeconds','allowInsecureHttp'];
function json(res,status,payload){if(res.destroyed||res.writableEnded)return;const body=Buffer.from(JSON.stringify(payload));res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(body)}
export function validatePool(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Object.keys(raw).length||Object.keys(raw).some(k=>!['bulk_workers','interactive_workers','bulk_gpu_ids','interactive_gpu_ids'].includes(k)))throw new RigError(400,'pool_invalid');
 const out={};for(const key of ['bulk_workers','interactive_workers'])if(raw[key]!==undefined){if(!Number.isInteger(raw[key])||raw[key]<0||raw[key]>13)throw new RigError(400,'pool_invalid');out[key]=raw[key]}
 let ids=[];for(const key of ['bulk_gpu_ids','interactive_gpu_ids'])if(raw[key]!==undefined){if(!Array.isArray(raw[key])||raw[key].some(n=>!Number.isInteger(n)||n<0||n>12))throw new RigError(400,'pool_invalid');ids.push(...raw[key]);out[key]=raw[key];const count=key==='bulk_gpu_ids'?'bulk_workers':'interactive_workers';if(out[count]!==undefined&&out[count]!==raw[key].length)throw new RigError(400,'pool_invalid')}
 if(new Set(ids).size!==ids.length||(raw.bulk_workers??raw.bulk_gpu_ids?.length??0)+(raw.interactive_workers??raw.interactive_gpu_ids?.length??0)>13)throw new RigError(400,'pool_invalid');return out;
}
export function safePool(raw={}){
 const config={};for(const k of ['bulk_workers','interactive_workers','bulk_gpu_ids','interactive_gpu_ids'])if(raw.config?.[k]!==undefined)config[k]=raw.config[k];
 return {config,workers:Array.isArray(raw.workers)?raw.workers.slice(0,13).map(w=>({worker_id:String(w.worker_id??'').slice(0,80),gpu:w.gpu,role:w.role==='interactive'?'interactive':'bulk',state:String(w.state??'unknown').replace(/[^a-z_-]/gi,'').slice(0,32),ready:w.ready===true,busy:w.busy===true,draining:w.draining===true,error:w.error?'worker_unavailable':''})):[],queue:{bulk:Number(raw.queue?.bulk)||0,interactive:Number(raw.queue?.interactive)||0}};
}
// The browser only receives public routing information. The token secret path,
// the service key and the internal pipeline topology never leave the Host.
export function assertNoLegacyRig(rig){
 if(rig&&typeof rig==='object'&&(rig.peer!==undefined||rig.tailscalePath!==undefined||rig.tailscaleSha256!==undefined))throw legacyRigError();
}
export function deriveEndpoints(config={}){
 const rig=config.rig??{};assertNoLegacyRig(rig);
 const node=config.node===undefined||config.node===null||config.node===''?'':normalizeNode(config.node);
 const strip=url=>url.href.replace(/\/$/,'');
 const rigBaseUrl=(rig.baseUrl||node)?strip(resolveBaseUrl({node:node||undefined,override:rig.baseUrl||undefined})):'';
 const pipelineBaseUrl=(config.pipeline?.baseUrl||node)?strip(resolveBaseUrl({node:node||undefined,override:config.pipeline?.baseUrl||undefined,allowInsecureHttp:config.pipeline?.allowInsecureHttp===true})):'';
 return {node,rigBaseUrl,pipelineBaseUrl};
}
function stripTrailingSlash(url){return url.replace(/\/$/,'')}
export function validatePipelineConfig(raw,options){
 const nodeOption=typeof options==='string'?options:options?.node;
 const derivedNode=nodeOption?normalizeNode(nodeOption):'';
 if(raw===undefined||raw===null)return {enabled:false,allowInsecureHttp:false,baseUrl:derivedNode?`https://${derivedNode}`:'',tokenPath:ROUTE+'/pipeline/token',tokenSecretFile:'',tokenTtlSeconds:PIPELINE_TOKEN_MAX_TTL,timeoutMs:180000,dedupMode:'async',earlySend:true,asyncFinal:true,codec:'auto',fallbackDirectAsr:true,maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS};
 if(typeof raw!=='object'||Array.isArray(raw))throw new RigError(503,'pipeline_config_invalid');
 if(Object.keys(raw).some(key=>!PIPELINE_KEYS.includes(key)))throw new RigError(503,'pipeline_config_invalid');
 const bad=()=>new RigError(503,'pipeline_config_invalid');
 const bool=(value,fallback)=>{if(value===undefined)return fallback;if(typeof value!=='boolean')throw bad();return value};
 const enabled=bool(raw.enabled,false),allowInsecureHttp=bool(raw.allowInsecureHttp,false);
 const baseUrl=raw.baseUrl===undefined?'':raw.baseUrl;
 if(typeof baseUrl!=='string'||(baseUrl&&(!/^https?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?\/?$/.test(baseUrl)||(baseUrl.startsWith('http:')&&!allowInsecureHttp))))throw bad();
 const tokenPath=raw.tokenPath===undefined?ROUTE+'/pipeline/token':raw.tokenPath;
 if(typeof tokenPath!=='string'||!/^\/[A-Za-z0-9/_.-]{1,120}$/.test(tokenPath)||tokenPath.includes('..'))throw bad();
 const tokenSecretFile=raw.tokenSecretFile===undefined?'':raw.tokenSecretFile;
 if(tokenSecretFile)try{localPath(tokenSecretFile)}catch{throw bad()}
 const int=(value,min,max,fallback)=>{if(value===undefined)return fallback;if(!Number.isInteger(value)||value<min||value>max)throw bad();return value};
 const tokenTtlSeconds=int(raw.tokenTtlSeconds,PIPELINE_TOKEN_MIN_TTL,PIPELINE_TOKEN_MAX_TTL,PIPELINE_TOKEN_MAX_TTL);
 const timeoutMs=int(raw.timeoutMs,5000,290000,180000);
 const maxRecordingSeconds=int(raw.maxRecordingSeconds,60,RIG_MAX_RECORDING_SECONDS,RIG_MAX_RECORDING_SECONDS);
 const dedupMode=raw.dedupMode===undefined?'async':raw.dedupMode;
 if(!['async','strict','off'].includes(dedupMode))throw bad();
 const codec=raw.codec===undefined?'auto':raw.codec;
 if(!['auto','opus64','flac'].includes(codec))throw bad();
 const effectiveBaseUrl=baseUrl?stripTrailingSlash(baseUrl):(derivedNode?`https://${derivedNode}`:'');
 if(enabled&&(!effectiveBaseUrl||!tokenSecretFile))throw new RigError(503,'pipeline_config_invalid');
 return {enabled,allowInsecureHttp,baseUrl:effectiveBaseUrl,tokenPath,tokenSecretFile,tokenTtlSeconds,timeoutMs,dedupMode,codec,earlySend:bool(raw.earlySend,true),asyncFinal:bool(raw.asyncFinal,true),fallbackDirectAsr:bool(raw.fallbackDirectAsr,true),maxRecordingSeconds};
}
export function createController(config={},dependencies={}){
 const endpoints=deriveEndpoints(config);
 const nodeResolver=dependencies.nodeResolver??dependencies.resolveNode??dependencies.resolver??dependencies.resolve??createNodeResolver(dependencies.lookup?{lookup:dependencies.lookup}:{});
 const transportDependencies={};
 for(const key of ['request','resolve','resolver','nodeResolver','lookup','ca','caLoader','secret'])if(dependencies[key]!==undefined)transportDependencies[key]=dependencies[key];
 const rigConfig={...(config.rig??{}),node:endpoints.node||undefined,baseUrl:endpoints.rigBaseUrl||undefined};
 const rig=dependencies.rig??createRigTransport(rigConfig,transportDependencies),encode=dependencies.encode??createFlacEncoder(config.rig??{});
 const pipelineConfig=validatePipelineConfig(config.pipeline,{node:endpoints.node||undefined});
 const readPipelineSecret=dependencies.pipelineSecret??(file=>readSecret(file,'raw'));
 let backend='rig',verified=false,disposed=false,legacy;
 const lifecycle=new AbortController();
 let credentialCache={at:0,value:null};
 async function credentialsReady(){
  if(!pipelineConfig.enabled)return false;
  const now=Date.now();
  if(credentialCache.value!==null&&now-credentialCache.at<5000)return credentialCache.value;
  let value=false;
  try{await readPipelineSecret(pipelineConfig.tokenSecretFile);value=true}catch{value=false}
  credentialCache={at:now,value};
  return value;
 }
 const pipeline=dependencies.pipeline??{
  enabled:pipelineConfig.enabled,
  config:pipelineConfig,
  async issueToken(streamId,origin){
   if(!pipelineConfig.enabled)throw new RigError(503,'pipeline_disabled');
   let secret;
   try{secret=await readPipelineSecret(pipelineConfig.tokenSecretFile)}catch{throw new RigError(503,'pipeline_credentials')}
   let signed;
   try{signed=signPipelineToken({secret,origin,streamId,ttlSeconds:pipelineConfig.tokenTtlSeconds})}catch{throw new RigError(503,'pipeline_credentials')}
   return {token:signed.token,expiresAt:signed.expiresAt};
  },
  credentialsReady,
 };
 function pipelineShape(){
  const cfg=pipeline.config??pipelineConfig,enabled=pipeline.enabled===true;
  return {enabled,node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||cfg.baseUrl||'',baseUrl:enabled?cfg.baseUrl:'',tokenPath:cfg.tokenPath,codec:cfg.codec,dedupMode:cfg.dedupMode,earlySend:cfg.earlySend,asyncFinal:cfg.asyncFinal,fallbackDirectAsr:cfg.fallbackDirectAsr,maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS};
 }
 async function pipelineStatus(){
  const cfg=pipeline.config??pipelineConfig,enabled=pipeline.enabled===true;
  const base={enabled,configured:enabled,node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||cfg.baseUrl||'',tokenPath:cfg.tokenPath,codec:cfg.codec,dedupMode:cfg.dedupMode,earlySend:cfg.earlySend,asyncFinal:cfg.asyncFinal,fallbackDirectAsr:cfg.fallbackDirectAsr,tokenTtlSeconds:cfg.tokenTtlSeconds,timeoutMs:cfg.timeoutMs,maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS,maxSegmentSeconds:RIG_WINDOW_SECONDS,version:VERSION};
  if(!enabled)return {...base,ready:false,phase:'disabled',baseUrl:'',error:'pipeline_disabled',message:'Direct pipeline is disabled; audio goes to the Rig ASR route.'};
  const ready=typeof pipeline.credentialsReady==='function'?await pipeline.credentialsReady():true;
  return {...base,ready,phase:ready?'ready':'credentials',baseUrl:cfg.baseUrl,error:ready?'':'pipeline_credentials',message:ready?'Direct pipeline token signing is ready; the browser uploads audio to the Rig pipeline node.':'Pipeline token secret is unavailable; the browser falls back to direct ASR.'};
 }
 async function local(){if(config.enableLocalRollback!==true)throw new RigError(403,'local_disabled');if(!legacy){const m=await import('./local-legacy.js');legacy=m.createController(config.local??{},dependencies.localDependencies)}return legacy}
 function shape(info){if(info.model!==MODEL||info.device!=='rig'||info.engine!=='llama.cpp/Vulkan')throw new RigError(503,'gateway_identity_mismatch');verified=true;return {ready:info.ready===true,running:info.running===true,preparing:info.preparing===true,phase:info.phase==='ready'?'ready':info.preparing?'checking':'error',model:MODEL,engine:'llama.cpp/Vulkan',device:'rig',backend:'rig',node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||pipelineConfig.baseUrl||'',language:'auto',maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS,maxSegmentSeconds:RIG_WINDOW_SECONDS,estimatedModelMb:0,pool:safePool(info.pool),version:VERSION,message:info.ready?'Qwen ASR 1.7B · Rig GPU':'Rig interactive worker is not ready',error:'',pipeline:pipelineShape()}}
 async function status(){if(backend==='local')return {...await(await local()).status(),backend:'local',version:VERSION,node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||pipelineConfig.baseUrl||'',pipeline:pipelineShape()};try{return shape(await rig.status())}catch{return {ready:false,preparing:false,phase:'error',model:MODEL,engine:'llama.cpp/Vulkan',device:'rig',backend:'rig',node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||pipelineConfig.baseUrl||'',version:VERSION,maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS,maxSegmentSeconds:RIG_WINDOW_SECONDS,error:'rig_unavailable',message:'Rig is unavailable or identity validation failed; local fallback is disabled.',pipeline:pipelineShape()}}}
 async function caState(){
  if(endpoints.rigBaseUrl.startsWith('http://'))return true;
  if(dependencies.ca!==undefined)return Boolean(dependencies.ca);
  try{
   if(typeof dependencies.caLoader==='function')return Boolean(await dependencies.caLoader(config.rig?.caFile));
   if(config.rig?.caFile){loadCa(config.rig.caFile);return true}
  }catch{return false}
  return false;
 }
 async function nodeStatus(){
  let resolvedAddresses=[],error='';
  if(!endpoints.node)error='node_invalid';
  else{try{const resolved=await nodeResolver(endpoints.node);resolvedAddresses=(Array.isArray(resolved)?resolved:[]).filter(value=>typeof value==='string');if(!resolvedAddresses.length)error='node_unresolved'}catch(errorValue){error=errorValue instanceof RigError?errorValue.code:'node_unresolved'}}
  const caValid=await caState();if(caValid===false&&!error)error='ca_file_invalid';
  let pipelineReady=false;
  if(pipeline.enabled===true){try{pipelineReady=typeof pipeline.credentialsReady==='function'?await pipeline.credentialsReady():true}catch{pipelineReady=false}}
  return {node:endpoints.node,rigBaseUrl:endpoints.rigBaseUrl,pipelineBaseUrl:endpoints.pipelineBaseUrl||pipelineConfig.baseUrl||'',resolvedAddresses,pipelineReady,error,caValid};
 }
 function configEditorAndEntry(){
  let editor=dependencies.configEditor,entry=dependencies.configEntry;
  try{if(typeof editor==='function')editor=editor()}catch{editor=undefined}
  try{if(typeof entry==='function')entry=entry()}catch{entry=undefined}
  if(editor===undefined)editor=dependencies.editor;
  if(entry===undefined)entry=dependencies.fiberEntry;
  return {editor,entry};
 }
 async function handle(req,res){
 try{
  // Raw webServer prefixes do not inherit frontend or /api authentication.
  // DSH 0.3.0 registers the route with the carrier's `auth: 'required'` rule,
  // which admits the native owner through `webserver/authorize`; the pre-0.3.0
  // `connection.requestRejection` hook this adapter used was removed. A caller
  // that still supplies the injected hook keeps the extra native check.
  if(typeof dependencies.requestRejection==='function'){
   const rejection=await dependencies.requestRejection(req);
   if(rejection!==undefined){if(rejection===401||rejection===403)throw new RigError(rejection,rejection===401?'unauthorized':'forbidden');throw new RigError(503,'authentication_unavailable')}
  }
  if(disposed)throw new RigError(503,'disposed');const path=new URL(req.url||'/', 'http://localhost').pathname;const route=path.slice(ROUTE.length);if(!path.startsWith(ROUTE+'/')){json(res,404,{code:'not_found'});return}assertSameOrigin(req);
  if(req.headers.origin&&new URL(req.headers.origin).protocol!==(req.socket?.encrypted?'https:':'http:'))throw new RigError(403,'origin');
  const methods={'/status':['GET'],'/prepare':['POST'],'/transcribe':['POST'],'/pool':['GET','PUT'],'/backend':['GET','PUT'],'/ack':['POST'],'/pipeline/token':['GET'],'/pipeline/status':['GET'],'/node':['GET','POST']};
  if(methods[route]&&!methods[route].includes(req.method)){res.setHeader?.('allow',methods[route].join(', '));json(res,405,{code:'method_not_allowed'});return}
  if(route==='/ack'&&req.method==='POST'){const body=JSON.parse((await readBody(req,1024)).toString('utf8'));if(req.aborted||typeof body?.id!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(body.id)||Object.keys(body).some(k=>k!=='id'))throw new RigError(400,'ack_invalid');await rig.ack(body.id);json(res,200,{ok:true});return}
  if(route==='/backend'&&req.method==='GET'){json(res,200,{backend,rigVerified:verified,localEnabled:config.enableLocalRollback===true});return}
  if(route==='/backend'&&req.method==='PUT'){const body=JSON.parse((await readBody(req,1024)).toString('utf8'));if(body.backend==='local'){await local();backend='local'}else if(body.backend==='rig'){shape(await rig.status());backend='rig'}else throw new RigError(400,'backend_invalid');json(res,200,{backend,localEnabled:config.enableLocalRollback===true});return}
  if(route==='/pool'&&req.method==='GET'){json(res,200,safePool(await rig.pool()));return}
  if(route==='/pool'&&req.method==='PUT'){const body=JSON.parse((await readBody(req,4096)).toString('utf8'));json(res,202,safePool(await rig.configure(validatePool(body))));return}
  if(route==='/status'&&req.method==='GET'){json(res,200,await status());return}
  if(route==='/prepare'&&req.method==='POST'){json(res,200,backend==='rig'?shape(await rig.prepare()):await(await local()).prepare());return}
  if(route==='/pipeline/status'&&req.method==='GET'){json(res,200,await pipelineStatus());return}
   if(route==='/node'&&req.method==='GET'){json(res,200,await nodeStatus());return}
   if(route==='/node'&&req.method==='POST'){
    assertSameOrigin(req);
    const body=JSON.parse((await readBody(req,1024)).toString('utf8'));
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='node'))throw new RigError(400,'node_invalid');
    const nextNode=normalizeNode(body.node);
    const {editor,entry}=configEditorAndEntry();
    if(!editor||typeof editor.edit!=='function'||entry===undefined||entry===null)throw new RigError(503,'config_editor_unavailable');
    await editor.edit(entry,cfg=>{const next={...cfg,node:nextNode};if(next.rig){next.rig={...next.rig};delete next.rig.baseUrl}if(next.pipeline){next.pipeline={...next.pipeline};delete next.pipeline.baseUrl}return next});
    json(res,200,{ok:true,restartRequired:true});return;
   }
  if(route==='/pipeline/token'&&req.method==='GET'){
   if(pipeline.enabled!==true)throw new RigError(503,'pipeline_disabled');
   const url=new URL(req.url||'/', 'http://localhost');
   for(const key of url.searchParams.keys())if(key!=='streamId')throw new RigError(400,'query_invalid');
   const streamId=url.searchParams.get('streamId');
   if(streamId!==null&&!/^[-A-Za-z0-9_.:]{1,64}$/.test(streamId))throw new RigError(400,'stream_id_invalid');
   const origin=await (async()=>{try{return pipelineTokenOrigin(req)}catch{throw new RigError(503,'pipeline_credentials')}})();
   const issued=await pipeline.issueToken(streamId===null?undefined:streamId,origin);
   const cfg=pipeline.config??pipelineConfig;
   json(res,200,{token:issued.token,expiresAt:issued.expiresAt,scope:PIPELINE_TOKEN_SCOPE,origin,streamId:streamId,baseUrl:cfg.baseUrl,tokenPath:cfg.tokenPath,codec:cfg.codec,dedupMode:cfg.dedupMode,earlySend:cfg.earlySend,asyncFinal:cfg.asyncFinal,fallbackDirectAsr:cfg.fallbackDirectAsr,timeoutMs:cfg.timeoutMs,tokenTtlSeconds:cfg.tokenTtlSeconds,maxRecordingSeconds:RIG_MAX_RECORDING_SECONDS});
   return;
  }
  if(route==='/transcribe'&&req.method==='POST'){
   if(backend==='local'){await(await local()).handle(req,res);return}
   if(!['audio/wav','application/octet-stream'].includes(String(req.headers['content-type']??'').split(';')[0]))throw new RigError(415,'audio_type');
   const metadata=transcriptionMetadata(req.headers);const controller=new AbortController();const signal=AbortSignal.any([controller.signal,lifecycle.signal]);
   const abandon=()=>{if(!res.writableEnded)controller.abort()};req.once('aborted',abandon);res.once('close',abandon);
   try{const wav=await readBody(req,20*1024*1024);const flac=await encode(wav,signal);const result=await rig.transcribe(flac,metadata,signal);
    if(result.model!==MODEL||typeof result.text!=='string'||Buffer.byteLength(result.text)>2*1024*1024)throw new RigError(502,'transcript_invalid');
    // Never ACK here: only the browser can confirm it parsed this delivery.
    const text=result.text.trim();
    const noSpeech=!text&&result.no_speech===true&&metadata['X-ASR-Phase']==='final';
    if(!text&&!noSpeech)throw new RigError(422,'empty');
    if(!signal.aborted)json(res,200,{...(typeof result.id==='string'&&/^[-A-Za-z0-9_]{1,80}$/.test(result.id)?{id:result.id}:{}),text,...(noSpeech?{noSpeech:true}:{}),language:['ru','en'].includes(result.language)?result.language:'auto',duration:Number(result.duration)||null,inferenceSeconds:Number(result.inferenceSeconds)||null,windows:Number(result.windows)||null,cacheHit:false,model:MODEL});
   }finally{req.removeListener('aborted',abandon);res.removeListener('close',abandon)}return;
  }
  json(res,404,{code:'not_found'});
 }catch(error){const safe=error instanceof RigError||error instanceof HttpError?error:new RigError(error instanceof SyntaxError?400:503,error instanceof SyntaxError?'invalid_json':'rig_unavailable');json(res,safe.status,{error:safe.message,code:safe.code})}
 }
 return {handle,status,pipelineStatus,nodeStatus,dispose(){disposed=true;lifecycle.abort();legacy?.dispose()}};
}
export function apply(ctx,config){const controller=createController(config,{logger:ctx.logger,configEditor:()=>{try{return ctx.get('configEditor')}catch{return undefined}},configEntry:()=>{try{return ctx.fiber.entry}catch{return undefined}}});ctx.effect(()=>ctx.webServer.register({kind:'prefix',path:ROUTE,handler:controller.handle,auth:'required'}));ctx.effect(()=>()=>controller.dispose());ctx.logger.info('Rig Qwen ASR adapter; direct pipeline tokens enabled per config.')}
