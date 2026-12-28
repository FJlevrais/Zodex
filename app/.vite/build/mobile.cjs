// One account per desktop profile. Only explicitly shared text is served.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const id = () => crypto.randomUUID();
const secret = () => crypto.randomBytes(32).toString('hex');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const port = 46327;
const funnelExe = path.join(process.env.ProgramFiles || 'C:\\Program Files','Tailscale','tailscale.exe');
// Keep TLS end-to-end: forward raw TCP to this process's ephemeral loopback
// socket. Never change the user's persistent Serve/Funnel configuration.
function openFunnel(localPort, disconnected, signal) {
  return new Promise((resolve,reject) => {
    const child = spawn(funnelExe,['funnel','--tcp=8443',`tcp://127.0.0.1:${localPort}`],{windowsHide:true});
    let output='', active=false, closed=false;
    function close() {
      closed=true; clearTimeout(timer);
      signal.removeEventListener('abort',lost);
      if (child.exitCode===null && !child.killed) child.kill();
    }
    function lost() {
      if (closed) return;
      close();
      const message='Internet sharing stopped. Check Tailscale on the PC, Funnel access and port 8443, then start sharing again.';
      if (active) disconnected(message); else reject(Error(message));
    }
    const timer=setTimeout(lost,15000);
    signal.addEventListener('abort',lost,{once:true});
    child.once('error',lost); child.once('exit',lost);
    for (const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{
      if (active || closed) return;
      output=(output+chunk).slice(-8192);
      const match=output.match(/tcp:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net):8443\b/i);
      if (!match || !output.includes('Available on the internet') || !output.includes(`tcp://127.0.0.1:${localPort}`)) return;
      clearTimeout(timer); active=true;
      resolve({hostname:match[1].toLowerCase(),close});
    });
  });
}
const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
function addresses() {
  return Object.values(os.networkInterfaces()).flat().filter(a => !a.internal && a.family === 'IPv4' &&
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a.address)).map(a => a.address);
}

async function windows(script) {
  const { stdout } = await exec(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.Security\n" + script], { windowsHide:true, timeout:20000 });
  return stdout.trim();
}

// Protect the key with Windows DPAPI. This Electron build lacks safeStorage.
async function certificate() {
  const output = await windows(`
  $rsa=[System.Security.Cryptography.RSACng]::new(2048)
  $req=[System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Zodex Sync',$rsa,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $cert=$req.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1),[DateTimeOffset]::UtcNow.AddYears(10))
  [Convert]::ToBase64String($cert.RawData)
  $key=$rsa.Key.Export([System.Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob)
  [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($key,$null,'CurrentUser'))`);
  const [der, key] = output.split(/\s+/);
  return {cert:`-----BEGIN CERTIFICATE-----\n${der}\n-----END CERTIFICATE-----`,
    key,pin:hash(Buffer.from(der,'base64'))};
}

function preferences(settings, requested={}) {
  const {model,enabledModels=''}=settings();
  const models=[...new Set([model,...enabledModels.split(',')].filter(m=>typeof m==='string' && /^[\w][\w./:-]{0,127}$/.test(m)))];
  if(requested.model!==undefined && !models.includes(requested.model))fail('Model unavailable. Refresh and select another model.');
  const effort=requested.effort;
  if(effort!==undefined && !['low','medium','high','xhigh'].includes(effort))fail('Invalid reasoning level.');
  return {models,model:requested.model??model,effort};
}
async function reply(settings, messages, options={}) {
  const config=settings();
  const { baseUrl, apiKey, userAgent, wireApi } = config;
  const {model,effort}=preferences(()=>config,options);
  const chat = wireApi === 'chat';
  const response = await fetch(baseUrl + (chat ? '/chat/completions' : '/responses'), {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(120000),
    headers:{ 'Content-Type':'application/json', ...(!chat && {Accept:'text/event-stream'}), ...(apiKey && {Authorization:'Bearer ' + apiKey}), ...(userAgent && {'User-Agent':userAgent}) },
    body:JSON.stringify({ model, stream:!chat, ...(chat ? { messages, reasoning_effort:effort } : {
      instructions:'You are Zodex, a helpful assistant. This is a text-only chat without project tools.',
      input:messages.map(({role,content})=>({type:'message',role,content:[{type:role==='assistant'?'output_text':'input_text',text:content}]})),
      store:false, reasoning:effort?{effort}:undefined }) })
  });
  if (!response.ok) fail('Provider returned HTTP ' + response.status + '. Check desktop provider settings.', 502);
  let data;
  if(!chat && response.headers.get('content-type')?.includes('text/event-stream')){
    let output='';
    const lines=require('node:readline').createInterface({input:require('node:stream').Readable.fromWeb(response.body)});
    for await(const line of lines){
      if(!line.startsWith('data:'))continue;
      const raw=line.slice(5).trim();if(!raw||raw==='[DONE]')continue;
      const event=JSON.parse(raw);
      if(event.type==='response.output_text.delta')output+=event.delta;
      if(event.type==='response.completed'){data=event.response||{};break;}
      if(['error','response.failed','response.incomplete'].includes(event.type))break;
    }
    if(!data)fail('The provider interrupted the reply. Please retry.',502);
    if(output)data.output_text=output;
  }else data=await response.json();
  const text = chat ? data.choices?.[0]?.message?.content : data.output_text || data.output?.flatMap(i => i.type === 'message' ? i.content : []).map(c => c.text).join('\n');
  if (typeof text !== 'string' || !text.trim()) fail('The provider returned no text.', 502);
  return text;
}

// Run a separate, ephemeral CLI turn. Never use the visible Electron window.
function runTask({dir, folder, messages, signal, model, effort, review, progress, executable=path.join(process.resourcesPath,'codex.exe')}) {
  const args=['app-server','--stdio','-c','approval_policy=on-request','-c','approvals_reviewer=user'];
  const prompt=['You are handling a phone request in the selected PC project. Use project files and command-line tools only. Do not control desktop windows, keyboard, mouse or UI. If approval is unavailable, explain the blocker.',
    'Previous messages for context (JSON):',JSON.stringify(messages.slice(-17,-1)).slice(-64000),
    'Current request:',messages.at(-1).content].join('\n');
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,args,{cwd:folder,env:{...process.env,CODEX_HOME:dir},windowsHide:true,
      signal,timeout:15*60*1000,stdio:['pipe','pipe','ignore']});
    let reply='', finished=false, threadId;
    const items=new Map();
    function finish(error){
      if(finished)return;
      finished=true;child.stdin.end();child.kill();
      if(error || !reply.trim())reject(error||Error('No response'));else resolve(reply.slice(0,64000));
    }
    const write=data=>{if(!finished && !signal.aborted && child.stdin.writable)child.stdin.write(JSON.stringify(data)+'\n')};
    async function question({id,method,params:p}){
      const item=items.get(p.itemId);
      const command=method==='item/commandExecution/requestApproval';
      const file=method==='item/fileChange/requestApproval';
      const permissions=method==='item/permissions/requestApproval';
      const input=method==='item/tool/requestUserInput';
      if(method==='mcpServer/elicitation/request')return write({id,result:{action:'decline'}});
      if(!command&&!file&&!permissions&&!input)return write({id,error:{code:-32601,message:'Unsupported phone request'}});
      const details=command?{command:p.command||item?.command,cwd:p.cwd||item?.cwd,network:p.networkApprovalContext}:
        file?{changes:item?.changes,grantRoot:p.grantRoot}:permissions?{permissions:p.permissions,cwd:p.cwd}:{questions:p.questions};
      const kind=command?'Run command':file?'Change files':permissions?'Grant permissions for this turn':'Question';
      const request={kind,reason:p.reason,...details};
      let decision={allow:false};
      if(review && !signal.aborted && p.threadId===threadId && JSON.stringify(request).length<=48000 &&
          (!command||details.command||details.network) && (!file||details.changes?.length||details.grantRoot)){
        decision=await review(request,id);
      }
      const result=input?{answers:decision.answers||{}}:permissions?{permissions:decision.allow?p.permissions:{},scope:'turn'}:
        {decision:decision.allow?'accept':'decline'};
      write({id,result});
    }
    const lines=require('node:readline').createInterface({input:child.stdout});
    lines.on('line',line=>{
      let event;try{event=JSON.parse(line);}catch{return;}
      if(finished)return;
      const {id,method,params:p,result,error}=event;
      if(method && id!=null){question(event).catch(finish);return;}
      if(error)return finish(Error(error.message));
      if(id===1){
        write({method:'initialized'});
        write({id:2,method:'thread/start',params:{cwd:folder,model,ephemeral:true,sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user'}});
      }else if(id===2){
        threadId=result?.thread?.id;if(!threadId)return finish(Error('No thread'));
        write({id:3,method:'turn/start',params:{threadId,effort,input:[{type:'text',text:prompt,text_elements:[]}]}});
      }else if(threadId && p?.threadId===threadId){
        if(method==='serverRequest/resolved')review?.(null,p.requestId);
        if(method==='item/started')items.set(p.item.id,p.item);
        if(method==='item/completed'){
          items.delete(p.item.id);
          if(p.item.type==='agentMessage')reply=p.item.text;
          if(['commandExecution','fileChange','mcpToolCall','webSearch'].includes(p.item.type))progress?.(p.item.type);
        }
        if(method==='turn/completed')finish(p.turn.status==='completed'?null:Error(p.turn.status));
      }
    });
    child.stdin.on('error',()=>{});
    child.once('error',finish);
    child.once('close',()=>finish(Error('Task stopped')));
    write({id:1,method:'initialize',params:{clientInfo:{name:'zodex_android',title:'Zodex Android',version:'1.5.0'}}});
  });
}

function createSync({ dir, answer, settings=()=>({}), hosts = addresses, listenPort = port, funnel = openFunnel, task = runTask }) {
  const root = path.join(dir, 'mobile');
  const accountFile = path.join(root, 'account.json');
  let account, server, invite, tunnel, startupError = '', starting, theme;
  const pending = new Set();
  const jobs=new Map();
  const chats = new Map();
  const save = (file, value) => {
    try {
      fs.mkdirSync(root, {recursive:true});
      fs.writeFileSync(file + '.next', JSON.stringify(value), {mode:0o600});
      fs.renameSync(file + '.next', file);
    } catch(e) {
      fail(e.code==='ENOSPC'?'PC disk full. Free space and retry.':'Cannot save on PC. Check write access to the Zodex mobile folder.',500);
    }
  };
  const update = next => { save(accountFile, next); account = next; };
  const put = c => {
    if (JSON.stringify(c).length > 750000) fail('This conversation is full. Start a new chat.');
    save(path.join(root, c.id + '.json'), c);
    chats.set(c.id, c);
  };
  if (fs.existsSync(accountFile)) {
    account = JSON.parse(fs.readFileSync(accountFile, 'utf8'));
    for (const file of fs.readdirSync(root).filter(f => /^[a-f0-9-]{36}\.json$/.test(f))) {
      const c = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
      if (file === c.id + '.json') chats.set(c.id, c);
    }
  }
  function list(device) {
    return { name:account.name, theme, ...(device?preferences(settings):{}), project:device?.folder && path.basename(device.folder), grant:device?.grant,
      chats:[...chats.values()].filter(c=>!device || !c.owner || c.owner===device.id).map(({id,title,updated,messages,project}) =>
      ({id,title,updated,project,revision:messages.length,working:pending.has(id),review:jobs.get(id)?.reviews.values().next().value?.data.key,tools:jobs.get(id)?.tools.length})).sort((a,b) => b.updated-a.updated) };
  }
  function get(key,device) {
    const c = chats.get(key);
    if (!c || (device && c.owner && c.owner!==device.id)) fail('Chat not found.', 404);
    const job=jobs.get(key);
    return {...c,review:device?job?.reviews.values().next().value?.data:undefined,tools:job?.tools||c.tools,working:pending.has(key),interrupted:!!c.owner && !pending.has(key) && c.messages.at(-1)?.role==='user'};
  }
  function cancelJobs(deviceId) {
    for(const job of jobs.values())if(!deviceId || job.device===deviceId)job.controller.abort();
  }
  function startTask(device,{id:key,text,revision,grant,model,effort}) {
    if(!device.folder || !device.grant || grant!==device.grant)fail('Choose a project for this phone in Workspace → Sync, then refresh.',403);
    if(!fs.statSync(device.folder,{throwIfNoEntry:false})?.isDirectory())fail('Project unavailable. Choose a folder again on the PC.',409);
    if(typeof text!=='string' || !text.trim() || text.length>16000)fail('Enter 1–16,000 characters.');
    const c=key?chats.get(key):{id:id(),owner:device.id,grant,project:path.basename(device.folder),title:text.trim().slice(0,75),messages:[]};
    if(!c || c.owner!==device.id || c.grant!==grant)fail('Project changed. Start a new PC task.',409);
    if(c.messages.length!==revision)fail('Chat changed. Refresh before sending.',409);
    if(jobs.size || pending.has(c.id))fail('Wait for the current PC task to finish.',429);
    preferences(settings,{model,effort});
    const turn={...c,tools:[],messages:[...c.messages,{role:'user',content:text.trim()}],updated:Date.now()};
    if(JSON.stringify(turn).length>600000)fail('Start a new PC task. This conversation is full.');
    put(turn);
    const controller=new AbortController();
    const reviews=new Map(),tools=[];
    const clear=()=>{for(const r of reviews.values())r.resolve({allow:false});reviews.clear()};
    controller.signal.addEventListener('abort',clear,{once:true});
    function review(data,rpcId){
      if(!data){reviews.get(rpcId)?.resolve({allow:false});reviews.delete(rpcId);return;}
      if(controller.signal.aborted)return Promise.resolve({allow:false});
      return new Promise(resolve=>reviews.set(rpcId,{data:{...data,key:id()},resolve}));
    }
    jobs.set(c.id,{device:device.id,controller,reviews,tools});pending.add(c.id);
    void (async()=>{
      let content;
      try {
        content=await task({dir,folder:device.folder,model,effort,messages:turn.messages,signal:controller.signal,review,progress:type=>{if(tools.length<500)tools.push(type)}});
      }catch{
        content=controller.signal.aborted?'PC task stopped. Check any changes already made.':'PC task did not finish. Check the project, desktop provider and sandbox settings before retrying.';
      }
      try {put({...turn,tools,messages:[...turn.messages,{role:'assistant',content}],updated:Date.now()});}
      catch(e){startupError=e.message;}
      finally{clear();jobs.delete(c.id);pending.delete(c.id);}
    })();
    return get(c.id,device);
  }
  async function send({id:key, text, revision, model, effort}) {
    if (typeof text !== 'string' || !text.trim() || text.length > 16000) fail('Enter 1–16,000 characters.');
    const c = key ? chats.get(key) : {id:id(), title:text.trim().slice(0,75), messages:[]};
    if (c?.owner) fail('Continue this PC task from its paired phone.',403);
    if (!c || c.messages.length !== revision || pending.has(c.id)) fail('Chat changed. Refresh before sending.',409);
    if (pending.size >= 3) fail('Wait for another reply to finish.',429);
    pending.add(c.id);
    try {
      const messages = [...c.messages, {role:'user', content:text.trim()}];
      let content;
      preferences(settings,{model,effort});
      try { content = await answer(messages,{model,effort}); }
      catch (err) { if (err.status === 502) throw err; fail('Could not reach the desktop AI provider.',502); }
      const next = {...c, messages:[...messages,{role:'assistant',content}], updated:Date.now()};
      put(next);
      return next;
    } finally { pending.delete(c.id); }
  }
  function unpair(key) { cancelJobs(key); update({...account, devices:account.devices.filter(d => d.id !== key)}); }
  async function dispatch(url, body, auth) {
    if (url === '/pair') {
      if (!invite || invite.expires < Date.now() || body.code !== invite.code) fail('Invalid or expired invitation.',403);
      invite = null;
      const token = secret();
      const device = {id:id(), name:String(body.name || 'Android').slice(0,48), hash:hash(token), created:Date.now()};
      update({...account, devices:[...account.devices,device]});
      return {token, name:account.name};
    }
    const device = /^Bearer [a-f0-9]{64}$/.test(auth) && account.devices.find(d => d.hash === hash(auth.slice(7)));
    if (!device) fail('Pair this device again.',401);
    if (url === '/live') fail('Window control was retired. Update Zodex Android to 1.4 or newer.',410);
    if (url === '/list') return list(device);
    if (url === '/chat') return get(body.id,device);
    if (url === '/task') return startTask(device,body);
    if (url === '/review') {
      const job=jobs.get(body.id);
      const entry=job?.reviews.entries().next().value;
      if(job?.device!==device.id || !entry || entry[1].data.key!==body.key)fail('Request expired or already answered.',409);
      const [rpcId,{data,resolve}]=entry;
      if(typeof body.allow!=='boolean')fail('Choose Allow or Deny.');
      const answers=Object.create(null);
      if(data.questions && body.allow)for(const q of data.questions){
        const text=body.answers?.[q.id];
        if(typeof text!=='string'||!text.trim()||text.length>4000)fail('Answer each question.');
        answers[q.id]={answers:[text]};
      }
      job.reviews.delete(rpcId);resolve({allow:body.allow,answers});return {};
    }
    if (url === '/stop') {
      const job=jobs.get(body.id);
      if(job?.device!==device.id)fail('No active PC task.',409);
      job.controller.abort();return {};
    }
    if (url === '/send') return send(body);
    if (url === '/logout') { unpair(device.id); return {}; }
    fail('Unknown operation.',404);
  }
  async function request(req, res) {
    res.setHeader('Content-Type','application/json');
    res.setHeader('Cache-Control','no-store');
    try {
      if (req.method !== 'POST' || req.headers.origin || req.headers['content-type'] !== 'application/json') fail('JSON POST required.',405);
      const chunks = []; let length = 0;
      for await (const chunk of req) {
        if ((length += chunk.length) > 100000) fail('Request too large.',413);
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { fail('Invalid JSON.'); }
      if (!body || typeof body !== 'object') fail('Invalid request.');
      res.end(JSON.stringify(await dispatch(req.url, body, req.headers.authorization || '')));
    } catch (err) {
      res.writeHead(err.status || 500);
      res.end(JSON.stringify({error:err.status ? err.message : 'The PC could not complete this request. Check Zodex Sync.'}));
    }
  }
  function stop() {
    cancelJobs();
    starting?.abort();
    invite = null;
    tunnel?.close(); tunnel=null;
    server?.close(); server?.closeAllConnections(); server = null;
  }
  async function start(host, signal) {
    const internet=host==='internet';
    if (!internet && !hosts().includes(host)) fail('Choose an available network address.');
    if (!/^[A-Za-z0-9+/=]+$/.test(account.key)) fail('Invalid desktop key.');
    const raw = await windows(`[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String('${account.key}'),$null,'CurrentUser'))`);
    const key = `-----BEGIN PRIVATE KEY-----\n${raw}\n-----END PRIVATE KEY-----`;
    signal.throwIfAborted();
    const next = https.createServer({key,cert:account.cert, minVersion:'TLSv1.2',
      ciphers:'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256',
      handshakeTimeout:10000, requestTimeout:15000, headersTimeout:10000}, request);
    next.maxConnections = 24;
    await new Promise((resolve,reject) => { next.once('error',reject); next.listen(internet ? 0 : listenPort, internet ? '127.0.0.1' : host, resolve); });
    try {
      signal.throwIfAborted();
      if (internet) {
        tunnel=await funnel(next.address().port,reason=>{
          if (server===next) {stop(); startupError=reason;}
        },signal);
        signal.throwIfAborted();
      }
    } catch (e) {
      tunnel?.close(); tunnel=null;
      next.close(); next.closeAllConnections(); throw e;
    }
    server = next; startupError = '';
  }
  function status() {
    const labels = {};
    for (const [label,addrs] of Object.entries(os.networkInterfaces())) for (const addr of addrs) labels[addr.address]=label;
    return {name:account?.name, canPublish:fs.existsSync(funnelExe), hosts:hosts().map(ip=>({ip,label:labels[ip] || ip})), host:account?.host, online:!!server?.listening, error:startupError,
      devices:account?.devices.map(({id,name,created,folder}) => ({id,name,created,folder})) || [], ...account && list()};
  }
  async function local(action, input = {}) {
    if(action==='theme'){
      const {base,pane,ink,accent,glow,mode}=input;
      if(![base,pane,ink,accent,glow].every(v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)) ||
         !['flat','glass','mesh','gradient'].includes(mode))fail('Invalid theme.');
      theme={base,pane,ink,accent,glow,mode};return;
    }
    switch (action) {
      case 'status': return status();
      case 'project': {
        const folder=input.folder && fs.realpathSync(input.folder);
        if(folder && (!path.isAbsolute(folder) || !fs.statSync(folder).isDirectory() || folder===path.parse(folder).root))fail('Select a project folder.');
        cancelJobs(input.id);
        update({...account,devices:account.devices.map(d=>d.id===input.id?{...d,folder,grant:folder?id():undefined}:d)});
        break;
      }
      case 'enable': {
        if (starting || server) fail('Stop sharing before changing the address.');
        starting=new AbortController();
        try {
          if (!account) {
            if (!input.name?.trim()) fail('Enter an account name.');
            const {pin,cert,key} = await certificate();
            update({key, pin, cert, name:input.name.trim().slice(0,48), devices:[]});
          }
          await start(input.host,starting.signal);
          try { update({...account,host:input.host,enabled:true}); } catch (e) { stop(); throw e; }
        } finally { starting=null; }
        break;
      }
      case 'disable': stop(); if (account) update({...account,enabled:false}); startupError = ''; break;
      case 'invite': {
        if (!server) fail('Start sharing first.');
        invite = {code:secret(), expires:Date.now()+120000};
        return `zodex://pair/${tunnel?.hostname || account.host}/${account.pin}/${invite.code}`;
      }
      case 'cancel': invite = null; break;
      case 'remove': unpair(input.id); break;
      case 'chat': return get(input.id);
      case 'send': return send(input);
      case 'copy': {
        const messages = input.messages.filter(m => ['user','assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim()).map(({role,content}) => ({role,content}));
        if (!messages.length) fail('No text messages in this chat.');
        put({id:id(),title:String(input.title || 'Desktop chat').slice(0,75),messages,updated:Date.now()});
        break;
      }
      case 'delete':
        if (!chats.has(input.id) || pending.has(input.id)) fail('Chat unavailable or busy.');
        fs.unlinkSync(path.join(root,input.id+'.json')); chats.delete(input.id); break;
      default: fail('Invalid action.');
    }
    return status();
  }
  const ready = (async()=>{
    if (!account?.enabled) return;
    starting=new AbortController();
    try { await start(account.host,starting.signal); }
    catch(e) { if (!starting.signal.aborted) startupError=e.message; }
    finally { starting=null; }
  })();
  return {local, ready, stop, busy:()=>pending.size > 0};
}

module.exports = {createSync, reply, certificate, runTask};
