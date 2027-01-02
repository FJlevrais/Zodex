// UI preferences are per chat (and per-host draft), never CLI/global settings.
// Secrets remain in the main-process relay. Persist identities, not relay URLs.
const API='http://127.0.0.1:47831';
const METHODS=new Set(['thread/start','thread/resume','thread/fork']);
const ROUTED=new Set([...METHODS,'turn/start']);
const STORAGE='zodex.chatModels.v1',requests=new WeakMap(),versions=new Map(),prewarmed=new Map();
const EFFORTS=new Set(['none','minimal','low','medium','high','xhigh','max']);
const NATIVE=new Set(['openai','codex_vscode_copilot']);
let switchingDefault=false;
const keyFor=(hostId,id)=>JSON.stringify([hostId,id || null]);
function entries(){try{const data=JSON.parse(localStorage.getItem(STORAGE)||'{}');return data&&typeof data==='object'&&!Array.isArray(data)?data:{}}catch{return {}}}
function validSelection(value){return value && /^[a-z0-9_]{1,64}$/.test(value.providerId||'') && typeof value.model==='string' && value.model.length>0 && value.model.length<=512 && !/[\x00-\x1f]/.test(value.model) && (value.providerName==null || typeof value.providerName==='string' && value.providerName.length<=160 && !/[\x00-\x1f]/.test(value.providerName)) && (value.reasoningEffort==null || EFFORTS.has(value.reasoningEffort))}
function resolveModel(models,requested){
  if(!Array.isArray(models)||typeof requested!=='string')return null;
  const wanted=requested.trim().toLowerCase();
  for(const entry of models){
    const id=typeof entry==='string'?entry:entry?.id||entry?.model||entry?.name||entry?.model_id||entry?.slug;
    if(typeof id==='string'&&id.trim().toLowerCase()===wanted)return id;
  }
  return null;
}
function copy(value){return value?{providerId:value.providerId,providerName:typeof value.providerName==='string'?value.providerName:value.providerId,model:value.model,reasoningEffort:value.reasoningEffort??null}:null}
export function getChatSelection(hostId,conversationId){
  if(hostId!=='local')return null;
  const value=entries()[keyFor(hostId,conversationId)];return validSelection(value)?copy(value):null;
}
export function hydrateChatProviderName(hostId,conversationId,providerName){
  if(typeof providerName!=='string'||!providerName.trim())return;
  const selection=getChatSelection(hostId,conversationId);
  if(!selection||selection.providerName===providerName)return;
  save(hostId,conversationId,{...selection,providerName:providerName.trim()});
}
function save(hostId,id,selection){
  const data=entries(),key=keyFor(hostId,id);delete data[key];data[key]=copy(selection);
  localStorage.setItem(STORAGE,JSON.stringify(Object.fromEntries(Object.entries(data).slice(-2000))));
  const target=globalThis.window;
  if(target?.dispatchEvent && typeof CustomEvent!=='undefined')target.dispatchEvent(new CustomEvent('zodex-chat-model-changed',{detail:{hostId,conversationId:id || null,selection:copy(selection)}}));
}
function conversation(id){return id?globalThis.window?.zyloLocalManager?.getConversation?.(id):null}
function checkRuntime(runtime){
  if(!runtime || !/^[a-z0-9_]{1,64}$/.test(runtime.id||'') || NATIVE.has(runtime.id))throw Error('No valid local provider is selected. Open Providers & models.');
  const relay=new URL(runtime.runtimeUrl);
  if(relay.protocol!=='http:' || relay.hostname!=='127.0.0.1' || !relay.port || relay.username || relay.password || relay.search || relay.hash || relay.pathname==='/')throw Error('The local provider relay is unavailable. Restart Zodex.');
  return relay;
}
async function runtimeFor(providerId){
  let runtime;
  try{
    const response=await fetch(API+'/provider-runtime'+(providerId?'?providerId='+encodeURIComponent(providerId):''),{signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error();runtime=await response.json();
  }catch{throw Error('Could not verify this chat\'s provider. No chat request was sent. Reopen Providers & models.');}
  checkRuntime(runtime);
  if(providerId && runtime.id!==providerId)throw Error('The relay returned a different provider. No chat request was sent.');
  return runtime;
}
export async function selectChatModel(hostId,conversationId,change={}){
  if(hostId!=='local')throw Error('Use the remote host\'s native model settings.');
  const previous=getChatSelection(hostId,conversationId),storedProvider=conversation(conversationId)?.modelProvider;
  if(NATIVE.has(storedProvider))throw Error('Use this chat\'s native model settings.');
  const key=keyFor(hostId,conversationId),version=(versions.get(key)||0)+1;versions.set(key,version);
  const providerId=change.providerId || previous?.providerId || storedProvider;
  const runtime=await runtimeFor(providerId);
  const model=change.model ?? (previous?.providerId===runtime.id?previous.model:runtime.model);
  const recognizedModel=resolveModel(runtime.models,model);
  if(!recognizedModel)throw Error('This model is not in the selected provider\'s catalog. Reopen Providers & models.');
  // Explicit null clears the override; omitted/undefined keeps the preference.
  const reasoningEffort=change.reasoningEffort===undefined?previous?.reasoningEffort??null:change.reasoningEffort;
  const selection={providerId:runtime.id,providerName:runtime.name||runtime.id,model:recognizedModel,reasoningEffort};
  if(!validSelection(selection))throw Error('Invalid model or reasoning effort.');
  if(versions.get(key)!==version)return getChatSelection(hostId,conversationId);
  save(hostId,conversationId,selection);
  // A cached, never-started CLI thread may contain the previous draft's URL.
  // Invalidating only prewarmed threads does not interrupt any live chat.
  if(!conversationId)globalThis.window?.zyloLocalManager?.clearPrewarmedThreads?.();
  return copy(selection);
}
export function providerParams(params,runtime,previousProvider,method='thread/resume',previousConnection=previousProvider){
  const relay=checkRuntime(runtime);
  const switched=previousConnection&&previousConnection!==runtime.id;
  // The official CLI requires the rollout's original storage ID on resume.
  // Its transport is overridden with an immutable selected-provider route.
  const providerId=method==='thread/resume'&&previousProvider?previousProvider:runtime.id;
  if(!/^[a-z0-9_]{1,64}$/.test(providerId))throw Error('This chat has an invalid saved provider ID.');
  return {...params,
    model:switched?runtime.model:method==='thread/start'?(params.model??runtime.model):params.model,
    modelProvider:providerId,
    config:{...params.config,model_provider:providerId,
      ['model_providers.'+providerId]:{name:runtime.name,base_url:relay.href.replace(/\/$/,''),wire_api:runtime.wireApi,
        requires_openai_auth:false,experimental_bearer_token:'',request_max_retries:0}}
  };
}
async function bind(threadId,runtime,selection){
  if(!threadId)return;
  // Legacy test/relay callers can still use providerParams without binding.
  if(!runtime.connection)return;
  let response;
  try{response=await fetch(API+'/provider-runtime/bind',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId,connection:runtime.connection,...selection?{model:selection.model,reasoningEffort:selection.reasoningEffort}: {}}),signal:AbortSignal.timeout(5000)})}catch{}
  if(!response?.ok)throw Error('Could not route this chat to its provider. No chat request was sent.');
}
function withSelection(params,selection,turn){
  if(!selection)return params;
  const effort=selection.reasoningEffort;
  const prepared={...params,model:selection.model};
  // Do not let stale native aliases or config restore a cleared preference.
  delete prepared.effort;delete prepared.reasoningEffort;delete prepared.reasoning_effort;
  if(params.config || !turn){
    prepared.config={...params.config};delete prepared.config.model_reasoning_effort;
    if(!turn&&effort!=null)prepared.config.model_reasoning_effort=effort;
  }
  if(turn&&effort!=null)prepared.effort=effort;
  if(params.collaborationMode)prepared.collaborationMode={...params.collaborationMode,settings:{...params.collaborationMode.settings,model:selection.model,reasoning_effort:effort??null}};
  return prepared;
}
export async function prepareProviderRequest(hostId,method,params,readThread,options={}){
  if(hostId==='local'&&method==='thread/list'&&params?.modelProviders==null)return {...params,modelProviders:[]};
  if(hostId!=='local'||!ROUTED.has(method))return params;
  const id=params?.threadId;
  // Capture before any await: a selection made while connecting affects only
  // the next turn, never this request or another concurrently connecting chat.
  const prewarm=method==='turn/start'?prewarmed.get(id):null;
  const selection=getChatSelection(hostId,method==='thread/start'?null:id) || (prewarm?getChatSelection(hostId,null)||prewarm.selection:null);
  let previous=conversation(id)?.modelProvider || params?.modelProvider;
  if(!previous&&id&&readThread)previous=(await readThread(id)).thread?.modelProvider;
  if(NATIVE.has(previous))return params;
  const runtime=await runtimeFor(selection?.providerId || prewarm?.runtime.id || previous);
  const resolvedModel=selection?resolveModel(runtime.models,selection.model):null;
  if(selection && !resolvedModel)throw Error('This chat\'s model is no longer in its provider catalog. Choose an available model.');
  const routedSelection=selection?{...selection,model:resolvedModel}:null;
  let prepared=withSelection(params,routedSelection,method==='turn/start');
  if(method!=='turn/start')prepared=providerParams(prepared,runtime,previous,method,runtime.id);
  // Loaded CLI threads retain their original URL. Identify the thread on the
  // wire and bind only at a request boundary, not when the user changes the UI.
  if(method==='turn/start')await bind(id,runtime,routedSelection);
  requests.set(prepared,{selection:copy(routedSelection),runtime,model:prepared.model,isPrewarm:method==='thread/start'&&options.prewarm,adoptPrewarm:Boolean(prewarm)});
  return prepared;
}
export async function finishProviderRequest(hostId,method,params,result){
  const request=hostId==='local'&&ROUTED.has(method)&&requests.get(params);
  if(!request)return result;requests.delete(params);
  const id=method==='turn/start'&&result?params.threadId:result?.thread?.id;
  if(!id)return result;
  // Resume/fork/start can be followed immediately by compaction or other
  // provider traffic, before turn/start. Publish their successful transport
  // boundary now; the relay keeps already-started turn snapshots immutable.
  // Failed RPCs never reach this point and never alter a thread's binding.
  if(METHODS.has(method))await bind(id,request.runtime,request.selection);
  if(request.isPrewarm){
    prewarmed.set(id,request);
    if(prewarmed.size>100)prewarmed.delete(prewarmed.keys().next().value);
    return result;
  }
  // Do not overwrite a preference selected while the request was pending.
  if(method==='turn/start'&&!request.adoptPrewarm)return result;
  prewarmed.delete(id);
  const existing=getChatSelection(hostId,id);
  if(!existing){
    const model=request.selection?.model || request.model || result.model || request.runtime.model;
    const selection=request.selection || {providerId:request.runtime.id,model,reasoningEffort:params.effort??params.reasoningEffort??params.config?.model_reasoning_effort??null};
    if(validSelection(selection))save(hostId,id,selection);
  }
  return result;
}
// Legacy default-management callers retain their guard. Per-chat selection
// deliberately does not use these process-wide switching locks.
export function beginProviderSwitch(manager){
  if(!manager?.getCachedConversations||!manager?.getHasInProgressLocalConversation)throw Error('The local chat manager is not ready. Open a local chat, then try switching providers again.');
  if(switchingDefault)throw Error('A default provider change is in progress. Nothing was changed.');
  assertProviderIdle(manager);switchingDefault=true;return ()=>{switchingDefault=false};
}
export function assertProviderIdle(manager){
  const chats=manager?.getCachedConversations?.()||[];
  if(manager?.getHasInProgressLocalConversation?.()||chats.some(chat=>chat.threadRuntimeStatus?.type==='active'||chat.requests?.length||chat.turns?.at(-1)?.status==='inProgress'))throw Error('Finish or stop running tasks and pending approvals before switching default providers. Nothing was changed.');
}
