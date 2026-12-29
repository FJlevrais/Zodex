// A saved rollout remembers its provider. Explicitly choose the current local
// connection on resume/fork instead of letting the CLI resurrect that endpoint.
const API='http://127.0.0.1:47831';
const METHODS=new Set(['thread/start','thread/resume','thread/fork']);
const ROUTED=new Set([...METHODS,'turn/start']);
const MARKERS='zodex.threadProviders.v1',requests=new WeakMap(),pending=new Set(),nextModels=new Map();
let switching=false,lookups=0;
function markers(){try{const value=JSON.parse(localStorage.getItem(MARKERS)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return {}}}
export function providerParams(params,runtime,previousProvider,method='thread/resume',previousConnection=previousProvider) {
  if (!runtime || !/^[a-z0-9_]{1,64}$/.test(runtime.id||'')) throw Error('No valid provider is selected. Open Providers & models.');
  const relay=new URL(runtime.runtimeUrl);
  if (relay.protocol!=='http:' || relay.hostname!=='127.0.0.1' || relay.username || relay.password || relay.search || relay.hash) throw Error('The local provider relay is unavailable. Restart Zodex.');
  const switched=previousConnection&&previousConnection!==runtime.id;
  // The current official CLI forbids changing the stored provider ID on resume.
  // Keep that compatibility key, but override its entire transport for this
  // request. New chats/forks use the real selected provider ID.
  const providerId=method==='thread/resume'&&previousProvider?previousProvider:runtime.id;
  if(!/^[a-z0-9_]{1,64}$/.test(providerId))throw Error('This chat has an invalid saved provider ID.');
  return {...params,
    // This is the model the user explicitly selected with the new provider.
    // Same-provider resumes keep the chat's own model, including null/inherit.
    model:switched?runtime.model:method==='thread/start'?(params.model??runtime.model):params.model,
    modelProvider:providerId,
    config:{...params.config,model_provider:providerId,
      ['model_providers.'+providerId]:{name:runtime.name,base_url:relay.href.replace(/\/$/,''),wire_api:runtime.wireApi,
        requires_openai_auth:false,experimental_bearer_token:'',request_max_retries:0}}
  };
}
export async function prepareProviderRequest(hostId,method,params,readThread) {
  // null means "current provider" to the CLI, which makes an innocent provider
  // switch hide all older chats. An explicit empty filter means all providers.
  if(hostId==='local'&&method==='thread/list'&&params?.modelProviders==null)return {...params,modelProviders:[]};
  if (hostId!=='local' || !ROUTED.has(method)) return params;
  if(switching)throw Error('Provider change in progress. Wait for it to finish before starting a turn.');
  let previous=globalThis.window?.zyloLocalManager?.getConversation(params?.threadId)?.modelProvider||params?.modelProvider;
  // Copilot owns a separate authenticated proxy, not the local saved connection.
  if(previous==='codex_vscode_copilot')return params;
  lookups++;
  try {
  let runtime;
  try {
    const response=await fetch(API+'/provider-runtime',{signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw Error();runtime=await response.json();
  } catch { throw Error('Could not verify the selected provider. No chat request was sent. Restart Zodex or reopen Providers & models.'); }
  if(!previous&&params?.threadId&&readThread)previous=(await readThread(params.threadId)).thread?.modelProvider;
  if(previous==='codex_vscode_copilot')return params;
  const last=markers()[params?.threadId];
  const connection=runtime.connection||runtime.id;
  const switched=last?last!==connection&&last!==runtime.id:Boolean(previous&&previous!==runtime.id);
  let prepared;
  if(method==='turn/start'){
    const model=switched?runtime.model:nextModels.get(params.threadId)?.connection===connection?nextModels.get(params.threadId).model:null;
    // Only an explicit provider change selects its chosen model. Normal turns
    // retain every native model/reasoning/permission field exactly as supplied.
    prepared=model?{...params,model,...params.collaborationMode?{collaborationMode:{...params.collaborationMode,settings:{...params.collaborationMode.settings,model}}}:{}}:{...params};
  }else prepared=providerParams(params,runtime,previous,method,switched?'__changed__':runtime.id);
  const request={connection,model:runtime.model,switched};
  requests.set(prepared,request);pending.add(request);return prepared;
  } finally {lookups--}
}
export function finishProviderRequest(hostId,method,params,result) {
  const request=ROUTED.has(method)&&hostId==='local'&&requests.get(params);
  if(!request)return result;
  pending.delete(request);requests.delete(params);
  const selected=request.connection,id=method==='turn/start'&&result?params.threadId:result?.thread?.id;
  if(selected&&id){
    // Remember only successful routing. Later same-provider resumes preserve
    // each chat's own model rather than resetting it to the provider default.
    try{const entries=Object.entries(markers()).filter(([key])=>key!==id).slice(-999);localStorage.setItem(MARKERS,JSON.stringify(Object.fromEntries([...entries,[id,selected]])))}catch{}
    if(method==='turn/start')nextModels.delete(id);
    else if(request.switched)nextModels.set(id,{connection:selected,model:request.model});
  }
  return result;
}

export function beginProviderSwitch(manager) {
  if(!manager?.getCachedConversations||!manager?.getHasInProgressLocalConversation)throw Error('The local chat manager is not ready. Open a local chat, then try switching providers again.');
  if(switching||lookups||pending.size)throw Error('A local chat is connecting. Wait for it to finish, then switch providers. Nothing was changed.');
  assertProviderIdle(manager);
  switching=true;
  return ()=>{switching=false};
}

export function assertProviderIdle(manager) {
  const chats=manager?.getCachedConversations?.()||[];
  if (manager?.getHasInProgressLocalConversation?.() || chats.some(chat=>chat.threadRuntimeStatus?.type==='active'||chat.requests?.length||chat.turns?.at(-1)?.status==='inProgress')) {
    throw Error('Finish or stop running tasks and pending approvals before switching providers. Nothing was changed.');
  }
}
