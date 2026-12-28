// One account per desktop profile. Only explicitly shared text is served.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const crypto = require('node:crypto');
const gzip = require('node:util').promisify(require('node:zlib').gzip);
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

async function reply(settings, messages) {
  const { baseUrl, apiKey, model, userAgent, wireApi } = settings();
  const chat = wireApi === 'chat';
  const response = await fetch(baseUrl + (chat ? '/chat/completions' : '/responses'), {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(120000),
    headers:{ 'Content-Type':'application/json', ...(apiKey && {Authorization:'Bearer ' + apiKey}), ...(userAgent && {'User-Agent':userAgent}) },
    body:JSON.stringify({ model, stream:false, ...(chat ? { messages } : { input:messages, store:false }) })
  });
  if (!response.ok) fail('Provider returned HTTP ' + response.status + '. Check desktop provider settings.', 502);
  const data = await response.json();
  const text = chat ? data.choices?.[0]?.message?.content : data.output_text || data.output?.flatMap(i => i.type === 'message' ? i.content : []).map(c => c.text).join('\n');
  if (typeof text !== 'string' || !text.trim()) fail('The provider returned no text.', 502);
  return text;
}

// One explicitly approved Zodex window, never a Windows screen or global input.
function liveWindow(win) {
  const wc=win.webContents;
  const valid=()=>!win.isDestroyed() && !wc.isDestroyed() && wc.getURL().startsWith('app://-/');
  let capturing=false, last=0;
  const fonts=new Map();
  return async (body, authorized)=>{
    if (!valid() || !win.isVisible() || win.isMinimized()) fail('Open the approved Zodex window on your PC.',409);
    const [width,height]=win.getContentSize();
    if(body.type==='layout') {
      if (capturing) fail('Layout busy.',429);
      capturing=true; last=Date.now();
      try {
        const view=await wc.executeJavaScript('window.zodexPhoneLayout()');
        if(!valid() || !view?.body)fail('Open the main Zodex window.',409);
        const css=hash(view.css);
        if(css===body.css)delete view.css;
        else view.css=view.css.replace(/url\(["']?(?:[^)"']*\/)?(KaTeX_[\w-]+\.woff2)["']?\)/g,(url,file)=>{
          if(!fonts.has(file)){
            const asset=path.join(__dirname,'../../webview/assets',file);
            fonts.set(file,fs.existsSync(asset)?`url(data:font/woff2;base64,${fs.readFileSync(asset).toString('base64')})`:url);
          }
          return fonts.get(file);
        });
        const data=JSON.stringify(view), digest=hash(data);
        if(data.length>8000000)fail('This view is too large. Use window view.',413);
        if(digest===body.digest)return {css,digest};
        const packed=await gzip(data,{level:3});
        if(packed.length>2800000)fail('This view is too large. Use window view.',413);
        return {css,digest,layout:packed.toString('base64')};
      } finally {capturing=false;}
    }
    if(['activate','edit','context','wheel','choose'].includes(body.type)) {
      const editing=body.type==='edit';
      if(!Number.isSafeInteger(body.target) || body.target<1)fail('Invalid control.');
      if(editing && (typeof body.text!=='string' || body.text.length>16000))fail('Invalid text.');
      if(!win.isFocused())win.focus();
      if(!win.isFocused())fail('Finish the PC dialog first.',409);
      const option=body.type==='choose'?body.option:null;
      if(option!==null && (!Number.isSafeInteger(option) || option<0))fail('Invalid selection.');
      const point=await wc.executeJavaScript(`window.zodexPhoneLayout(${body.target},${editing},${option})`);
      if(!authorized() || !valid() || !win.isFocused() || !point)fail('Control changed. Refresh and try again.',409);
      if(option!==null)return {};
      if(editing){
        if(body.text)await wc.insertText(body.text);else wc.delete();
        return {};
      }
      const ratio=width/point.viewport;
      body={type:body.type==='context'?'right':body.type==='wheel'?'scroll':'tap',delta:body.delta,
        width,height,x:Math.floor(point.x*ratio),y:Math.floor(point.y*ratio)};
    }
    if (body.type==='frame') {
      if (capturing || Date.now()-last<100) fail('Frame busy.',429);
      capturing=true; last=Date.now();
      try {
        let image=await wc.capturePage();
        if (!valid() || image.isEmpty()) fail('Zodex window unavailable.',409);
        const size=image.getSize();
        if (Math.max(size.width,size.height)>1920) image=image.resize(size.width>size.height?{width:1920}:{height:1920});
        const bytes=image.toJPEG(82), digest=hash(bytes);
        if (bytes.length>2800000) fail('Reduce the Zodex window size.',413);
        return {width,height,digest,...(digest!==body.digest && {image:bytes.toString('base64')})};
      } finally { capturing=false; }
    }
    if (width!==body.width || height!==body.height) fail('Window resized. Try again.',409);
    if (!win.isFocused()) win.focus();
    if (!valid() || !win.isFocused()) fail('Focus Zodex or finish the PC dialog first.',409);
    const emit=event=>wc.sendInputEvent(event);
    if (body.type==='text') {
      if (typeof body.text!=='string' || !body.text.length || body.text.length>16000) fail('Invalid text.');
      await wc.insertText(body.text);
    } else if (body.type==='key') {
      if (!['Return','Escape','Backspace','Tab','Up','Down','Left','Right','Delete','Home','End'].includes(body.key)) fail('Unsupported key.');
      emit({type:'keyDown',keyCode:body.key});
      if (body.key==='Return') emit({type:'char',keyCode:'\r'});
      emit({type:'keyUp',keyCode:body.key});
    } else {
      const {x,y}=body;
      if (![x,y].every(Number.isInteger) || x<0 || y<0 || x>=width || y>=height) fail('Outside window.');
      if (body.type==='scroll' && Number.isInteger(body.delta) && Math.abs(body.delta)<=2000) {
        emit({type:'mouseWheel',x,y,deltaX:0,deltaY:body.delta,canScroll:true});
      } else if (['tap','right','double'].includes(body.type)) {
        const button=body.type==='right'?'right':'left';
        emit({type:'mouseMove',x,y});
        for(let clickCount=1;clickCount<=(body.type==='double'?2:1);clickCount++) {
          emit({type:'mouseDown',x,y,button,clickCount});
          emit({type:'mouseUp',x,y,button,clickCount});
        }
      } else fail('Unsupported gesture.');
    }
    return {};
  };
}

function createSync({ dir, answer, hosts = addresses, listenPort = port, funnel = openFunnel, approveLive }) {
  const root = path.join(dir, 'mobile');
  const accountFile = path.join(root, 'account.json');
  let account, server, invite, tunnel, startupError = '', starting;
  const pending = new Set();
  const chats = new Map();
  let live, approving=false, epoch=0;
  function endLive() {
    epoch++;
    if (!live) return;
    clearTimeout(live.timeout);
    live.cleanup(); live=null;
  }
  const save = (file, value) => {
    fs.mkdirSync(root, {recursive:true});
    fs.writeFileSync(file + '.next', JSON.stringify(value), {mode:0o600});
    fs.renameSync(file + '.next', file);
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
  function list() {
    return { name:account.name, chats:[...chats.values()].map(({id,title,updated,messages}) =>
      ({id,title,updated,revision:messages.length,working:pending.has(id)})).sort((a,b) => b.updated-a.updated) };
  }
  function get(key) {
    const c = chats.get(key);
    if (!c) fail('Chat not found.', 404);
    return {...c, working:pending.has(key)};
  }
  async function send({id:key, text, revision}) {
    if (typeof text !== 'string' || !text.trim() || text.length > 16000) fail('Enter 1–16,000 characters.');
    const c = key ? chats.get(key) : {id:id(), title:text.trim().slice(0,75), messages:[]};
    if (!c || c.messages.length !== revision || pending.has(c.id)) fail('Chat changed. Refresh before sending.',409);
    if (pending.size >= 3) fail('Wait for another reply to finish.',429);
    pending.add(c.id);
    try {
      const messages = [...c.messages, {role:'user', content:text.trim()}];
      let content;
      try { content = await answer(messages); }
      catch (err) { if (err.status === 502) throw err; fail('Could not reach the desktop AI provider.',502); }
      const next = {...c, messages:[...messages,{role:'assistant',content}], updated:Date.now()};
      put(next);
      return next;
    } finally { pending.delete(c.id); }
  }
  function unpair(key) {
    if (live?.device===key) endLive();
    update({...account, devices:account.devices.filter(d => d.id !== key)});
  }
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
    if (url==='/live') {
      const grant=live;
      if (!grant || grant.device!==device.id || (body.session!==grant.session && !(['frame','layout'].includes(body.type) && !body.session)))
        fail('On your PC, choose Workspace → Sync → Allow live for this phone.',403);
      if (body.type==='end') { endLive(); return {}; }
      const result=await grant.handle(body,()=>live===grant);
      if (grant!==live) fail('Live access ended.',403);
      return {...result,session:grant.session};
    }
    if (url === '/list') return list();
    if (url === '/chat') return get(body.id);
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
      res.end(JSON.stringify({error:err.status ? err.message : 'Desktop storage error.'}));
    }
  }
  function stop() {
    endLive();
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
      live:live?.device, devices:account?.devices.map(({id,name,created}) => ({id,name,created})) || [], ...account && list()};
  }
  async function local(action, input = {}, win) {
    switch (action) {
      case 'status': return status();
      case 'liveStatus': return !!live;
      case 'endLive': endLive(); break;
      case 'allowLive': {
        const device=account?.devices.find(d=>d.id===input.id), current=server, requested=epoch;
        if (!device || !current || !win || !approveLive || live || approving) fail('Choose a paired device while sharing.');
        approving=true;
        try {
          if (!await approveLive(win,device)) break;
          if (requested!==epoch || server!==current || !account.devices.includes(device) || win.isDestroyed()) fail('Sharing changed. Try again.');
          invite=null;
          const wc=win.webContents;
          wc.once('destroyed',endLive); wc.once('will-navigate',endLive);
          live={device:device.id,session:id(),handle:liveWindow(win),timeout:setTimeout(endLive,8*3600000).unref(),
            cleanup:()=>{wc.off('destroyed',endLive);wc.off('will-navigate',endLive);}};
        } finally { approving=false; }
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
        if (live) fail('End live access before pairing another phone.');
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
  return {local, ready, stop, endLive, busy:()=>pending.size > 0};
}

module.exports = {createSync, reply, certificate};
