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
    browser:async tab=>tab?{data:'snapshot'}:{tabs:[{id:7,title:'Preview'}]},
    task:({folder,messages,signal,review,activity,progress})=>new Promise((resolve,reject)=>{
      running={folder,messages,signal,resolve,review,activity,progress};signal.addEventListener('abort',()=>reject(Error('Stopped')));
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
  const open=await post('send',{text:'Open site\nZODEX_OPEN https://example.org/docs?x=1#intro',revision:0,browse:true},first.token);
  assert.equal(open.messages.at(-1).openPage,'https://example.org/docs?x=1#intro');
  assert.equal(open.messages.at(-1).content,'Reply to Open site');
  await sync.local('delete',{id:open.id});
  const invalid=await post('send',{text:'Open site\nZODEX_OPEN file:///example',revision:0,browse:true},first.token);
  assert.equal(invalid.messages.at(-1).openPage,undefined);
  await sync.local('delete',{id:invalid.id});
  const second=await post('pair',{code:(await sync.local('invite')).split('/').pop(),name:'B'});
  const firstSend={text:'Hello',revision:0,requestId:'a'.repeat(32)};
  const [chat,retry]=await Promise.all([post('send',firstSend,first.token),post('send',firstSend,first.token)]);
  assert.equal(chat.id,retry.id);
  assert.equal(chat.receipts,undefined);
  assert.equal((await post('send',{...firstSend,text:'Changed'},first.token)).status,409);
  const theme={base:'#102030',pane:'#112233',ink:'#ffffff',accent:'#88ccff',glow:'#0000ff',mode:'glass'};
  await sync.local('theme',{...theme,extra:'ignored'});
  await assert.rejects(sync.local('theme',{...theme,base:'url(external)'}));
  assert.equal((await post('theme',theme,first.token)).status,404);
  const catalog=await post('list',{},first.token);
  const {version}=await post('list',{version:''},first.token);
  assert.ok(version);
  assert.deepEqual(await post('list',{version},first.token),{status:200,unchanged:true});
  assert.deepEqual(catalog.theme,theme);
  assert.deepEqual(catalog.models,['one','two']);
  assert.ok(!JSON.stringify(catalog).includes('secret-key'));
  assert.equal((await post('send',{text:'Hello',revision:0,model:'disabled'},first.token)).status,400);
  assert.equal(chat.messages[1].content,'Reply to Hello');
  assert.equal((await post('list',{},second.token)).chats[0].id,chat.id);
  await sync.local('send',{id:chat.id,text:'Desktop',revision:2});
  const refreshed=await post('list',{version},first.token);
  assert.notEqual(refreshed.version,version);
  assert.equal(refreshed.chats[0].revision,4);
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
  running.progress('cmd',{type:'commandExecution',input:'pwd',status:'running'});
  const live=await post('chat',{id:turn.id,details:true},first.token);
  assert.equal(live.messages[0].tools[0].status,'running');
  running.progress('cmd',{type:'commandExecution',input:'pwd',status:'completed',output:'Project',exit:0,ms:28});
  assert.equal(running.folder,fs.realpathSync(dir));
  assert.equal((await post('chat',{id:turn.id},second.token)).status,404);
  assert.equal((await post('list',{},second.token)).chats.length,1);
  assert.equal((await post('stop',{id:turn.id},second.token)).status,409);
  const decision=running.review({kind:'Run command',command:'pwd'},42);
  const {review}=await post('chat',{id:turn.id},first.token);
  assert.deepEqual((await post('list',{tasksOnly:true},first.token)).chats,[{id:turn.id,project:turn.project,working:true,review:review.key}]);
  assert.deepEqual((await post('list',{tasksOnly:true},second.token)).chats,[]);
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
  running.activity({last:{totalTokens:321},modelContextWindow:1000},{worker:{status:'completed',message:'Done'}},'iVBORw0KGgo=');
  running.resolve('Completed');
  const done=await post('chat',{id:turn.id},first.token);
  assert.equal(done.messages[1].content,'Completed');
  assert.equal(done.working,false);
  const detailed=await post('chat',{id:turn.id,details:true},first.token);
  assert.equal(detailed.messages[0].tools.length,1);
  assert.equal(detailed.messages[0].tools[0].output,'Project');
  assert.equal(detailed.messages[0].tools[0].exit,0);
  assert.equal((await post('chat',{id:turn.id,details:true},second.token)).status,404);
  assert.equal(done.context.used,321);
  assert.equal(done.agents[0].result,'Done');
  assert.equal(done.files[0].mime,'image/png');
  assert.equal((await post('file',{id:turn.id,key:done.files[0].key},second.token)).status,404);
  assert.equal((await post('task',{...request,id:turn.id},first.token)).status,409);
  await post('task',{...request,id:turn.id,revision:2},first.token);
  assert.equal(running.messages.length,3);
  const revoked=running.review({kind:'Run command'},44);
  await sync.local('project',{id:phone.id});
  assert.equal((await revoked).allow,false);
  assert.ok(running.signal.aborted);
  assert.equal((await post('task',request,first.token)).status,403);
  const data=Buffer.from([0,1,2,255]).toString('base64');
  const uploaded=await post('attach',{id:chat.id,data,name:'../example.bin'},first.token);
  assert.equal(uploaded.status,200);
  assert.ok(!uploaded.file.name.includes('/'));
  const file={id:chat.id,key:uploaded.file.key};
  assert.equal((await sync.local('file',file)).data,data);
  assert.equal((await post('file',file,second.token)).data,data);
  assert.equal((await post('file',{...file,key:'../account.json'},second.token)).status,404);
  assert.equal((await post('attach',{id:turn.id,data,name:'other.bin'},second.token)).status,404);
  const privateFile=await sync.local('attach',{id:turn.id,data,name:'task.bin'});
  assert.equal((await post('file',{id:turn.id,key:privateFile.file.key},second.token)).status,404);
  const session=path.join(dir,'sessions','2026','12','28');fs.mkdirSync(session,{recursive:true});
  const original='12345678-1234-1234-1234-123456789abc';
  assert.equal((await post('archive',{id:turn.id,archived:true},second.token)).status,404);
  assert.equal((await post('archive',{id:chat.id,archived:true},first.token)).status,200);
  assert.equal((await post('browser',{},first.token)).status,403);
  await sync.local('browser',{id:phone.id,enabled:true});
  assert.equal((await post('browser',{},first.token)).tabs[0].id,7);
  assert.equal((await post('browser',{tab:7},first.token)).data,'snapshot');
  assert.equal((await post('browser',{tab:7},second.token)).status,403);
  await sync.local('browser',{id:phone.id,enabled:false});
  assert.equal((await post('browser',{tab:7},first.token)).status,403);
  const child='12345678-1234-1234-1234-123456789abd';
  fs.writeFileSync(path.join(session,'rollout-child.jsonl'),[
    {type:'session_meta',payload:{id:child,source:{subagent:{thread_spawn:{parent_thread_id:original,agent_nickname:'Ada'}}}}},
    {type:'event_msg',payload:{type:'agent_message',message:'Reviewed'}},
    {type:'event_msg',payload:{type:'task_complete'}}
  ].map(r=>JSON.stringify(r)).join('\n')+'\n');
  const rows=[{type:'session_meta',payload:{id:original,source:'vscode',thread_source:'user'}},
    {type:'event_msg',payload:{type:'user_message',message:'Desktop prompt'}},
    {type:'response_item',payload:{role:'user',content:[{type:'input_image',image_url:'data:image/png;base64,'+data}]}},
    {type:'event_msg',payload:{type:'agent_reasoning',message:'hidden'}},
    {type:'response_item',payload:{type:'function_call',call_id:'shell1',name:'shell_command',arguments:JSON.stringify({command:'npm test'})}},
    {type:'response_item',payload:{type:'function_call_output',call_id:'shell1',output:'Exit code: 1\nWall time: 0.25 seconds\nOutput:\nError\nAPI_KEY=example-value\nsecret-key'}},
    {type:'event_msg',payload:{type:'token_count',info:{last_token_usage:{total_tokens:50},model_context_window:500}}},
    {type:'response_item',payload:{type:'function_call_output',output:[{type:'input_image',image_url:'data:image/png;base64,iVBORw0KGgo='}]}},
    {type:'event_msg',payload:{type:'agent_message',message:'Desktop answer'}}];
  const rollout=path.join(session,'rollout-test.jsonl');
  fs.writeFileSync(rollout,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  sync.stop(); sync=createSync(options); await sync.ready;
  assert.equal((await post('send',firstSend,first.token)).id,chat.id);
  assert.equal((await post('file',file,second.token)).data,data);
  await sync.local('removeFile',file);
  assert.equal((await post('file',file,first.token)).status,404);
  const desktop=await post('chat',{id:original},first.token);
  const withTools=await post('chat',{id:original,details:true},first.token);
  const shell=withTools.messages[0].tools[0];
  assert.equal(shell.input,'npm test');assert.equal(shell.exit,1);assert.equal(shell.ms,250);
  assert.match(shell.output,/Error/);assert.doesNotMatch(shell.output,/example-value|secret-key/);
  assert.equal(desktop.messages[0].tools,undefined);
  assert.equal((await post('chat',{id:turn.id,details:true},first.token)).messages[0].tools[0].output,'Project');
  const sidebar=await sync.local('mobileChats');
  assert.ok(sidebar.some(c=>c.id===turn.id&&c.project));
  assert.ok(sidebar.some(c=>c.id===chat.id));
  assert.ok(!sidebar.some(c=>c.id===original||c.messages||c.owner||c.grant));
  const archived=async token=>(await post('list',{},token)).chats.find(c=>c.id===chat.id).archived;
  assert.equal(await archived(first.token),true);
  assert.ok(!await archived(second.token));
  await post('archive',{id:chat.id,archived:false},first.token);
  assert.equal(await archived(first.token),false);
  assert.equal((await post('chat',{id:child},first.token)).status,404);
  assert.equal(desktop.agents[0].result,'Reviewed');
  assert.deepEqual(desktop.context,{used:50,capacity:500});
  assert.equal(desktop.files[1].ai,true);
  assert.equal((await post('file',{id:original,key:desktop.files[1].key},first.token)).data,'iVBORw0KGgo=');
  assert.deepEqual(desktop.messages.map(m=>m.content),['Desktop prompt','Desktop answer']);
  assert.equal((await post('file',{id:original,key:desktop.files[0].key},first.token)).data,data);
  const sent=await post('send',{id:original,revision:2,text:'Phone follow-up'},first.token);
  assert.equal(sent.messages.length,4);
  assert.equal((await sync.local('chat',{id:original})).messages[3].content,'Reply to Phone follow-up');
  assert.ok(!fs.readFileSync(rollout,'utf8').includes('Phone follow-up'));
  fs.appendFileSync(rollout,JSON.stringify({type:'event_msg',payload:{type:'user_message',message:'Next prompt'}})+'\n');
  assert.equal((await post('send',{id:original,revision:4,text:'Conflict'},first.token)).status,409);
  assert.equal((await post('chat',{id:original},second.token)).messages.length,5);
  assert.equal((await post('chat',{id:chat.id},second.token)).messages[2].content,'Desktop');
  const state=await sync.local('status');
  assert.ok(!JSON.stringify(state).includes(first.token));
  await sync.local('project',{id:phone.id,managed:true});
  const build={grant:(await post('list',{},first.token)).grant,text:'Hey, please make a good portfolio website',revision:0,folder:'C:\\'};
  const siteRequest={...build,from:chat.id,requestId:'b'.repeat(32)};
  const site=await post('task',siteRequest,first.token);
  assert.equal((await post('task',siteRequest,first.token)).id,site.id);
  assert.equal((await post('task',siteRequest,second.token)).status,403);
  assert.equal(site.status,200);
  assert.equal((await sync.local('mobileChats')).find(c=>c.id===site.id).working,true);
  assert.equal(path.dirname(running.folder),fs.realpathSync(path.join(dir,'builds')));
  assert.equal(site.location,running.folder);
  assert.equal(running.messages.at(-2).content,'Reply to Desktop');
  fs.writeFileSync(path.join(running.folder,'index.html'),'portfolio');
  const preview=(asset,token=first.token)=>post('preview',{id:site.id,path:asset},token);
  fs.writeFileSync(path.join(running.folder,'site.css'),'body{color:red}');
  assert.equal((await preview('/')).mime,'text/html');
  assert.equal(Buffer.from((await preview('/site.css')).data,'base64').toString(),'body{color:red}');
  assert.equal((await preview('/',second.token)).status,403);
  assert.equal((await preview('/.env')).status,404);
  assert.equal((await preview('/../index.html')).status,404);
  assert.equal((await preview('/missing.png')).status,404);
  fs.writeFileSync(path.join(running.folder,'about.html'),'About');
  const navigate=path=>post('preview',{id:site.id,path,navigation:true},first.token);
  assert.equal(Buffer.from((await navigate('/about')).data,'base64').toString(),'About');
  assert.equal(Buffer.from((await navigate('/team/42')).data,'base64').toString(),'portfolio');
  assert.equal((await navigate('/.env')).status,404);
  assert.equal((await preview('/team/42')).status,404);
  running.resolve('Created index.html');
  assert.equal((await post('task',siteRequest,first.token)).messages.at(-1).content,'Created index.html');
  const follow=await post('task',{...build,id:site.id,text:'Make it blue and preview it',browse:true,revision:site.messages.length+1},first.token);
  assert.equal(follow.location,site.location);
  assert.equal((await sync.local('chat',{id:site.id})).messages.at(-2).content,'Created index.html');
  assert.equal(fs.readFileSync(path.join(running.folder,'index.html'),'utf8'),'portfolio');
  running.resolve('Changed color\nZODEX_OPEN preview');
  const shown=await post('chat',{id:site.id},first.token);
  assert.equal(shown.messages.at(-1).openPage,'preview');
  assert.equal(shown.messages.at(-1).content,'Changed color');
  const other=await post('task',build,first.token);
  assert.notEqual(other.location,site.location);
  assert.deepEqual(fs.readdirSync(running.folder),[]);
  running.resolve('Done');
  await sync.local('project',{id:phone.id});
  assert.equal((await preview('/')).status,403);
  assert.equal((await post('task',siteRequest,first.token)).status,403);
  assert.equal((await post('task',build,first.token)).status,403);
  await sync.local('remove',{id:state.devices[0].id});
  assert.equal((await post('list',{},first.token)).status,401);
  assert.equal((await post('logout',{},second.token)).status,200);
  assert.equal((await post('list',{},second.token)).status,401);
  await sync.local('disable');
  assert.equal((await sync.local('status')).online,false);
  assert.ok((await sync.local('mobileChats')).some(c=>c.id===site.id));
  await sync.local('delete',{id:site.id});
  assert.ok(!(await sync.local('mobileChats')).some(c=>c.id===site.id));
});

test('damaged sync files do not prevent startup or overwrite pairing data',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zodex-recovery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'mobile');fs.mkdirSync(root);
  const id='12345678-1234-1234-1234-123456789abc';
  fs.writeFileSync(path.join(root,id+'.json'),JSON.stringify({id,title:'Saved',messages:[],updated:10}));
  fs.writeFileSync(path.join(root,'a'.repeat(36)+'.json'),'{');
  const account=path.join(root,'account.json');
  fs.writeFileSync(account,JSON.stringify({devices:[],cert:'test',key:'test'}));
  const sync=createSync({dir});
  assert.match((await sync.local('status')).error,/chats/);
  assert.equal((await sync.local('chat',{id})).title,'Saved');
  sync.stop();fs.writeFileSync(account,'{');
  const damaged=createSync({dir});
  await assert.rejects(damaged.local('enable',{name:'New'}),/account.json/);
  assert.equal(fs.readFileSync(account,'utf8'),'{');
  damaged.stop();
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
