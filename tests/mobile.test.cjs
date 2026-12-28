const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { createSync, reply } = require('../app/.vite/build/mobile.cjs');

test('pair once, sync across devices, reject stale writes, persist and revoke', {skip:process.platform!=='win32'}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'zodex-sync-'));
  const host = '127.0.0.1', listenPort = 48127;
  const options = {dir,hosts:()=>[host],listenPort,
    approveLive:async()=>false,
    answer:async messages=>'Reply to '+messages.at(-1).content};
  let sync=createSync(options);
  t.after(()=>{sync.stop();fs.rmSync(dir,{recursive:true,force:true});});
  assert.equal((await sync.local('status')).online,false);
  await sync.local('enable',{name:'Alex',host});
  const link=await sync.local('invite');
  const [,pin,code]=new URL(link).pathname.split('/').slice(1);
  function post(action,body={},token='') {
    return new Promise((resolve,reject)=>{
      const req=https.request({host,port:listenPort,path:'/'+action,method:'POST',agent:false,rejectUnauthorized:false,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}},res=>{
        assert.equal(res.socket.getPeerCertificate().fingerprint256.replaceAll(':','').toLowerCase(),pin);
        let raw='';res.on('data',b=>raw+=b); res.on('end',()=>resolve({status:res.statusCode,...JSON.parse(raw)}));
      });req.on('error',reject);req.end(JSON.stringify(body));
    });
  }
  assert.equal((await post('list')).status,401);
  const first=await post('pair',{code,name:'A'});
  assert.equal(first.status,200);
  assert.equal((await post('pair',{code})).status,403);
  const second=await post('pair',{code:(await sync.local('invite')).split('/').pop(),name:'B'});
  const phone=(await sync.local('status')).devices[0];
  const events=[];
  const wc=Object.assign(new (require('node:events').EventEmitter)(),{
    isDestroyed:()=>false,getURL:()=> 'app://-/index.html',sendInputEvent:e=>events.push(e),
    capturePage:async()=>({isEmpty:()=>false,getSize:()=>({width:800,height:600}),toJPEG:()=>Buffer.from('test frame')})
  });
  const win={webContents:wc,isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,isFocused:()=>true,getContentSize:()=>[800,600]};
  const frame={type:'frame'};
  await sync.local('allowLive',phone,win);
  assert.equal((await post('live',frame,first.token)).status,403);
  options.approveLive=async()=>true;
  sync.stop();sync=createSync(options);await sync.ready;
  await sync.local('allowLive',phone,win);
  await assert.rejects(sync.local('invite'),/End live/);
  assert.equal((await post('live',frame,second.token)).status,403);
  const view=await post('live',frame,first.token);
  assert.equal(view.image,Buffer.from('test frame').toString('base64'));
  assert.equal((await post('live',{...frame,digest:view.digest},first.token)).image,undefined);
  const tap={type:'tap',session:view.session,width:800,height:600,x:10,y:11};
  assert.equal((await post('live',{...tap,x:-1},first.token)).status,400);
  assert.equal((await post('live',{...tap,width:799},first.token)).status,409);
  assert.equal((await post('live',{...tap,type:'key',key:'F12'},first.token)).status,400);
  assert.equal(events.length,0);
  assert.equal((await post('live',tap,first.token)).status,200);
  assert.deepEqual(events.map(e=>e.type),['mouseMove','mouseDown','mouseUp']);
  sync.endLive();
  assert.equal((await post('live',tap,first.token)).status,403);
  await sync.local('allowLive',phone,win);
  assert.equal((await post('live',tap,first.token)).status,403);
  wc.emit('destroyed');
  assert.equal((await post('live',frame,first.token)).status,403);
  const chat=await post('send',{text:'Hello',revision:0},first.token);
  assert.equal(chat.messages[1].content,'Reply to Hello');
  assert.equal((await post('list',{},second.token)).chats[0].id,chat.id);
  await sync.local('send',{id:chat.id,text:'Desktop',revision:2});
  assert.equal((await post('send',{id:chat.id,text:'Conflict',revision:2},second.token)).status,409);
  sync.stop(); sync=createSync(options); await sync.ready;
  assert.equal((await post('chat',{id:chat.id},second.token)).messages[2].content,'Desktop');
  const state=await sync.local('status');
  assert.ok(!JSON.stringify(state).includes(first.token));
  await sync.local('remove',{id:state.devices[0].id});
  assert.equal((await post('list',{},first.token)).status,401);
  assert.equal((await post('logout',{},second.token)).status,200);
  assert.equal((await post('list',{},second.token)).status,401);
  await sync.local('disable');
  assert.equal((await sync.local('status')).online,false);
});

test('Internet sharing preserves identity, stops on relay loss and cancels startup', {skip:process.platform!=='win32'}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zodex-internet-'));
  let lost, closed=0;
  const options={dir,hosts:()=>[],funnel:async(port,onLost)=>{
    assert.ok(port>0);
    lost=onLost;
    return {hostname:'pc.example.ts.net',close:()=>closed++};
  }};
  let sync=createSync(options);
  t.after(()=>{sync.stop();fs.rmSync(dir,{recursive:true,force:true});});
  await sync.local('enable',{host:'internet',name:'Test'});
  const link=await sync.local('invite');
  assert.match(link,/^zodex:\/\/pair\/pc\.example\.ts\.net\/[a-f0-9]{64}\/[a-f0-9]{64}$/);
  lost('Relay stopped');
  assert.equal(closed,1);
  assert.equal((await sync.local('status')).error,'Relay stopped');
  await assert.rejects(sync.local('invite'),/Start sharing/);
  sync=createSync(options); await sync.ready;
  const fresh=await sync.local('invite');
  assert.equal(fresh.slice(0,-64),link.slice(0,-64));
  assert.notEqual(fresh,link);
  await sync.local('disable');
  assert.equal(closed,2);
  sync=createSync(options); await sync.ready;
  assert.equal((await sync.local('status')).online,false);
  const pending=sync.local('enable',{host:'internet'});
  await sync.local('disable');
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal((await sync.local('status')).online,false);
});

test('both provider formats return text and expose no tools', async t=>{
  const messages=[{role:'user',content:'Test'}];
  for (const wireApi of ['chat','responses']) {
    const chat=wireApi==='chat';
    t.mock.method(global,'fetch',async(url,opts)=>{
      assert.equal(url,chat?'https://test/v1/chat/completions':'https://test/v1/responses');
      assert.equal(opts.headers.Authorization,'Bearer private');
      const data=JSON.parse(opts.body);
      assert.deepEqual(chat?data.messages:data.input,messages);
      assert.equal(data.tools,undefined);
      return Response.json(chat?{choices:[{message:{content:'OK'}}]}:{output:[{type:'message',content:[{text:'OK'}]}]});
    });
    assert.equal(await reply(()=>({baseUrl:'https://test/v1',apiKey:'private',model:'test',wireApi}),messages),'OK');
    t.mock.restoreAll();
  }
});
