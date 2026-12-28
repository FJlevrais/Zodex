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
  let running;
  const options = {dir,hosts:()=>[host],listenPort,
    settings:()=>({model:'one',enabledModels:'one,two',apiKey:'secret-key'}),
    task:({folder,messages,signal,review})=>new Promise((resolve,reject)=>{
      running={folder,messages,signal,resolve,review};signal.addEventListener('abort',()=>reject(Error('Stopped')));
    }),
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
  const chat=await post('send',{text:'Hello',revision:0},first.token);
  const theme={base:'#102030',pane:'#112233',ink:'#ffffff',accent:'#88ccff',glow:'#0000ff',mode:'glass'};
  await sync.local('theme',{...theme,extra:'ignored'});
  await assert.rejects(sync.local('theme',{...theme,base:'url(external)'}));
  assert.equal((await post('theme',theme,first.token)).status,404);
  const catalog=await post('list',{},first.token);
  assert.deepEqual(catalog.theme,theme);
  assert.deepEqual(catalog.models,['one','two']);
  assert.ok(!JSON.stringify(catalog).includes('secret-key'));
  assert.equal((await post('send',{text:'Hello',revision:0,model:'disabled'},first.token)).status,400);
  assert.equal(chat.messages[1].content,'Reply to Hello');
  assert.equal((await post('list',{},second.token)).chats[0].id,chat.id);
  await sync.local('send',{id:chat.id,text:'Desktop',revision:2});
  assert.equal((await post('send',{id:chat.id,text:'Conflict',revision:2},second.token)).status,409);
  const phone=(await sync.local('status')).devices[0];
  assert.equal((await post('live',{type:'layout'},first.token)).status,410);
  assert.equal((await post('task',{text:'Work',revision:0},first.token)).status,403);
  await sync.local('project',{id:phone.id,folder:dir});
  const {grant}=await post('list',{},first.token);
  assert.ok(grant);
  const request={text:'Work',revision:0,grant,folder:'C:\\'};
  assert.equal((await post('task',request,second.token)).status,403);
  const turn=await post('task',request,first.token);
  assert.equal(turn.working,true);
  assert.equal(running.folder,fs.realpathSync(dir));
  assert.equal((await post('chat',{id:turn.id},second.token)).status,404);
  assert.equal((await post('list',{},second.token)).chats.length,1);
  assert.equal((await post('stop',{id:turn.id},second.token)).status,409);
  const decision=running.review({kind:'Run command',command:'pwd'},42);
  const {review}=await post('chat',{id:turn.id},first.token);
  assert.equal(review.command,'pwd');
  const response={id:turn.id,key:review.key,allow:true};
  assert.equal((await post('review',response,second.token)).status,409);
  assert.equal((await post('review',{...response,allow:'yes'},first.token)).status,400);
  assert.equal((await post('review',response,first.token)).status,200);
  assert.equal((await decision).allow,true);
  const deny=running.review({kind:'Change files'},43);
  assert.equal((await post('review',response,first.token)).status,409);
  const pending=await post('chat',{id:turn.id},first.token);
  await post('review',{id:turn.id,key:pending.review.key,allow:false},first.token);
  assert.equal((await deny).allow,false);
  running.resolve('Completed');
  const done=await post('chat',{id:turn.id},first.token);
  assert.equal(done.messages[1].content,'Completed');
  assert.equal(done.working,false);
  assert.equal((await post('task',{...request,id:turn.id},first.token)).status,409);
  await post('task',{...request,id:turn.id,revision:2},first.token);
  assert.equal(running.messages.length,3);
  const revoked=running.review({kind:'Run command'},44);
  await sync.local('project',{id:phone.id});
  assert.equal((await revoked).allow,false);
  assert.ok(running.signal.aborted);
  assert.equal((await post('task',request,first.token)).status,403);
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
      assert.equal(data.model,'second');
      assert.equal(chat?data.reasoning_effort:data.reasoning.effort,'high');
      assert.equal(data.stream,!chat);
      if(chat)assert.deepEqual(data.messages,messages);
      else assert.deepEqual(data.input[0].content,[{type:'input_text',text:'Test'}]);
      assert.equal(data.tools,undefined);
      return Response.json(chat?{choices:[{message:{content:'OK'}}]}:{output:[{type:'message',content:[{text:'OK'}]}]});
    });
    assert.equal(await reply(()=>({baseUrl:'https://test/v1',apiKey:'private',model:'test',enabledModels:'second',wireApi}),messages,{model:'second',effort:'high'}),'OK');
    t.mock.restoreAll();
  }
});

test('Responses streaming collects text once and rejects incomplete replies',async t=>{
  const options=()=>({baseUrl:'https://test/v1',model:'demo',wireApi:'responses'});
  const messages=[{role:'user',content:'Hi'}];
  const delta='data: {"type":"response.output_text.delta","delta":"Hello"}\n\n';
  let body=delta+'data: {"type":"response.completed","response":{}}\n\n';
  t.mock.method(global,'fetch',async()=>new Response(body,{headers:{'Content-Type':'text/event-stream'}}));
  assert.equal(await reply(options,messages),'Hello');
  body=delta;
  await assert.rejects(reply(options,messages),/interrupted/);
});
