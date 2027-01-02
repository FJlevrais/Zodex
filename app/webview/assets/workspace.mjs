import { agents, context, localDay, record } from './metrics.mjs';
import qrcode from './qrcode.mjs';

const desktop = window.zodexDesktop;
const number = n => n.toLocaleString();
const read = (key, fallback) => JSON.parse(localStorage.getItem('workspace.' + key) || 'null') ?? fallback;
const write = (key, value) => localStorage.setItem('workspace.' + key, JSON.stringify(value));
const ledger = () => read('usage', { threads:{}, days:{} });
function activeId() {
  const value=location.pathname.match(/^\/local\/([^/]+)/)?.[1] || '';
  try{return decodeURIComponent(value)}catch{return ''}
}
const chat = () => manager?.getConversation(activeId());
let manager, unsubscribe, tab = 'Agents', busy = false, usageError = '';
const baselines = new Map();
let lastWorking;
function reportActivity() {
  let state = 'idle';
  for (const c of manager?.getCachedConversations() || []) {
    const runtime = c.threadRuntimeStatus;
    if (c.turns?.at(-1)?.status !== 'inProgress' && runtime?.type !== 'active') continue;
    state = 'waiting';
    if (!runtime?.activeFlags?.some(flag => flag === 'waitingOnApproval' || flag === 'waitingOnUserInput')) {
      state = 'running';
      break;
    }
  }
  if (state !== lastWorking) {
    desktop?.working?.(state !== 'idle', state === 'running');
    lastWorking = state;
  }
}

function connect(next) {
  unsubscribe?.();
  manager = next;
  baselines.clear();
  for (const c of manager.getCachedConversations()) if (c.latestTokenUsageInfo) baselines.set(c.id, c.latestTokenUsageInfo);
  unsubscribe = manager.addNotificationCallback(['turn/started', 'turn/completed', 'thread/status/changed', 'thread/tokenUsage/updated'], ({ method, params }) => {
    if (method !== 'thread/tokenUsage/updated') queueMicrotask(reportActivity);
    if (method === 'turn/completed' || method === 'thread/status/changed') return;
    const { threadId, tokenUsage } = params;
    const c = manager.getConversation(threadId);
    if (method === 'turn/started') {
      baselines.set(threadId, c?.latestTokenUsageInfo);
      return;
    }
    const day = localDay(), baseline = baselines.get(threadId);
    const model = c?.latestModel || c?.latestCollaborationMode?.settings?.model || 'Unknown model';
    const key = [c?.modelProvider, model].filter(Boolean).join(' / ');
    const save = () => {
      const data = ledger();
      record(data, threadId, tokenUsage, key, day, baseline);
      write('usage', data);
      if (panel.open && tab === 'Usage' && !body.querySelector('select:focus')) showUsage();
    };
    (navigator.locks ? navigator.locks.request('zodex-usage', save) : Promise.resolve().then(save))
      .catch(err => { usageError = 'Could not save usage: ' + err.message; });
  });
}

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(label, action, cls) {
  const b = node('button', label, cls);
  b.type = 'button';
  b.onclick = async () => {
    if (b.disabled || (busy && !header.contains(b) && !(tab==='Sync'&&(nav.contains(b)||b.dataset.back)))) return;
    const operation=Symbol();
    busy = operation; b.disabled = true; message.textContent = '';
    try { await action(); } catch (err) { if(busy===operation)message.textContent = err.message; }
    finally { if(busy===operation)busy=false; b.disabled = false; }
  };
  return b;
}
const chatMenu=node('div');chatMenu.id='zx-chat-context-menu';chatMenu.setAttribute('role','menu');chatMenu.hidden=true;
const deleteChatButton=node('button');deleteChatButton.type='button';deleteChatButton.setAttribute('role','menuitem');deleteChatButton.setAttribute('aria-label','Delete chat');
deleteChatButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none"><path d="M2.5 4h11M6 4V2.5h4V4m2.5 0-.6 9.5H4.1L3.5 4m3 2.2v4.8m3-4.8v4.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Delete</span>';
chatMenu.append(deleteChatButton);
let selectedDeleteChatId='';
function closeChatMenu(){chatMenu.hidden=true;selectedDeleteChatId=''}
document.addEventListener('contextmenu',event=>{
  const anchor=event.target instanceof Element?event.target.closest('a[href]'):null;
  const match=anchor?.getAttribute('href')?.match(/^\/local\/([^/?#]+)/);
  if(!match)return;
  let id;try{id=decodeURIComponent(match[1])}catch{return}
  if(!id||!manager)return;
  event.preventDefault();selectedDeleteChatId=id;
  if(!chatMenu.isConnected)document.body.append(chatMenu);
  chatMenu.hidden=false;
  const x=Math.max(8,Math.min(event.clientX,window.innerWidth-176));
  const y=Math.max(8,Math.min(event.clientY,window.innerHeight-52));
  chatMenu.style.left=x+'px';chatMenu.style.top=y+'px';
});
deleteChatButton.addEventListener('click',async()=>{
  const id=selectedDeleteChatId;closeChatMenu();if(!id||!manager)return;
  const title=manager.getConversation(id)?.title||'this chat';
  if(!window.confirm(`Delete “${title}”? This permanently removes the chat.`))return;
  try{
    await manager.sendRequest('thread/delete',{threadId:id});
    try{
      const key='zodex.chatModels.v1',saved=JSON.parse(localStorage.getItem(key)||'{}');
      delete saved[JSON.stringify(['local',id])];localStorage.setItem(key,JSON.stringify(saved));
    }catch{}
  }catch(error){window.__zyToast?.('Could not delete chat: '+(error?.message||'Request failed'),true)}
});
document.addEventListener('pointerdown',event=>{if(!chatMenu.hidden&&!chatMenu.contains(event.target))closeChatMenu()},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeChatMenu()});
function block(title, details, ...actions) {
  const box = node('article'), text = node('div');
  text.append(node('strong', title), node('small', details));
  box.append(text, ...actions);
  return box;
}
const panel = node('dialog'), nav = node('nav'), body = node('section'), message = node('p');
panel.id = 'zx-workspace'; panel.setAttribute('aria-label', 'Workspace');
message.setAttribute('role', 'status');
const header = node('header');
header.append(node('h2', 'Workspace'), button('Close', () => panel.close()));
panel.append(header, nav, body, message);
const pages = { Agents: showAgents, Usage: showUsage, Checkpoints: showPoints, Sync: showSync, Updates: showUpdates };
window.zodexOpenWorkspace = name => {
  if (busy || !Object.hasOwn(pages, name)) return;
  message.textContent = '';
  openTab(name);
};
for (const name of Object.keys(pages)) nav.append(button(name, () => openTab(name)));
function openTab(name) {
  if (tab === 'Sync') stopSyncView();
  tab = name;
  if (tab === 'Usage') selectedDay = localDay();
  for (const b of nav.children) b.setAttribute('aria-pressed', String(b.textContent === tab));
  pages[tab]();
  if (!panel.open) panel.showModal();
}

const mobile = (action, input) => desktop.mobile(action, input);
let syncTimer, syncGeneration = 0, inviting = false;
function stopSyncView() {
  clearInterval(syncTimer); syncGeneration++;
  if (inviting) mobile('cancel').catch(console.error);
  inviting = false;
}
function pollSync(callback,delay){
  const generation=syncGeneration;
  let running=false;
  clearInterval(syncTimer);
  syncTimer=setInterval(async()=>{
    if(running||busy||generation!==syncGeneration)return;
    running=true;
    try{await callback();}
    catch(e){if(generation===syncGeneration){stopSyncView();message.textContent=e.message||'Sync unavailable. Reopen Sync to retry.';}}
    finally{running=false;}
  },delay);
}
panel.addEventListener('close', stopSyncView);
async function showSync() {
  stopSyncView();
  const generation = syncGeneration;
  try {
    const state = await mobile('status');
    if (tab !== 'Sync' || generation !== syncGeneration) return;
    const controls = node('div',null,'controls');
    const name = node('input'); name.placeholder = 'Account name'; name.maxLength = 48;
    const host = node('select'); host.title = 'Connection type';
    const preferred = state.hosts.some(h=>h.ip===state.host) ? state.host : state.hosts.find(h=>/wi-?fi/i.test(h.label))?.ip;
    for (const {ip,label} of state.hosts) host.add(new Option(`${label} · ${ip}`,ip,false,ip === preferred));
    if (state.canPublish) host.add(new Option('Internet · No phone VPN','internet',false,state.host==='internet'));
    const hint = node('p');
    host.onchange=()=>{hint.textContent=!state.online && host.value==='internet' ? 'Publishes only Zodex Sync through Tailscale Funnel on this PC. Anyone can reach the endpoint, but only paired devices can access chats. Keep Zodex and Tailscale running on the PC.' : '';};
    host.onchange();
    if (!state.name) controls.append(name);
    if (!state.online) controls.append(host,button(state.name ? 'Start sharing' : 'Create & share', async () => {
      await mobile('enable',{name:name.value,host:host.value}); await showSync();
    },'primary'));
    else controls.append(button('Pair Android', async () => {
      const link = await mobile('invite');
      if (generation !== syncGeneration) return;
      inviting = true;
      const qr = qrcode(0,'M'); qr.addData(link); qr.make();
      const canvas = node('canvas'); const size = qr.getModuleCount();
      canvas.width = canvas.height = (size+8)*4;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.fillStyle='black';
      for (let y=0;y<size;y++) for (let x=0;x<size;x++) if (qr.isDark(y,x)) ctx.fillRect((x+4)*4,(y+4)*4,4,4);
      const until = Date.now()+120000;
      body.replaceChildren(block('Pair with '+state.name,'Scan with your phone camera or paste the link into Zodex. Private, single use, expires in two minutes.',button('Cancel',showSync)),canvas,
        button('Copy pairing link',async()=>{ await navigator.clipboard.writeText(link); message.textContent='Pairing link copied.'; }));
      pollSync(async()=>{
        if (Date.now()>until || (await mobile('status')).devices.length !== state.devices.length) {
          if (generation === syncGeneration) showSync();
        }
      },2000);
    },'primary'),button('Stop sharing',async()=>{ await mobile('disable'); await showSync(); }));
    const online = state.host==='internet' ? 'Internet sharing on · Android 1.1+ works over mobile data or any Wi-Fi. Keep the PC online.' : `Online at ${state.host} · Keep Zodex open on this network.`;
    body.replaceChildren(block(state.name || 'Your desktop account',state.online ? online : state.error || 'Choose a connection for your phone.'), controls,hint,
      node('p','Enable PC builds to give each new phone chat its own folder, or choose an existing project. The PC agent can edit files and run commands in the background.'));
    if (!state.name) return;
    for (const d of state.devices) {
      const row=block(d.name,d.folder ? `PC tasks · ${d.folder}` : 'Paired '+new Date(d.created).toLocaleString(),
        button(d.folder?'Change project':'Choose project',async()=>{await mobile('project',{id:d.id});await showSync();},'primary'));
      if(!d.managed)row.append(button('Enable PC builds',async()=>{await mobile('project',{id:d.id,managed:true});await showSync();}));
      if(d.folder)row.append(button('Revoke tasks',async()=>{await mobile('project',{id:d.id,revoke:true});await showSync();}));
      row.append(button(d.browser?'Stop browser sharing':'Share browser tabs',async()=>{
        await mobile('browser',{id:d.id,enabled:!d.browser});await showSync();
      }));
      row.append(button('Remove',async()=>{await mobile('remove',{id:d.id});await showSync();}));
      body.append(row);
    }
    const actions = node('div',null,'controls');
    actions.append(button('New synced chat',()=>syncChat(), 'primary'));
    if (chat()) actions.append(button('Copy current chat',async()=>{
      const {thread} = await manager.readThread(activeId(),{includeTurns:true});
      const messages = [];
      for (const turn of thread.turns) for (const item of turn.items) {
        if (item.type === 'userMessage') messages.push({role:'user',content:item.content.filter(i=>i.type==='text').map(i=>i.text).join('\n')});
        if (item.type === 'agentMessage') messages.push({role:'assistant',content:item.text});
      }
      await mobile('copy',{title:thread.name || thread.preview,messages}); await showSync();
    }));
    body.append(actions);
    for (const c of state.chats) body.append(block(c.title,(c.desktop?'Desktop · ':c.project?c.project+' · ':'')+(c.fileCount?`${c.fileCount} files · `:'')+(c.working ? 'Working…' : new Date(c.updated).toLocaleString()),button('Open',()=>syncChat(c.id)),...(c.desktop?[]:[button('Delete',async()=>{
      const confirm = button('Delete for all devices',async()=>{await mobile('delete',{id:c.id});await showSync();});
      stopSyncView(); body.replaceChildren(block(c.title,'This permanently deletes the synced copy.',button('Cancel',showSync),confirm));
    })])));
    pollSync(async()=>{
      if (busy || inviting || !state.online) return;
      const next = await mobile('status');
      if (generation === syncGeneration && JSON.stringify(next)!==JSON.stringify(state)) showSync();
    },3500);
  } catch (e) { if(generation===syncGeneration)message.textContent=e.message; }
}
async function syncChat(id,fromSidebar=false) {
  stopSyncView(); const generation = syncGeneration;
  let chat = id ? await mobile('chat',{id}) : {messages:[]};
  if (generation !== syncGeneration) return;
  const log = node('div',null,'sync-log'), input = node('textarea'); input.placeholder='Message your desktop AI'; input.maxLength=16000;
  const send = button('Send',async()=>{
    input.disabled=true; message.textContent='Waiting for your provider…';
    try {
      const next = await mobile('send',{id,text:input.value,revision:chat.messages.length});
      if (generation === syncGeneration) { message.textContent=''; await syncChat(next.id,fromSidebar); }
    } finally { input.disabled=false; }
  },'primary');
  const files=node('div');
  const attach=button('Share file',async()=>{
    const result=await mobile('pickFile',{id});if(!result||generation!==syncGeneration)return;
    if(!id){const draft=input.value;await syncChat(result.id);const editor=body.querySelector('textarea');if(editor)editor.value=draft;}
    else{chat=await mobile('chat',{id});draw();}
  });
  const back=button(fromSidebar?'All mobile chats':'Back',fromSidebar?showMobileChats:showSync);back.dataset.back='true';
  const title=block(chat.title || 'New synced chat',chat.project?`PC task · ${chat.project} · Continue on your phone`:chat.desktop?'Desktop history · Replies here stay in Sync':'Shared with paired devices',attach,back);
  body.replaceChildren(title,log,files);
  if(chat.location)body.append(block('PC project',chat.location,button('Open folder',()=>mobile('openBuild',{id}))));
  if(!chat.project)body.append(input,send);
  function draw() {
    const reading=log.childElementCount&&log.scrollHeight-log.scrollTop-log.clientHeight>80,position=log.scrollTop;
    files.replaceChildren(...(chat.files||[]).map(f=>block(f.name,Math.ceil(f.size/1024)+' KB',button('Save',()=>mobile('saveFile',{id,key:f.key})),...(f.embedded?[]:[button('Remove',async()=>{await mobile('removeFile',{id,key:f.key});chat=await mobile('chat',{id});draw()})]))));
    log.replaceChildren(...chat.messages.map(m=>block(m.role==='user'?'You':'Zodex',m.content)));
    if(chat.working)log.append(block('Working on your PC','Waiting for the next reply…'));
    log.scrollTop=reading?position:log.scrollHeight;
  }
  draw(); input.focus();
  if (id) pollSync(async()=>{
    if (busy) return;
    try { const next=await mobile('chat',{id}); if (generation===syncGeneration && (next.updated!==chat.updated||next.working!==chat.working||next.messages.length!==chat.messages.length)) { chat=next; draw(); } }
    catch (e) { if (generation===syncGeneration) {stopSyncView(); message.textContent=e.message;} }
  },3500);
}
function visit(id) {
  panel.close(); history.pushState({}, '', '/local/' + encodeURIComponent(id));
  dispatchEvent(new PopStateEvent('popstate'));
}
function showAgents() {
  const rows = agents(manager);
  const items = rows.map(a => {
    const seconds = Math.max(0, Math.floor(a.elapsed / 1000));
    const time = Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : '';
    const parent = manager.getConversation(a.parent)?.title || a.parent.slice(0,8);
    const details = [a.running ? 'Running' : a.status, time, a.model, a.tokens != null && number(a.tokens) + ' tokens', 'From ' + parent].filter(Boolean).join(' · ');
    const item = block(a.name, details, button('Open', () => visit(a.id)));
    if (a.running) {
      item.className = 'running';
      item.append(button('Stop', async () => {
        await manager.interruptConversationSelf(a.id);
        message.textContent = 'Stop requested for ' + a.name;
      }));
    }
    return item;
  });
  const summary = `${rows.filter(a => a.running).length} running · ${rows.length} loaded`;
  body.replaceChildren(node('p', summary), ...(items.length ? items : [block('No agents yet', 'Subagents will appear here when a conversation starts one.')]));
}

let selectedDay = localDay();
function showUsage() {
  const { days } = ledger();
  const dates = node('select'); dates.setAttribute('aria-label','Usage date');
  for (const d of [...new Set([localDay(), ...Object.keys(days)])].sort().reverse()) dates.add(new Option(d === localDay() ? 'Today · ' + d : d, d));
  dates.value = selectedDay;
  dates.onchange = () => { selectedDay = dates.value; showUsage(); };
  const rows = days[selectedDay] || [];
  const tokens = rows.reduce((sum, r) => sum + r.input + r.output, 0);
  const cached = rows.reduce((sum, r) => sum + r.cached, 0);
  const metrics = node('div', null, 'metrics');
  const ctx = context(chat()?.latestTokenUsageInfo);
  for (const [label, value] of [['Daily tokens', number(tokens)], ['Cached input', number(cached)], ['Context left', ctx ? number(ctx.remaining) : '—']]) {
    const box = node('div'); box.append(node('small', label), node('strong', value)); metrics.append(box);
  }
  body.replaceChildren(dates, metrics);
  if (ctx) body.append(node('p', `${number(ctx.used)} of ${number(ctx.capacity)} context tokens used in this chat (${ctx.percent}%).`));
  body.append(node('p', usageError || 'Local usage since tracking started, including subagents. Cached tokens are included in input.'));
  for (const row of rows) body.append(block(row.model, `${number(row.input)} input · ${number(row.cached)} cached · ${number(row.output)} output`));
}

const points = () => read('checkpoints', []);
function remember(point) { write('checkpoints', [point, ...points()]); }
function showPoints() {
  const c = chat();
  body.replaceChildren(node('p', 'Save a chat fork at the latest message. Optionally snapshot files at a Git project root. Restoring files keeps files added later.'));
  if (c) {
    const name = node('input'); name.placeholder = 'Checkpoint name'; name.maxLength = 80;
    const files = node('input'); files.type = 'checkbox'; files.disabled = !c.cwd;
    const label = node('label','Include project files '); label.append(files);
    const create = button('Save checkpoint', async () => {
      if (c.id !== activeId() || chat()?.turns?.at(-1)?.status === 'inProgress') throw Error('Wait for this chat to finish and reopen Checkpoints.');
      const git = files.checked ? await desktop.snapshot(c.cwd) : null;
      if (files.checked && !git) return;
      const point = { name: name.value.trim() || c.title || 'Checkpoint', date: Date.now(), cwd:c.cwd, git };
      try {
        point.fork = await manager.forkConversationFromLatest({ sourceConversationId:c.id, cwd:c.cwd, workspaceRoots:c.cwd ? [c.cwd] : [], collaborationMode:c.latestCollaborationMode });
        if (!point.fork) throw Error('Could not fork the chat.');
      } finally { if (git || point.fork) { remember(point); showPoints(); } }
    }, 'primary');
    const controls = node('div', null, 'controls'); controls.append(name,label,create); body.append(controls);
  } else body.append(node('p', 'Open a local chat to save a checkpoint.'));
  for (const p of points()) {
    const item = block(p.name, new Date(p.date).toLocaleString() + ' · ' + (p.cwd || 'Chat only'));
    if (p.fork) item.append(button('Resume copy', async () => {
      const id = await manager.forkConversationFromLatest({ sourceConversationId:p.fork, cwd:p.cwd,
        workspaceRoots:p.cwd ? [p.cwd] : [], addForkedSyntheticItem:false });
      if (!id) throw Error('Could not resume this checkpoint.');
      visit(id);
    }));
    if (p.git) item.append(button('Preview restore', () => previewRestore(p)));
    body.append(item);
  }
}
async function previewRestore(p) {
  const { changes, patch, revision } = await desktop.preview(p.cwd, p.git);
  const back = button('Back', showPoints);
  body.replaceChildren(block(p.name, p.cwd, back));
  if (!changes.length) { body.append(node('p', 'All checkpoint files already match.')); return; }
  body.append(node('p', `${changes.length} affected files. Minus lines are current content; plus lines are the checkpoint. Later files are kept.`));
  const list = node('div', null, 'file-list');
  for (const change of changes) list.append(node('div', change.action + ' · ' + change.file));
  body.append(list, node('pre', patch), button('Restore reviewed files', async () => {
    if (manager?.getCachedConversations().some(t => t.cwd === p.cwd && t.turns?.at(-1)?.status === 'inProgress')) throw Error('Finish active tasks in this project first.');
    const git = await desktop.restore(p.cwd, p.git, revision);
    if (!git) return;
    remember({ name:'Before restoring ' + p.name, cwd:p.cwd, git, date:Date.now() });
    showPoints(); message.textContent = 'Files restored. A backup was added to Checkpoints.';
  }, 'primary'));
}
function showUpdates() {
  const check = button('Check for updates', async () => {
    message.textContent = 'Checking GitHub…';
    const info = await desktop.check();
    if(!panel.open || !check.isConnected)return;
    if (!info.version) { message.textContent = info.empty ? 'No releases published on this fork yet.' : 'You’re up to date.'; return; }
    message.textContent = '';
    body.replaceChildren(block('Zodex ' + info.version, `${(info.size / 1048576).toFixed(1)} MB · App package only`, button('Update and restart', async () => {
      if (manager?.getCachedConversations().some(c => c.turns?.at(-1)?.status === 'inProgress')) throw Error('Wait for running tasks to finish.');
      message.textContent = 'Waiting for confirmation, download and verification…';
      message.textContent = await desktop.update(info.version) ? 'Restarting…' : 'Canceled.';
    }, 'primary')));
  });
  body.replaceChildren(block('Zodex 2.3.3', 'Stable releases · FJlevrais/Zodex', check), node('p', 'Downloads only the app package. Verifies its SHA-256 before restarting and keeps the previous package as app.asar.previous.'));
}

const launcher = button('Workspace', () => openTab('Agents'));
launcher.id = 'zx-launch';
const mobileSection=node('section');mobileSection.id='zx-mobile-chats';mobileSection.hidden=true;
const mobileHeading=button('Mobile chats',()=>openMobile());
const mobileRows=node('div');mobileSection.append(mobileHeading,mobileRows);
let mobileSummary='',loadingMobile=false;
function phoneStatus(c){return c.review?'Review on phone':c.working?'Working…':c.project?'Build':'Chat'}
async function refreshMobileChats(){
  if(loadingMobile||document.hidden||!mobileSection.isConnected||!desktop?.mobile)return;
  loadingMobile=true;
  try{
    const rows=await mobile('mobileChats');
    const signature=JSON.stringify(rows);if(signature===mobileSummary)return;
    mobileSummary=signature;mobileSection.hidden=!rows.length;
    mobileHeading.textContent=`Mobile chats · ${rows.length}`;
    mobileRows.replaceChildren(...rows.slice(0,3).map(c=>{
      const b=button('',()=>openMobile(c.id));
      b.append(node('span',c.title),node('small',phoneStatus(c)));b.title=c.title;
      if(c.working)b.className='working';
      return b;
    }));
  }catch(e){console.warn('Mobile chats unavailable',e.message)}finally{loadingMobile=false}
}
async function openMobile(id){
  stopSyncView();tab='Sync';
  panel.classList.add('mobile-view');header.querySelector('h2').textContent='Mobile chats';
  body.replaceChildren(node('p','Loading…'));panel.showModal();
  if(id)await syncChat(id,true);else await showMobileChats();
}
async function showMobileChats(){
  stopSyncView();const generation=syncGeneration;
  let previous='';
  async function render(){
    const rows=await mobile('mobileChats');
    if(generation!==syncGeneration||previous===JSON.stringify(rows))return;
    previous=JSON.stringify(rows);
    body.replaceChildren(...rows.map(c=>block(c.title,phoneStatus(c)+' · '+new Date(c.updated).toLocaleString(),button('Open',()=>syncChat(c.id,true)))));
    if(!rows.length)body.append(node('p','No mobile chats yet.'));
  }
  await render();if(generation===syncGeneration)pollSync(render,3000);
}
panel.addEventListener('close',()=>{
  panel.classList.remove('mobile-view');header.querySelector('h2').textContent='Workspace';
});
const meter = button('', () => openTab('Usage'));
meter.id = 'zx-meter';
let sentPalette='';
function syncPalette(){
  if(!desktop?.mobile || document.documentElement.matches('.compact-window'))return;
  const style=getComputedStyle(document.documentElement),name=localStorage.getItem('sky-theme')||'Default';
  const dark=document.documentElement.classList.contains('electron-dark')||style.colorScheme==='dark';
  const pick=(key,fallback)=>style.getPropertyValue(key).trim()||fallback;
  const base=pick('--bg-canvas',pick('--color-token-main-surface-primary',dark?'#171717':'#ffffff'));
  const colors=[base,pick('--zy-pane',pick('--vscode-sideBar-background',base)),pick('--text-primary',pick('--color-token-foreground',dark?'#fafafa':'#181818')),pick('--accent',pick('--color-accent-blue','#3580dc')),pick('--zy-glow',base)];
  const signature=JSON.stringify([name,...colors]);if(signature===sentPalette)return;
  const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  if(!ctx)return;
  const [canvas,pane,ink,accent,glow]=colors.map(value=>{
    ctx.clearRect(0,0,1,1);ctx.fillStyle=value;ctx.fillRect(0,0,1,1);
    return '#'+Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('');
  });
  const mode=name.startsWith('Liquid Glass')?'glass':name==='Aurora Mesh'?'mesh':['Default','Editorial Paper'].includes(name)?'flat':'gradient';
  sentPalette=signature;
  mobile('theme',{base:canvas,pane,ink,accent,glow,mode}).catch(()=>{sentPalette=''});
}
function tick() {
  if (window.zyloLocalManager && manager !== window.zyloLocalManager) connect(window.zyloLocalManager);
  reportActivity();
  const row = document.getElementById('zylo-account-row');
  if (row && row.previousElementSibling !== launcher) row.before(launcher);
  if(row&&launcher.previousElementSibling!==mobileSection){launcher.before(mobileSection);refreshMobileChats()}
  const trigger = Array.from(document.querySelectorAll('button[data-codex-intelligence-trigger]')).find(b => b.getClientRects().length);
  if (trigger) {
    trigger.parentElement.setAttribute('data-zx-model-controls', '');
    if (trigger.previousElementSibling !== meter) trigger.before(meter);
  }
  const approval = Array.from(document.querySelectorAll('button')).find(b => {
    if (!b.getClientRects().length) return false;
    const label = b.textContent.trim().replace(/\s+/g, ' ');
    return label === 'Manual approve' || label === 'Auto approve' || label === 'Full Access' || label === 'Custom';
  });
  if (approval && !approval.hasAttribute('data-zx-approval-control')) approval.setAttribute('data-zx-approval-control', '');
  if (!trigger) meter.remove();
  const info = context(chat()?.latestTokenUsageInfo);
  const text = info ? `${info.percent}%` : '—';
  const title = info ? `${number(info.remaining)} tokens left · ${number(info.used)} / ${number(info.capacity)} used` : 'Context usage not reported by this provider yet · Open Usage';
  if (meter.title !== title) {
    meter.textContent = text;
    meter.style.setProperty('--fill', (info?.percent || 0) + '%');
    meter.dataset.level = info?.percent >= 90 ? 'high' : info?.percent >= 75 ? 'medium' : 'low';
    meter.title = title;
    meter.setAttribute('aria-label', title);
  }
  if (panel.open && !busy && tab === 'Agents' && !body.contains(document.activeElement)) showAgents();
}
if (window === window.top && !document.documentElement.matches('.compact-window')) {
  document.body.append(panel);
  const failures=new Set();
  function refreshWorkspace(){
    for(const update of [tick,syncPalette]){
      try{update();failures.delete(update)}catch(e){
        if(!failures.has(update))console.error('Workspace refresh failed',update.name,e);
        failures.add(update);
      }
    }
  }
  let workspaceTimer,mobileTimer;
  function refreshIntervals(){
    clearInterval(workspaceTimer);clearInterval(mobileTimer);
    const low=document.documentElement.dataset.zxPerformance==='low';
    workspaceTimer=setInterval(refreshWorkspace,low?3500:1000);
    mobileTimer=setInterval(refreshMobileChats,low?9000:3000);
  }
  refreshIntervals();refreshWorkspace();
  window.addEventListener('zodex-performance-mode',refreshIntervals);
  document.addEventListener('visibilitychange',refreshMobileChats);
}
