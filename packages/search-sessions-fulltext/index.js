import { ConversationIndex } from './search.js';
export const inject=['sessions','sessionQuery','sessionPersistence','sessionController'];
const prefix='@fulltext:1:';
export function apply(ctx){
  const list=ctx.sessionController.listState;
  if(typeof list?.search!=='function'||Object.hasOwn(list,'search')) throw new Error('Incompatible session search');
  const original=list.search;
  const index=new ConversationIndex(ctx.sessions,ctx.sessionQuery,ctx.sessionPersistence);
  ctx.effect(()=>{
    const search=function(query,signal){return query.startsWith(prefix)?index.search(query.slice(prefix.length),signal):original.call(this,query,signal);};
    Object.defineProperty(list,'search',{value:search,configurable:true});
    return ()=>{if(list.search===search)delete list.search;index.close();};
  });
}
