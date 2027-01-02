import {n as react,t as jsx} from './jsx-runtime-DXKlqYIQ.js';
import {t as Dropdown} from './dropdown-Cq1gji_m.js';
import {getChatSelection,hydrateChatProviderName,selectChatModel} from './provider-routing.mjs';
const React=react(),view=jsx(),API='http://127.0.0.1:47831';
const CHANGE='zodex-chat-model-changed';
const EFFORTS=['none','minimal','low','medium','high','xhigh','max'];
export const THINKING_LEVELS=['low','medium','high','xhigh','max'];
const effortLabel=value=>({none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max'})[value]||value;

export function modelLabel(model){
  return model.replace(/^gpt-/i,'GPT-').replace(/-(astra|sol)$/i,(_,name)=>' '+name[0].toUpperCase()+name.slice(1));
}
export function modelRows(config,query=''){
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const providers=Array.isArray(config?.providers)?config.providers:Array.isArray(config?.data?.providers)?config.data.providers:[];
  return providers.flatMap(provider=>(Array.isArray(provider.models)?provider.models:[]).map(entry=>{
    const model=typeof entry==='string'?entry:entry?.id||entry?.model||entry?.model_id||entry?.slug||entry?.name;
    return {providerId:provider.id,providerName:provider.name||provider.id,model,modelInfo:entry&&typeof entry==='object'?entry:null,label:typeof entry==='object'&&entry?.displayName||modelLabel(typeof model==='string'?model:'')};
  })).filter(row=>typeof row.model==='string'&&row.model.length>0&&!(row.model.toLowerCase()==='default'&&(row.providerId==='custom'||/^custom provider$/i.test(row.providerName)))&&terms.every(term=>(row.label+' '+row.model+' '+row.providerName).toLowerCase().includes(term)));
}
export function reasoningOptions(models,model){
  const info=models?.find(entry=>(entry.model||entry.id||entry.model_id||entry.slug||entry.name)===model);
  return info?.supportedReasoningEfforts?.map(entry=>typeof entry==='string'?entry:entry.reasoningEffort).filter(value=>EFFORTS.includes(value))||[];
}
export function modelEffort(models,model,current){
  const choices=reasoningOptions(models,model),info=models?.find(entry=>(entry.model||entry.id||entry.model_id||entry.slug||entry.name)===model);
  return choices.includes(current)?current:choices.includes(info?.defaultReasoningEffort)?info.defaultReasoningEffort:null;
}
function useSelection(hostId,conversationId){
  const [,refresh]=React.useState(0);
  React.useEffect(()=>{
    const changed=event=>{const detail=event.detail;if(!detail||detail.hostId===hostId&&(detail.conversationId??null)===(conversationId??null))refresh(value=>value+1)};
    window.addEventListener(CHANGE,changed);
    return ()=>window.removeEventListener(CHANGE,changed);
  },[hostId,conversationId]);
  return getChatSelection(hostId,conversationId);
}
export function useChatModelSettings(nativeSettings,nativeSetter,scope){
  const {hostId,conversationId,modelProvider}=scope;
  const selection=useSelection(hostId,conversationId);
  const local=hostId==='local'&&!['openai','codex_vscode_copilot'].includes(modelProvider);
  React.useEffect(()=>{
    if(!local||!selection||selection.providerName!==selection.providerId)return;
    let active=true;
    fetch(API+'/provider-runtime?providerId='+encodeURIComponent(selection.providerId),{signal:AbortSignal.timeout(5000)})
      .then(response=>response.ok?response.json():null)
      .then(runtime=>{if(active&&runtime?.id===selection.providerId&&typeof runtime.name==='string')hydrateChatProviderName(hostId,conversationId,runtime.name)})
      .catch(()=>{});
    return ()=>{active=false};
  },[local,hostId,conversationId,selection?.providerId,selection?.providerName]);
  return {
    modelSettings:local&&selection?{...nativeSettings,model:selection.model,providerName:selection.providerName||selection.providerId,reasoningEffort:Object.hasOwn(selection,'reasoningEffort')?selection.reasoningEffort:nativeSettings.reasoningEffort}:nativeSettings,
    setModelAndReasoningEffort:React.useCallback(async(model,reasoningEffort)=>{
      if(!local)return nativeSetter(model,reasoningEffort);
      try{return await selectChatModel(hostId,conversationId,{model,reasoningEffort})}
      catch(error){window.__zyToast?.(error.message,true)}
    },[local,hostId,conversationId,nativeSetter]),
  };
}

const CSS=`
.zx-model-menu{width:auto!important;max-width:calc(100vw - 24px)!important;max-height:calc(100vh - 24px)!important;overflow:hidden!important}
.zx-model-picker{display:flex;flex-direction:column;max-height:calc(100vh - 30px);width:min(440px,calc(100vw - 40px));font-size:13px;color:var(--color-token-foreground);padding:3px}
.zx-model-search{display:flex;align-items:center;gap:9px;padding:7px 8px 10px;border-bottom:1px solid var(--color-token-border)}
.zx-model-search input{background:transparent;border:0;outline:none;min-width:0;width:100%;font:inherit;color:inherit}
.zx-model-search span{opacity:.5}.zx-model-search button,.zx-model-footer button{background:transparent;border:0;color:inherit;cursor:pointer;font:inherit}
.zx-model-results{min-height:0;max-height:min(340px,45vh);overflow-y:auto;padding:5px 0;scrollbar-width:thin}
.zx-model-group{font-size:11px;opacity:.55;padding:9px 10px 4px;font-weight:600;letter-spacing:.02em}
.zx-model-row{display:flex;align-items:center;width:100%;padding:9px 10px;gap:9px;text-align:left;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.zx-model-row:hover,.zx-model-row[data-active=true]{background:var(--color-token-list-hover-background,rgba(128,128,128,.14))}
.zx-model-row:disabled{opacity:.45;cursor:wait}.zx-model-check{width:15px;flex:none;color:var(--color-token-text-link-foreground);font-size:14px}
.zx-model-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}.zx-model-provider{margin-left:auto;opacity:.65;font-size:11px;white-space:nowrap;max-width:36%;overflow:hidden;text-overflow:ellipsis}.zx-model-level{flex:none;padding:2px 6px;border-radius:999px;background:var(--color-token-list-hover-background,rgba(128,128,128,.14));font-size:10px;opacity:.8}
.zx-model-footer{padding:10px 8px 5px;border-top:1px solid var(--color-token-border)}.zx-effort-heading{display:flex;justify-content:space-between;margin:0 1px 9px;font-size:12px}.zx-effort-heading span{opacity:.55}
.zx-effort-options{display:flex;gap:3px;padding:3px;border-radius:7px;background:var(--color-token-list-hover-background,rgba(128,128,128,.1))}
.zx-effort-options button{flex:1;padding:6px 3px;border-radius:5px;font-size:11px;white-space:nowrap}.zx-effort-options button[aria-checked=true]{background:var(--color-token-background,rgba(128,128,128,.22));box-shadow:0 1px 4px #0002}.zx-effort-options button:disabled{opacity:.4;cursor:not-allowed}
.zx-thinking{--thinking-accent:#00a4cf;padding:4px 2px 0}.zx-thinking[data-level=low]{--thinking-accent:#98bb75}.zx-thinking[data-level=medium]{--thinking-accent:#4bb6a3}.zx-thinking[data-level=xhigh]{--thinking-accent:#9c70db}.zx-thinking[data-level=max]{--thinking-accent:#ed479e}
.zx-thinking-heading{display:flex;align-items:center;justify-content:space-between;margin:0 5px 12px;font-size:12px}.zx-thinking-heading span{opacity:.6}.zx-thinking-heading strong{color:var(--thinking-accent);font-size:17px;font-weight:650}
.zx-thinking-track{position:relative;height:42px;border:1px solid #ffffff30;border-radius:10px;background:#8b9d8610;box-shadow:inset 0 0 0 1px #ffffff08}
.zx-thinking-fill{position:absolute;inset:4px auto 4px 4px;width:calc(30px + (100% - 38px)*var(--thinking-position));border-radius:6px;background:linear-gradient(90deg,#98bb75 0%,#4bb6a3 24%,#009bca 49%,#9c70db 74%,#ed479e 100%);background-size:calc(100%/max(.075,var(--thinking-position))) 100%;box-shadow:0 0 10px color-mix(in srgb,var(--thinking-accent) 25%,transparent);pointer-events:none;transition:width .34s cubic-bezier(.2,.8,.2,1),box-shadow .3s ease}
.zx-thinking-fill::after{content:'';position:absolute;inset:5px 10px;background:radial-gradient(circle,#ffffffe0 1.6px,transparent 2px) 0 4px/47px 17px,radial-gradient(circle,#ffffff90 1px,transparent 1.5px) 16px 0/61px 19px;opacity:.75;animation:zx-thinking-glide 5s linear infinite}
@keyframes zx-thinking-glide{to{background-position:47px 4px,77px 0}}
.zx-thinking-ticks{position:absolute;inset:0 18px;display:flex;align-items:center;justify-content:space-between;pointer-events:none}.zx-thinking-ticks i{width:6px;height:6px;border-radius:1.5px;background:#c7cfc58c}
.zx-thinking-range{appearance:none;-webkit-appearance:none;position:absolute;inset:4px;width:calc(100% - 8px);height:32px;margin:0;background:transparent;cursor:pointer;border-radius:6px;outline:none}.zx-thinking-range::-webkit-slider-runnable-track{height:32px;background:transparent}.zx-thinking-range::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:30px;height:32px;border:2px solid var(--thinking-accent);border-radius:6px;background:#fff;box-shadow:0 0 0 1px #fff4,0 1px 4px #0005;transition:transform .18s ease,box-shadow .18s ease}.zx-thinking-range:active::-webkit-slider-thumb{transform:scale(1.08);box-shadow:0 0 0 4px color-mix(in srgb,var(--thinking-accent) 20%,transparent),0 2px 8px #0006}.zx-thinking-range:focus-visible{outline:2px solid var(--thinking-accent);outline-offset:6px}.zx-thinking-range:disabled{cursor:wait;opacity:.5}
.zx-thinking-labels{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:1px;margin-top:8px}.zx-thinking-labels button{padding:5px 0!important;font-size:11px;white-space:nowrap;border-radius:5px;transition:color .18s ease,background-color .18s ease,transform .18s ease}.zx-thinking-labels button[aria-checked=true]{color:var(--thinking-accent);background:#8882;transform:translateY(-1px)}.zx-thinking-labels button:disabled{opacity:.45;cursor:wait}.zx-thinking-note{font-size:10px;opacity:.5;margin:7px 4px 2px;line-height:1.4}
.zx-model-status{padding:12px 10px;opacity:.65}.zx-model-error{padding:8px 10px;color:var(--color-token-text-error,#e88);font-size:12px}
.zx-model-footer-note{display:flex;justify-content:space-between;margin:9px 1px 1px;opacity:.5;font-size:11px}
`;

export function CombinedModelDropdown(props){
  const {conversationId,hostId='local',model,models,reasoningEffort,modelOptionsDisabled,reasoningEffortDisabled,disabled,open,onOpenChange,onSelectComplete,onCloseAutoFocus,onEscapeKeyDown,align,triggerButton}=props;
  const selection=useSelection(hostId,conversationId);
  const [config,setConfig]=React.useState(null),[query,setQuery]=React.useState(''),[cursor,setCursor]=React.useState(0),[error,setError]=React.useState(''),[saving,setSaving]=React.useState(false);
  const [preview,setPreview]=React.useState(null);
  const input=React.useRef(null),rowsRef=React.useRef(null),scope=React.useRef(null),busy=React.useRef(false);
  const listId='zx-model-results-'+React.useId();
  scope.current={hostId,conversationId};
  const sameScope=snapshot=>scope.current.hostId===snapshot.hostId&&scope.current.conversationId===snapshot.conversationId;
  React.useEffect(()=>{
    if(!open)return;
    let alive=true;setQuery('');setCursor(0);setError('');
    const load=async()=>{try{const response=await fetch(API+'/config',{signal:AbortSignal.timeout(5000)});if(!response.ok)throw Error('Could not load providers.');const data=await response.json();if(alive)setConfig(data)}catch(error){if(alive)setError(error.message)}};
    load();window.addEventListener('zylo-catalog',load);
    return ()=>{alive=false;window.removeEventListener('zylo-catalog',load)};
  },[open,hostId,conversationId]);
  React.useEffect(()=>{rowsRef.current?.querySelector('[data-active=true]')?.scrollIntoView({block:'nearest'})},[cursor]);
  React.useEffect(()=>{if(open)input.current?.focus()},[open,config]);
  const rows=modelRows(config,query),activeProvider=selection?.providerId||props.modelProvider||config?.provider?.id;
  const activeModel=selection?.model||model,effort=selection&&Object.hasOwn(selection,'reasoningEffort')?selection.reasoningEffort:reasoningEffort;
  const activeRow=rows.find(row=>row.providerId===activeProvider&&row.model===activeModel);
  const activeEffortOptions=reasoningOptions(activeRow?.modelInfo?[activeRow.modelInfo]:models,activeModel);
  const hasEffortCatalog=activeEffortOptions.length>0;
  React.useEffect(()=>setPreview(null),[hostId,conversationId,activeModel,effort,open]);
  const shownEffort=preview??effort,levelIndex=THINKING_LEVELS.indexOf(shownEffort),thinkingDisabled=saving||disabled||reasoningEffortDisabled||modelOptionsDisabled;
  async function setThinking(index){
    if(thinkingDisabled||busy.current||hasEffortCatalog&&!activeEffortOptions.includes(THINKING_LEVELS[index]))return;
    setPreview(null);
    await select({providerId:activeProvider,model:activeModel},false,THINKING_LEVELS[index]);
  }
  async function select(row,close=true,nextEffort=modelEffort(row.modelInfo?[row.modelInfo]:models,row.model,effort)){
    if(busy.current||disabled||modelOptionsDisabled)return;
    const snapshot={hostId,conversationId};busy.current=true;setSaving(true);setError('');
    try{
      await selectChatModel(hostId,conversationId,{providerId:row.providerId,model:row.model,reasoningEffort:nextEffort});
      if(sameScope(snapshot)&&close){onOpenChange?.(false);onSelectComplete?.()}
    }catch(error){if(sameScope(snapshot))setError(error.message)}
    finally{busy.current=false;setSaving(false)}
  }
  const modelButtons=rows.map((row,index)=>{
    const selected=row.providerId===activeProvider&&row.model===activeModel;
    const level=selected?(effort||row.modelInfo?.defaultReasoningEffort):row.modelInfo?.defaultReasoningEffort;
    return view.jsx('button',{type:'button',role:'option','aria-selected':selected,'data-active':cursor===index,id:listId+'-'+index,className:'zx-model-row',disabled:saving||modelOptionsDisabled,
      onPointerMove:()=>setCursor(index),onClick:()=>select(row),children:[view.jsx('span',{className:'zx-model-check',children:selected?'✓':''}),view.jsx('span',{className:'zx-model-name',children:row.label}),view.jsx('span',{className:'zx-model-provider',title:row.providerName,children:row.providerName}),level?view.jsx('span',{className:'zx-model-level',title:'Thinking level',children:effortLabel(level)}):null]},row.providerId+'/'+row.model);
  });
  const children=view.jsxs('div',{className:'zx-model-picker','aria-busy':saving,onKeyDown:event=>{
    if(event.key==='Escape')return;
    if(event.target===input.current){event.stopPropagation();if(event.isComposing)return;
      if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)&&rows.length){event.preventDefault();setCursor(value=>event.key==='Home'?0:event.key==='End'?rows.length-1:(value+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length)}
      if(event.key==='Enter'){event.preventDefault();if(rows[cursor])select(rows[cursor])}
    }
  },children:[
    view.jsx('style',{children:CSS}),
    view.jsxs('div',{className:'zx-model-search',children:[view.jsx('span',{'aria-hidden':true,children:'⌕'}),view.jsx('input',{ref:input,autoFocus:true,role:'combobox','aria-label':'Search models and providers','aria-expanded':true,'aria-controls':listId,'aria-activedescendant':rows[cursor]?listId+'-'+cursor:undefined,placeholder:'Search models and providers…',value:query,onChange:event=>{setQuery(event.target.value);setCursor(0)}}),view.jsx('button',{type:'button','aria-label':'Manage providers and models',title:'Manage providers and models',onClick:()=>{onOpenChange?.(false);window.zyManageProviders?.()},children:'⚙'})]}),
    view.jsx('div',{ref:rowsRef,id:listId,className:'zx-model-results',role:'listbox','aria-label':'Models and providers',children:config?(modelButtons.length?modelButtons:view.jsx('div',{className:'zx-model-status',role:'status',children:'No matching models.'})):view.jsx('div',{className:'zx-model-status',role:'status',children:error?'Providers unavailable. Reopen to retry.':'Loading models…'})}),
    error?view.jsx('div',{className:'zx-model-error',role:'alert',children:error}):null,
    view.jsxs('div',{className:'zx-model-footer',children:[view.jsxs('div',{className:'zx-thinking','data-level':shownEffort,style:{'--thinking-position':Math.max(0,levelIndex)/4},children:[
      view.jsxs('div',{className:'zx-thinking-heading',children:[view.jsx('span',{children:'Thinking level'}),view.jsx('strong',{'aria-live':'polite',children:effortLabel(shownEffort||'Provider default')})]}),
      view.jsxs('div',{className:'zx-thinking-track',children:[view.jsx('div',{className:'zx-thinking-fill','aria-hidden':true}),view.jsx('div',{className:'zx-thinking-ticks','aria-hidden':true,children:THINKING_LEVELS.map(value=>view.jsx('i',{},value))}),
        view.jsx('input',{className:'zx-thinking-range',type:'range',min:0,max:4,step:1,value:Math.max(0,levelIndex),'aria-label':'Thinking level','aria-valuetext':effortLabel(shownEffort||'Provider default'),disabled:thinkingDisabled,
          onInput:event=>setPreview(THINKING_LEVELS[Number(event.currentTarget.value)]),
          onChange:event=>setPreview(THINKING_LEVELS[Number(event.currentTarget.value)]),
          onPointerUp:event=>setThinking(Number(event.currentTarget.value)),onPointerCancel:()=>setPreview(null),
          onKeyUp:event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)){event.stopPropagation();setThinking(Number(event.currentTarget.value))}},
          onKeyDown:event=>event.stopPropagation(),onBlur:()=>setPreview(null)})]}),
      view.jsx('div',{className:'zx-thinking-labels',role:'radiogroup','aria-label':'Thinking level choices',children:THINKING_LEVELS.map((value,index)=>view.jsx('button',{type:'button',role:'radio','aria-checked':value===effort,disabled:thinkingDisabled||hasEffortCatalog&&!activeEffortOptions.includes(value),onClick:()=>setThinking(index),children:effortLabel(value)},value))}),
      view.jsx('div',{className:'zx-thinking-note',children:'Applies to this chat. Available levels depend on your provider; unsupported levels may be rejected.'}),
    ]}),
      props.onSelectServiceTier&&props.serviceTierOptions?.length?view.jsxs('label',{className:'zx-effort-heading',style:{marginTop:12},children:[view.jsx('span',{children:'Speed'}),view.jsx('select',{'aria-label':'Speed',value:props.selectedServiceTier??'',disabled:props.serviceTierOptionsLoading,onChange:event=>props.onSelectServiceTier(event.target.value||null),style:{background:'transparent',color:'inherit',border:0},children:props.serviceTierOptions.map(option=>view.jsx('option',{value:option.value??'',children:typeof option.label==='string'?option.label:option.value||'Standard'},option.value??'standard'))})]}):null,
      view.jsxs('div',{className:'zx-model-footer-note',children:[view.jsx('span',{children:'Applies to this chat only'}),view.jsx('span',{children:saving?'Saving…':'↑ ↓ Navigate · ↵ Select'})]})]}),
  ]});
  return view.jsx(Dropdown,{open,onOpenChange,onCloseAutoFocus,onEscapeKeyDown,align,skyPinMenu:true,contentClassName:'zx-model-menu',disabled,triggerButton,children});
}
