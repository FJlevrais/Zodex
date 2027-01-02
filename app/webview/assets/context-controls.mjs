import {context as normalizedContext} from './metrics.mjs';
import {preferences,createCheckpointer,availabilityMessage} from './context-policy.mjs';

const API='http://127.0.0.1:47831',PREFS='zodex.context.v1',ATTEMPTS='zodex.checkpointAttempts.v1';
function read(key,fallback) {try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}}
const getPreferences=()=>preferences(read(PREFS,{}));
function node(tag,text) {const n=document.createElement(tag);if(text!=null)n.textContent=text;return n}
function button(text,action) {const b=node('button',text);b.type='button';b.onclick=action;return b}
function activeId() {try{return decodeURIComponent(location.pathname.match(/^\/local\/([^/]+)/)?.[1]||'')}catch{return ''}}
function control() {return [...document.querySelectorAll('[data-codex-intelligence-trigger]')].find(n=>n.getClientRects().length)?.zyModelControl}
function selectedModel() {
  const chat=window.zyloLocalManager?.getConversation(activeId());
  return control()?.model||chat?.latestThreadSettings?.model||chat?.latestCollaborationMode?.settings?.model||chat?.latestModel||'';
}
let availability,availabilitySequence=0,availabilityBusy=false,lastAvailability='',lastCheck=0;
const preferenceViews=new Set();
function refreshPreferenceViews() {
  for(const view of preferenceViews) {if(!view.root.isConnected){preferenceViews.delete(view);continue}view.refresh()}
}
export function buildContextPreferences() {
  const root=node('div');root.className='zy-col zx-context-settings';
  const automatic=node('input');automatic.type='checkbox';automatic.setAttribute('aria-label','Automatic checkpoints');
  const warnings=node('input');warnings.type='checkbox';warnings.setAttribute('aria-label','Model availability warnings');
  const threshold=node('select');threshold.className='zy-input';threshold.setAttribute('aria-label','Checkpoint context threshold');
  for(const value of [70,80,90]) {const option=node('option',value+'% context used');option.value=value;threshold.append(option)}
  const row=(label,input)=>{const n=node('label');n.append(input,document.createTextNode(' '+label));return n};
  const hint=node('small','When enabled, checkpoints run only between turns at the selected threshold or after 90 completed replies. No running task is interrupted and no Continue message is sent. The provider may charge for summarization.');
  const status=node('p');status.setAttribute('role','status');
  const result=node('small');result.dataset.zxAvailability='';
  const check=button('Check selected model',()=>checkAvailability(true));
  const view={root,refresh(){const p=getPreferences();automatic.checked=p.automatic;warnings.checked=p.warnings;threshold.value=p.threshold;threshold.disabled=!p.automatic;result.textContent=availability?availabilityMessage(availability):'The selected chat model is checked without sending a chat request.'}};
  for(const input of [automatic,warnings,threshold]) input.onchange=()=>{
    try {
      localStorage.setItem(PREFS,JSON.stringify(preferences({automatic:automatic.checked,warnings:warnings.checked,threshold:threshold.value})));
      status.textContent='Saved. Automatic checkpoints '+(automatic.checked?'enabled.':'off.');
      window.dispatchEvent(new Event('zodex-context-preferences'));view.refresh();
    }catch{status.textContent='Could not save preferences. No checkpoint was started.';view.refresh()}
  };
  root.append(row('Automatic checkpoints',automatic),threshold,hint,row('Model availability warnings',warnings),result,check,status);
  check.className='zy-btn';preferenceViews.add(view);view.refresh();return root;
}
async function checkAvailability(force=false) {
  const model=selectedModel();
  if (!model || availabilityBusy&&!force || !force&&(!getPreferences().warnings || model===lastAvailability&&Date.now()-lastCheck<60000)) return;
  const sequence=++availabilitySequence;availabilityBusy=true;lastAvailability=model;lastCheck=Date.now();
  try {
    const reply=await fetch(API+'/model-availability?model='+encodeURIComponent(model)+(force?'&refresh=1':''),{signal:AbortSignal.timeout(7000)});
    if(!reply.ok)throw Error();const data=await reply.json();
    if(sequence!==availabilitySequence||selectedModel()!==model)return;
    availability=data;
  }catch{if(sequence===availabilitySequence)availability={model,status:'unknown'}}
  finally{if(sequence===availabilitySequence){availabilityBusy=false;refreshPreferenceViews();render()}}
}

const stages={preparing:'Preparing checkpoint', 'checking-model':'Checking compaction model',uploading:'Sending history',waiting:'Waiting for provider',
  summarizing:'Receiving summary',retrying:'Retrying compaction',completed:'Summary received · saving checkpoint',failed:'Compaction failed · original context kept',cancelled:'Compaction cancelled · original context kept'};
let host,progressBox,warningBox,noticeBox,manager,unsubscribe,checkpointer,tickTimer,polling=false,lastPoll=0,notice;
let jobs=[];
let usagePending=false;
const usageChecks=new Map();
async function restoreContextUsage() {
  const current=manager,id=activeId(),chat=current?.getConversation(id);
  if(!chat?.rolloutPath||normalizedContext(chat.latestTokenUsageInfo)||usagePending||Date.now()-(usageChecks.get(id)||0)<10000)return;
  const rolloutPath=chat.rolloutPath;
  usagePending=true;usageChecks.set(id,Date.now());
  if(usageChecks.size>100)usageChecks.delete(usageChecks.keys().next().value);
  try {
    const reply=await fetch(API+'/context-usage',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({threadId:id,rolloutPath}),signal:AbortSignal.timeout(5000)});
    if(!reply.ok)return;
    const {tokenUsage}=await reply.json();
    const usage=normalizedContext(tokenUsage);
    if(manager!==current||!usage)return;
    const {used,capacity}=usage;
    // Do not race a live token notification, replace another chat's state, or
    // emit an accounting event that would charge old usage to today's ledger.
    const normalized={...tokenUsage,modelContextWindow:capacity,last:{...tokenUsage.last,totalTokens:used}};
    current.updateConversationState(id,value=>{if(!normalizedContext(value.latestTokenUsageInfo)&&value.rolloutPath===rolloutPath)value.latestTokenUsageInfo=normalized});
  }catch{}finally{usagePending=false}
}
const confirmed=new Map(),pending=new Map(),scheduled=new Map(),dismissed=new Set();
function setNotice(text) {notice={text,until:Date.now()+30000};render()}
function mount() {
  if(host?.isConnected)return;
  host=node('aside');host.id='zx-context-controls';host.setAttribute('aria-label','Context and model status');
  const style=node('style',`
    #zx-context-controls{position:fixed;top:78px;right:20px;z-index:9998;width:min(390px,calc(100vw - 40px));display:grid;gap:8px;pointer-events:none;color:var(--text-primary,CanvasText);font:13px/1.45 system-ui;-webkit-app-region:no-drag}
    #zx-context-controls>section{pointer-events:auto;padding:13px 15px;border:1px solid color-mix(in srgb,currentColor 24%,transparent);border-radius:13px;background:var(--zy-sheet,var(--color-background-elevated-primary-opaque,Canvas));box-shadow:0 4px 20px #0002}
    #zx-context-controls section[hidden]{display:none}#zx-context-controls strong,#zx-context-controls small{display:block}
    #zx-context-controls small{opacity:.8;margin-top:4px;overflow-wrap:anywhere}#zx-context-controls button{padding:5px 10px;margin:8px 6px 0 0;border:1px solid #8886;border-radius:8px;cursor:pointer}
    #zx-context-controls button:focus-visible{outline:2px solid var(--accent,#78aaff);outline-offset:2px}
    #zx-context-controls progress{width:100%;height:5px;margin-top:8px;accent-color:var(--accent,#78aaff)}
    #zx-context-controls [data-warning]{border-color:#c59738}.zx-context-settings label{display:flex;align-items:center;gap:8px}.zx-context-settings small{line-height:1.5}
  `);
  progressBox=node('section');warningBox=node('section');noticeBox=node('section');speedBox=node('section');speedBox.setAttribute('aria-live','polite');
  warningBox.dataset.warning='';for(const box of [progressBox,warningBox,noticeBox,speedBox])box.hidden=true;
  host.append(style,progressBox,warningBox,noticeBox,speedBox);document.body.append(host);
}
async function cancelJob(job,b) {
  b.disabled=true;
  try {
    const reply=await fetch(API+'/compaction/cancel',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:job.id}),signal:AbortSignal.timeout(5000)});
    if(!reply.ok&&reply.status!==409)throw Error();lastPoll=0;
  }catch{setNotice('Could not cancel compaction. Use Stop in the chat to interrupt it.');b.disabled=false}
}
let progressSignature='',warningSignature='',noticeSignature='',progressDetails,speedBox;
const turnStartedAt=new Map(),outputSpeed=new Map();
function outputTokens(info) {
  const last=info?.last||info?.last_token_usage||info;
  for(const key of ['output_tokens','outputTokens','completion_tokens','completionTokens'])
    if(Number.isFinite(last?.[key])&&last[key]>=0)return last[key];
  const total=last?.total_tokens??last?.totalTokens,input=last?.input_tokens??last?.inputTokens;
  return Number.isFinite(total)&&Number.isFinite(input)&&total>=input?total-input:null;
}
function render() {
  if(!host?.isConnected)return;
  const id=activeId(),now=Date.now();
  const job=jobs.findLast(j=>j.threadId===id&&!dismissed.has(j.id)&&(!['completed','failed','cancelled'].includes(j.stage)||now-j.updatedAt<20000));
  const starting=pending.get(id);
  const show=job||starting&&now-starting.startedAt<120000;
  progressBox.hidden=!show;
  if(show){
    const done=job&&['completed','failed','cancelled'].includes(job.stage);
    const elapsed=Math.max(0,Math.floor(((done?job.updatedAt:now)-(job?.startedAt||starting.startedAt))/1000));
    const saved=job?.stage==='completed'&&(confirmed.get(id)||0)>=job.startedAt;
    const label=saved?'Checkpoint saved':job?stages[job.stage]||'Compacting context':'Starting automatic checkpoint';
    const detail=[elapsed+'s elapsed',job?.attempt?'attempt '+job.attempt+'/2':'',!job?starting.reason:''].filter(Boolean).join(' · ');
    const fallback=job&&job.model!==job.selectedModel?'Compaction uses '+job.model+' only. Chat model remains '+job.selectedModel+'.':'';
    const signature=JSON.stringify([job?.id,label,job?.attempt,starting?.reason,fallback,done]);
    if(signature!==progressSignature){
      progressSignature=signature;progressBox.replaceChildren();
      const heading=node('strong',label);heading.setAttribute('role','status');progressDetails=node('small');progressBox.append(heading,progressDetails);
      if(fallback)progressBox.append(node('small',fallback));
      if(job?.originalBytes>job.inputBytes)progressBox.append(node('small',`History upload: ${(job.inputBytes/1048576).toFixed(1)} MB · opaque reasoning replay excluded`));
      if(!done){const bar=node('progress');bar.setAttribute('aria-label',label);progressBox.append(bar)}
      if(job&&!done){const b=button('Cancel compaction',()=>cancelJob(job,b));progressBox.append(b)}
      if(done)progressBox.append(button('Dismiss',()=>{dismissed.add(job.id);render()}));
    }
    if(progressDetails.textContent!==detail)progressDetails.textContent=detail;
  }else progressSignature='';
  const model=selectedModel(),data=availability?.model===model?availability:null;
  // Provider model catalogs are often incomplete. A missing /models entry is
  // not proof that a model does not exist, so keep this out of the chat UI.
  const warn=false;
  warningBox.hidden=!warn;
  if(warn){
    const signature=JSON.stringify(data);
    if(signature!==warningSignature){warningSignature=signature;
      const heading=node('strong',data.status==='unavailable'?'Selected model unavailable':data.status==='not-listed'?'Selected model not listed':'Model availability not verified');heading.setAttribute('role','status');
      warningBox.replaceChildren(heading,node('small',availabilityMessage(data)),button('Choose model',()=>window.zyPicker?.()),button('Check again',()=>checkAvailability(true)));
    }
  }else warningSignature='';
  noticeBox.hidden=!notice||now>notice.until;
  if(!noticeBox.hidden&&noticeSignature!==notice.text){noticeSignature=notice.text;noticeBox.replaceChildren(node('small',notice.text),button('Dismiss',()=>{notice=null;render()}))}
  const speed=outputSpeed.get(id);
  speedBox.hidden=!speed;
  if(speed){speedBox.textContent=`${speed.rate.toFixed(1)} tok/s · ${speed.tokens.toLocaleString()} output tokens`;speedBox.title='Average output rate for the latest response';}
}
function canStart() {
  return !document.hidden&&!document.querySelector('dialog[open],#zylo-settings-pane')&&
    ![...document.querySelectorAll('[contenteditable="true"],textarea')].some(n=>n.getClientRects().length&&(n.value||n.textContent||'').trim())&&
    !jobs.some(j=>!['completed','failed','cancelled'].includes(j.stage));
}
function schedule(id) {
  if(!id||scheduled.has(id))return;
  const current=manager;
  scheduled.set(id,setTimeout(async()=>{
    scheduled.delete(id);if(manager!==current||!checkpointer)return;
    try {
      const run=()=>checkpointer(id);
      if(navigator.locks)await navigator.locks.request('zodex-auto-checkpoint:'+id,{ifAvailable:true},lock=>lock?run():false);
      else await run();
    }catch{setNotice('Automatic checkpoint could not start. Your original context is unchanged.')}
  },1500));
}
function connect(next) {
  unsubscribe?.();for(const timer of scheduled.values())clearTimeout(timer);scheduled.clear();pending.clear();manager=next;
  checkpointer=createCheckpointer({manager:next,prefs:getPreferences,currentId:activeId,canStart,
    attempted:(id,boundary)=>read(ATTEMPTS,{})[id]?.boundary===boundary,
    remember:(id,boundary)=>{
      const entries=Object.entries(read(ATTEMPTS,{})).slice(-99).filter(([key])=>key!==id);
      localStorage.setItem(ATTEMPTS,JSON.stringify(Object.fromEntries([...entries,[id,{boundary,at:Date.now()}]])));
    },
    onStart:(id,reason)=>{pending.set(id,{startedAt:Date.now(),reason});render()},
    onError:(id)=>{pending.delete(id);setNotice('Automatic checkpoint failed to start. Original context kept; use /compact to retry.')}
  });
  unsubscribe=manager.addNotificationCallback(['turn/started','turn/completed','item/completed','thread/tokenUsage/updated'],({method,params})=>{
    const id=params.threadId;
    if(method==='turn/started'){turnStartedAt.set(id,Date.now());return}
    if(method==='thread/tokenUsage/updated'){
      const tokens=outputTokens(params.tokenUsage||params.usage||params);
      const start=turnStartedAt.get(id);
      if(tokens!=null&&start!=null&&Date.now()>start){outputSpeed.set(id,{tokens,rate:tokens/((Date.now()-start)/1000)});render()}
      return;
    }
    if(method==='item/completed'&&params.item?.type==='contextCompaction'){
      confirmed.set(id,Date.now());pending.delete(id);if(confirmed.size>100)confirmed.delete(confirmed.keys().next().value);render();
    }
    if(method==='turn/completed'){
      turnStartedAt.delete(id);
      if(params.turn?.status!=='completed')pending.delete(id);
      schedule(id);
    }
  });
}
async function tick() {
  if(document.hidden)return;
  mount();
  if(window.zyloLocalManager&&manager!==window.zyloLocalManager)connect(window.zyloLocalManager);
  restoreContextUsage();
  checkAvailability();render();
  if(polling||Date.now()-lastPoll<1500)return;
  polling=true;lastPoll=Date.now();
  try {
    const reply=await fetch(API+'/compaction-progress',{signal:AbortSignal.timeout(2500)});
    if(reply.ok){const data=await reply.json();if(Array.isArray(data.jobs))jobs=data.jobs}
  }catch{if(jobs.some(j=>!['completed','failed','cancelled'].includes(j.stage)))setNotice('Compaction progress connection lost. Check the chat before continuing.')}
  finally{polling=false;render()}
}
if(typeof window!=='undefined'&&window===window.top&&!document.documentElement.matches('.compact-window')) {
  window.addEventListener('zylo-catalog',()=>{availability=null;lastAvailability='';availabilitySequence++;availabilityBusy=false;tick()});
  const changed=()=>{refreshPreferenceViews();render();if(getPreferences().automatic)schedule(activeId());if(getPreferences().warnings)checkAvailability()};
  window.addEventListener('zodex-context-preferences',changed);
  window.addEventListener('storage',event=>{if(event.key===PREFS)changed()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
  const start=()=>{tickTimer=setInterval(tick,1000);tick()};
  if(document.body)start();else document.addEventListener('DOMContentLoaded',start,{once:true});
  window.addEventListener('pagehide',()=>{clearInterval(tickTimer);unsubscribe?.();for(const timer of scheduled.values())clearTimeout(timer)},{once:true});
}
