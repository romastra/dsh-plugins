window.__ModuleLoader__.load({id:'search-sessions-fulltext',factory(require){
  const {createElement:h,useState,useEffect,useRef,useSyncExternalStore}=require('react');
  const selector='[data-chat-node-key]';
  const css=`
  /* Native sidebar search button: 0.2.2 (.GAkraW) and 0.3.0 (.bhn1Oq) class fingerprints
     plus a hash-agnostic attribute match on the same button's class token, so a rebuild
     with a different CSS-module hash keeps hiding only the built-in search control. */
  body:has([data-fulltext-search]) .GAkraW_searchButton,
  body:has([data-fulltext-search]) .bhn1Oq_searchButton,
  body:has([data-fulltext-search]) button[class*="_searchButton"] { display:none!important }
  .sft{min-width:0;width:100%;color:var(--dsw-alias-label-primary)}
  .sft button,.sft input{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);padding:5px 8px}
  .sft button{cursor:pointer}.sft button:hover{background:var(--dsw-alias-bg-layer-2)}
  .sft button:focus-visible,.sft input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
  .sft-body{padding:4px;display:grid;gap:4px;min-width:0}.sft-input{width:100%;box-sizing:border-box}
  .sft-list{display:grid;gap:4px;overflow:auto;max-height:min(40vh,370px);padding:2px}
  .sft-hit{text-align:start;min-width:0;overflow-wrap:anywhere}.sft-hit[aria-current=true]{border-color:var(--dsw-alias-brand-primary)}
  .sft-title{font-weight:600}.sft-snippet,.sft-status{font-size:0.87em;color:var(--dsw-alias-label-secondary)}
  .sft-snippet{display:block}.sft-controls{display:flex;justify-content:space-between;gap:6px}
  ::highlight(sft-hit){background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
  `;
  const labels={ru:{input:'Поиск по заголовкам и переписке',wait:'Ищем…',none:'Ничего не найдено',fail:'Не удалось выполнить поиск. Измените запрос и попробуйте ещё раз.',more:'Показаны первые совпадения. Уточните запрос.',jump:'Чат открыт, но сообщение не удалось показать.',close:'Закрыть поиск',untitled:'Без названия'},en:{input:'Search titles and messages',wait:'Searching…',none:'No results',fail:'Search failed. Edit the query to try again.',more:'Showing the first matches. Refine your search.',jump:'The chat opened, but the message could not be shown.',close:'Close search',untitled:'Untitled'}};
  const blank={expanded:false,query:'',items:[],state:'idle',more:false,selected:null,jumpError:false};
  const prefix='@fulltext:1:';
  const clean=s=>s.normalize('NFC').trim().toLowerCase();
  const name=(row,t)=>row?.projectionValues?.sessionTitle?.title??row?.title??t.untitled;
  const visible=el=>el.getClientRects().length>0&&!el.closest('[hidden],[inert]');
  function findRange(row, query){
    const pattern=query.trim().split(/\s+/u).map(p=>p.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
    if(!pattern)return;
    const rx=new RegExp(pattern,'iu');
    const w=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
    for(let n=w.nextNode();n;n=w.nextNode()){
      if(n.parentElement?.closest('button,[hidden],[aria-hidden=true]'))continue;
      const m=rx.exec(n.data);if(!m)continue;
      const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);
      if(r.getClientRects().length)return r;
    }
  }
  function scroll(row,query){
    const range=findRange(row,query), rect=range?.getBoundingClientRect()??row.getBoundingClientRect();
    for(let el=row.parentElement;el;el=el.parentElement){
      if(!/auto|scroll/.test(getComputedStyle(el).overflowY)||el.scrollHeight<=el.clientHeight)continue;
      el.scrollTop+=rect.top-el.getBoundingClientRect().top-Math.min(80,el.clientHeight/5);break;
    }
    if(range&&globalThis.CSS?.highlights&&typeof Highlight==='function'){
      const mark=new Highlight(range);CSS.highlights.set('sft-hit',mark);
      setTimeout(()=>{if(CSS.highlights.get('sft-hit')===mark)CSS.highlights.delete('sft-hit');},2600);
    }
  }
  function waitRow(key,signal){return new Promise(resolve=>{
    const check=()=>{const rows=document.querySelectorAll(`${selector}[data-chat-node-key="${CSS.escape(key)}"]`);return [...rows].find(row=>row.dataset.chatGroupPart!=='reasoning'&&!row.hasAttribute('data-turn-process-hidden')&&visible(row));};
    const first=check();if(first||signal.aborted){resolve(first);return;}
    const done=value=>{observer.disconnect();clearTimeout(timer);signal.removeEventListener('abort',abort);resolve(value);};
    const abort=()=>done(undefined), observer=new MutationObserver(()=>{const row=check();if(row)done(row);});
    const timer=setTimeout(abort,3500);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-turn-process-hidden']});signal.addEventListener('abort',abort,{once:true});
  });}
  return {inject:['slots','sessions','uiWorkspace','workspaces','locale'],apply(ctx){
    const sessions=ctx.sessions, workspace=ctx.uiWorkspace, workspaces=ctx.workspaces, locale=ctx.locale;
    let view=blank, request, jump;
    const listeners=new Set();
    const update=patch=>{view={...view,...patch};for(const fn of listeners)fn();};
    const sub=fn=>{listeners.add(fn);return ()=>listeners.delete(fn);};
    const close=()=>{request?.abort();jump?.abort();update(blank);};
    ctx.effect(()=>()=>{request?.abort();jump?.abort();});
    const search=raw=>{
      request?.abort();jump?.abort();
      const query=raw.trim();update({query:raw,selected:null,jumpError:false,items:[],more:false,state:query?'loading':'idle'});
      if(!query)return;
      const controller=new AbortController();request=controller;
      const timer=setTimeout(async()=>{
        try{
          const res=await sessions.search(prefix+query,controller.signal);
          if(controller.signal.aborted)return;
          if(!res.ok)throw Error('search');
          const items=res.value.items.flatMap(item=>{try{const [seq,key,text]=JSON.parse(item.snippet);return Number.isSafeInteger(seq)&&seq>=0&&typeof key==='string'&&typeof text==='string'?[{id:item.sessionId,seq,key,text}]:[];}catch{return [];}});
          update({items,more:res.value.hasMore,state:'ready'});
        }catch{if(!controller.signal.aborted)update({state:'error'});}
      },220);
      controller.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    };
    async function open(hit){
      jump?.abort();jump=new AbortController();const signal=jump.signal;
      update({selected:`${hit.id}:${hit.seq??''}`,jumpError:false});
      workspace.openSession(hit.id);
      if(hit.seq===undefined)return;
      try{
        await sessions.using(hit.id,{source:'workspaceOperation',signal},async ref=>{
          const binding=await ref.ready;
          if(signal.aborted)return;
          await binding.session.loadThrough(hit.seq);
          if(signal.aborted)return;
          const row=await waitRow(hit.key,signal);
          if(signal.aborted)return;
          const main=sessions.retainInfo(hit.id).getSnapshot().retainedBy.mainView;
          if(!main)return;
          if(row)scroll(row,view.query);else update({jumpError:true});
        });
      }catch{if(!signal.aborted)update({jumpError:true});}
    }
    function Panel({wide}){
      const state=useSyncExternalStore(sub,()=>view);
      const catalog=useSyncExternalStore(fn=>sessions.list.subscribe(fn),()=>sessions.list.getSnapshot());
      const ws=useSyncExternalStore(fn=>workspaces.list.subscribe(fn),()=>workspaces.list.getSnapshot());
      const local=useSyncExternalStore(fn=>locale.subscribe(fn),()=>locale.getSnapshot());
      // DSH 0.3.0 getSnapshot() is {active, locales, revision}; active is the locale id string.
      // Keep the 0.2.2 id/locale fallbacks so the same Client stays 0.2.2-compatible.
      const t=String(local?.active??local?.id??local?.locale??navigator.language).startsWith('ru')?labels.ru:labels.en;
      const field=useRef(null);
      useEffect(()=>{if(state.expanded&&wide)field.current?.focus({preventScroll:true});},[state.expanded,wide]);
      const query=clean(state.query), archived=new Set(ws.archivedSessionIds);
      const admissible=id=>catalog.byId[id]&&!catalog.byId[id].blank&&!archived.has(id)&&catalog.byId[id].origin!=='subagent';
      const seen=new Set(state.items.filter(i=>admissible(i.id)).map(i=>i.id));
      const titleHits=query?catalog.ids.filter(id=>admissible(id)&&!seen.has(id)&&clean(name(catalog.byId[id],t)).includes(query)).slice(0,20).map(id=>({id})):[];
      const hits=[...state.items.filter(i=>admissible(i.id)),...titleHits].slice(0,20);
      return h('section',{className:'sft','data-fulltext-search':''},h('style',null,css),
        h('button',{type:'button','aria-expanded':state.expanded,onClick:()=>state.expanded?close():update({expanded:true})},'Search'),
        state.expanded&&h('div',{className:'sft-body',style:wide?undefined:{position:'fixed',left:'58px',bottom:'52px',zIndex:10,width:'min(300px, calc(100vw - 66px))',background:'var(--dsw-alias-bg-layer-1)'}},
          h('input',{ref:field,className:'sft-input',type:'search','aria-label':t.input,placeholder:t.input,value:state.query,maxLength:470,onChange:e=>search(e.target.value),onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}),
          hits.length>0&&h('div',{className:'sft-list',role:'region','aria-label':'Search'},hits.map(hit=>{const key=`${hit.id}:${hit.seq??''}`;return h('button',{key,type:'button',className:'sft-hit','aria-current':state.selected===key,onClick:()=>void open(hit)},h('span',{className:'sft-title'},name(catalog.byId[hit.id],t)),hit.text&&h('span',{className:'sft-snippet'},hit.text));})),
          h('div',{className:'sft-status',role:'status'},state.jumpError?t.jump:state.state==='loading'?t.wait:state.state==='error'?t.fail:query&&!hits.length?t.none:state.more?t.more:'')));
    }
    ctx.slots.inject('sidebar.footer.action',()=>ctx.slots.register({name:'sidebar.footer.action',id:'search-sessions-fulltext',order:-10,label:'Search'},Panel));
    ctx.inject(['cordisInspect'],scope=>scope.effect(()=>scope.get('cordisInspect').register({manifest:{id:'SearchSessionsFulltext',description:'Search status without exposing session text.',methods:[{name:'status',description:'Read Search mount and result state.',inputSchema:{type:'object',properties:{},additionalProperties:false},outputSchema:{type:'object',description:'UI state only.'}}]},query(method){if(method!=='status')throw Error('Unknown method');const el=document.querySelector('[data-fulltext-search]');const native=[...document.querySelectorAll('.GAkraW_searchButton,.bhn1Oq_searchButton,button[class*="_searchButton"]')];return {mounted:!!el,expanded:view.expanded,hasQuery:!!view.query,state:view.state,results:el?.querySelectorAll('.sft-hit').length??0,selected:!!view.selected,jumpError:view.jumpError,nativeHidden:native.length>0&&native.every(e=>getComputedStyle(e).display==='none')};}})));
  }};
}});
