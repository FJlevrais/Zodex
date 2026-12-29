const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../app/.vite/build/bootstrap.js'),'utf8');
const routing=()=>import('../app/webview/assets/provider-routing.mjs');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a+1);assert.ok(a>=0&&b>a);return source.slice(a,b)}
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'zodex-provider-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const endpoints=[],io=Object.create(fs);
  const env=vm.createContext({fs:io,path,dir,require,URL,http:require('node:http'),
    cfgPath:path.join(dir,'config.toml'),profPath:path.join(dir,'settings.json'),discord:{apply(){}},
    zyloRelay:{busy:()=>false,setEndpoint:value=>endpoints.push(value),set(){},runtimeUrl:()=> 'http://127.0.0.1:49000/private-relay'}});
  vm.runInContext(section('var DEFAULT_PROVIDER =','var discord = (function')+
    'function post(u,req,res,body){'+section("if ((u.pathname === '/connect'", "if (u.pathname === '/restart'")+'}'+
    'function runtime(u,req,res){'+section("if (u.pathname === '/provider-runtime'", "if (u.pathname === '/discord'")+'}',env);
  const post=(body,url='/connect')=>new Promise((resolve,reject)=>{
    let status;try{env.post(new URL('http://local'+url),{method:'POST'},{writeHead:code=>status=code,end:text=>resolve({status,data:JSON.parse(text)})},JSON.stringify(body))}catch(error){reject(error)}
  });
  return {env,post,endpoints,io,dir,files:()=>Object.fromEntries(fs.readdirSync(dir).map(file=>[file,fs.readFileSync(path.join(dir,file),'utf8')]))};
}
test('custom providers save exact endpoint, key and model without discovery or Xingchi aliases',async t=>{
  const {env,post,endpoints}=fixture(t);env.discover=()=>{throw Error('Must not probe when a model ID was provided')};
  const result=await post({name:'Custom',baseUrl:'https://example.test/team/v1/',apiKey:'custom-secret',models:['custom-model'],model:'custom-model',wireApi:'responses'});
  assert.equal(result.status,200);assert.match(result.data.provider.id,/^zylo_/);
  assert.equal(env.readProvider().baseUrl,'https://example.test/team/v1');assert.equal(env.readProvider().apiKey,'custom-secret');
  assert.equal(env.readSettings().model,'custom-model');assert.deepEqual([...env.allModelIds()],['custom-model']);
  assert.deepEqual(endpoints,['https://example.test/team/v1']);
  const config=fs.readFileSync(env.cfgPath,'utf8');assert.match(config,/model_provider = "zylo_/);assert.ok(config.includes('base_url = "https://example.test/team/v1"'));
});
test('switching providers with an identical model ID preserves separate endpoints and credentials',async t=>{
  const {env,post}=fixture(t);
  const a=await post({name:'One',baseUrl:'https://one.test/v1',apiKey:'secret-one',models:['same-model'],model:'same-model'});
  const b=await post({name:'Two',baseUrl:'https://two.test/v1',apiKey:'secret-two',models:['same-model'],model:'same-model'});
  await post({...a.data.provider});assert.equal(env.readProvider().apiKey,'secret-one');assert.equal(env.readProvider().baseUrl,'https://one.test/v1');
  await post({...b.data.provider});assert.equal(env.readProvider().apiKey,'secret-two');assert.equal(env.readProvider().baseUrl,'https://two.test/v1');
  assert.equal(env.readSettings().model,'same-model');
  const returned=JSON.stringify(env.publicProvider(env.readProvider()));assert.ok(!returned.includes('secret-two'));
});
test('editing a provider endpoint never reuses its old key at another endpoint',async t=>{
  const {env,post}=fixture(t),first=await post({baseUrl:'https://one.test/v1',apiKey:'secret-one',models:['model-one']});
  const result=await post({...first.data.provider,baseUrl:'https://two.test/v1',apiKey:''});
  assert.equal(result.status,200);assert.equal(env.readProvider().apiKey,'');assert.equal(env.readProvider().baseUrl,'https://two.test/v1');
});
test('active requests or invalid provider data do not change settings or catalogs',async t=>{
  const {env,post,files}=fixture(t);await post({baseUrl:'https://one.test/v1',models:['model-one']});const before=files();
  env.zyloRelay.busy=()=>true;
  await assert.rejects(post({baseUrl:'https://two.test/v1',models:['model-two']}),/Finish or stop/);assert.deepEqual(files(),before);
  env.zyloRelay.busy=()=>false;
  for(const baseUrl of ['file:///bad','https://key@example.test/v1','https://example.test/v1?key=bad'])await assert.rejects(post({baseUrl,models:['model-two']}),/Invalid base URL/);
  await assert.rejects(post({baseUrl:'https://two.test/v1',models:['model-two'],wireApi:'chat'}),/Chat Completions-only endpoints are not supported/);
  assert.deepEqual(files(),before);
});
test('missing custom catalogs never borrow the Xingchi model list',async t=>{
  const {env}=fixture(t);env.writeProvider({id:'custom',name:'Custom',baseUrl:'https://example.test/v1',wireApi:'responses'});
  assert.deepEqual([...env.allModelIds('custom')],[]);assert.equal(env.readSettings().model,'');assert.equal(env.publicProvider(env.readProvider()).model,'');
  assert.ok(env.allModelIds('xingchiapi').includes('gpt-6.3-astra'));
});
test('runtime provider configuration contains only the selected identity and local relay, never credentials',async t=>{
  const {env,post}=fixture(t);await post({name:'Custom',baseUrl:'https://example.test/private/v1',apiKey:'private-key',models:['exact-model']});
  let status,body;env.runtime(new URL('http://local/provider-runtime'),{method:'GET'},{writeHead:code=>status=code,end:text=>body=text});
  assert.equal(status,200);const runtime=JSON.parse(body);assert.equal(runtime.name,'Custom');assert.equal(runtime.model,'exact-model');
  assert.equal(runtime.runtimeUrl,'http://127.0.0.1:49000/private-relay');assert.ok(!body.includes('private-key'));assert.ok(!body.includes('example.test'));
});
test('failed provider rendering discards staged provider, catalogs, settings, TOML and first backup',async t=>{
  for(const existingBackup of [false,true]) {
    const {env,post,files,endpoints}=fixture(t);
    await post({baseUrl:'https://old.test/v1',apiKey:'synthetic-old',models:['old-model']});
    const original=fs.readFileSync(env.cfgPath,'utf8')+'\n[projects.demo]\nnotes = """\n[not_a_table]\nkeep exactly\n"""\n';
    fs.writeFileSync(env.cfgPath,original);
    if(existingBackup)fs.writeFileSync(env.cfgPath+'.bak-zylo','original backup must not change\r\n');
    const before=files(),originalWrite=env.writeConfig;let sawStagedProvider=false;
    env.writeConfig=settings=>{
      sawStagedProvider=env.readProvider().apiKey==='synthetic-new';
      assert.equal(JSON.parse(fs.readFileSync(env.providerPath,'utf8')).apiKey,'synthetic-old');
      originalWrite(settings);
      throw Error('Injected failure after provider and config rendering');
    };
    const result=await post({baseUrl:'https://new.test/v1',apiKey:'synthetic-new',models:['new-model']});
    assert.equal(result.status,400);assert.match(result.data.error,/Injected failure/);assert.equal(sawStagedProvider,true);
    assert.deepEqual(files(),before);assert.equal(env.readProvider().apiKey,'synthetic-old');
    assert.deepEqual(endpoints,['https://old.test/v1']);
    env.writeConfig=originalWrite;
    assert.equal((await post({baseUrl:'https://new.test/v1',apiKey:'synthetic-new',models:['new-model']})).status,200);
    assert.ok(fs.readFileSync(env.cfgPath,'utf8').includes('[projects.demo]\nnotes = """\n[not_a_table]\nkeep exactly\n"""'));
    assert.equal(fs.readFileSync(env.cfgPath+'.bak-zylo','utf8'),existingBackup?'original backup must not change\r\n':original);
  }
});
test('provider transaction rolls back every publication failure and removes newly created files',async t=>{
  for(const initialized of [false,true]) {
    for(const target of ['zodex-profiles.json','zodex-models.json','zodex-provider.json','settings.json','config.toml.bak-zylo','config.toml']) {
      const {env,post,files,endpoints,io}=fixture(t);
      if(initialized)await post({baseUrl:'https://old.test/v1',apiKey:'synthetic-old',models:['old-model']});
      // A pre-existing user config also exercises removing the first backup
      // after a failure later in the publication sequence.
      fs.appendFileSync(env.cfgPath,'\n[projects.untouched]\ntrust_level = "trusted"\n');
      const before=files(),previousEndpoints=[...endpoints];let failed=false;
      io.renameSync=(from,to)=>{
        if(!failed&&path.basename(to)===target){failed=true;throw Error('Injected publication failure')}
        return fs.renameSync(from,to);
      };
      const result=await post({baseUrl:'https://new.test/v1',apiKey:'synthetic-new',models:['new-model']});
      assert.equal(failed,true,target);assert.equal(result.status,400,target);
      assert.deepEqual(files(),before,target);assert.deepEqual(endpoints,previousEndpoints,target);
    }
  }
});
test('failed staging writes or rollback-copy creation never publish a provider',async t=>{
  for(const operation of ['writeFileSync','copyFileSync']) {
    const {env,post,files,endpoints,io}=fixture(t);
    await post({baseUrl:'https://old.test/v1',apiKey:'synthetic-old',models:['old-model']});
    const before=files();let calls=0;
    io[operation]=(...args)=>{
      if(++calls===3){
        if(operation==='writeFileSync')fs.writeFileSync(args[0],'partial staging write');
        throw Error('Injected staging failure');
      }
      return fs[operation](...args);
    };
    const result=await post({baseUrl:'https://new.test/v1',apiKey:'synthetic-new',models:['new-model']});
    assert.equal(result.status,400);assert.match(result.data.error,/Injected staging failure/);
    assert.deepEqual(files(),before);assert.deepEqual(endpoints,['https://old.test/v1']);
  }
});
test('invalid user TOML aborts a connection without changing files or creating its backup',async t=>{
  const {env,post,files,endpoints}=fixture(t);
  await post({baseUrl:'https://old.test/v1',apiKey:'synthetic-old',models:['old-model']});
  fs.writeFileSync(env.cfgPath,'[projects.untouched]\nnotes = """unclosed\n');const before=files();
  const result=await post({baseUrl:'https://new.test/v1',apiKey:'synthetic-new',models:['new-model']});
  assert.equal(result.status,400);assert.match(result.data.error,/Unclosed string/);
  assert.deepEqual(files(),before);assert.deepEqual(endpoints,['https://old.test/v1']);
});
test('relay snapshots one provider endpoint and key before body reads, including every retry',{timeout:10000},async t=>{
  const http=require('node:http'),{once}=require('node:events');
  const bootstrap=require.resolve('../app/.vite/build/bootstrap.js');
  const factory=Function('require','return '+section('function createZyloRelay(','var zyloRelay = (function'))(require('node:module').createRequire(bootstrap));
  const seen=[[],[]];
  const servers=seen.map((requests,index)=>http.createServer(async(req,res)=>{
    for await(const _chunk of req){}
    requests.push({authorization:req.headers.authorization,url:req.url});
    if(index===0&&requests.length===1){res.writeHead(503);res.end('Synthetic retry');return}
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end('data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n');
  }));
  for(const server of servers){server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();server.closeAllConnections()})}
  const urls=servers.map(server=>'http://127.0.0.1:'+server.address().port);
  const selected={id:'new',baseUrl:urls[0],apiKey:'synthetic-new',userAgent:'Provider test'};
  let captured;const snapshotTaken=new Promise(resolve=>captured=resolve);
  // A newly selected key must not reach the stale old endpoint, even when the
  // provider object is subsequently mutated while the request body is pending.
  const relay=factory(urls[1],true,{provider:()=>{captured();return selected},backoffMs:1,maxBackoffMs:1});
  await once(relay.server,'listening');t.after(()=>{relay.close();relay.server.closeAllConnections()});
  const request=http.request(relay.runtimeUrl()+'/responses',{method:'POST'},res=>{res.resume()});
  const reply=new Promise((resolve,reject)=>{request.on('response',res=>{res.on('end',resolve);res.on('error',reject)});request.on('error',reject)});
  request.flushHeaders();await snapshotTaken;
  Object.assign(selected,{id:'old',baseUrl:urls[1],apiKey:'synthetic-old'});relay.setEndpoint(urls[1]);
  request.end(JSON.stringify({model:'test-model',stream:true,input:[]}));await reply;
  assert.equal(seen[0].length,2);assert.equal(seen[1].length,0);
  assert.ok(seen[0].every(request=>request.authorization==='Bearer synthetic-new'&&request.url==='/responses'));
  const next=await fetch(relay.runtimeUrl()+'/models');await next.text();
  assert.equal(next.status,200);assert.equal(seen[1].length,1);assert.equal(seen[1][0].authorization,'Bearer synthetic-old');
});
test('old-provider resumes preserve their required storage ID but use only the selected transport; forks use the new ID',async()=>{
  const {providerParams}=await routing();
  const runtime={id:'custom',name:'Custom',model:'new-model',runtimeUrl:'http://127.0.0.1:49000/relay',wireApi:'responses'};
  const params={threadId:'existing-chat',model:null,modelProvider:null,config:{'features.demo':true},approvalPolicy:'on-request',cwd:'C:/work'};
  const result=providerParams(params,runtime,'xingchiapi');
  assert.equal(result.modelProvider,'xingchiapi');assert.equal(result.model,'new-model');assert.equal(result.config.model_provider,'xingchiapi');
  assert.equal(result.config['model_providers.xingchiapi'].base_url,runtime.runtimeUrl);assert.equal(result.config['features.demo'],true);
  assert.equal(result.approvalPolicy,'on-request');assert.equal(result.cwd,'C:/work');assert.equal(params.modelProvider,null);
  assert.ok(!JSON.stringify(result).includes('xingchiapi.com'));
  assert.equal(providerParams(params,runtime,'custom').model,null);
  assert.equal(providerParams({...params,model:'chat-specific'},runtime,'custom').model,'chat-specific');
  assert.equal(providerParams(params,runtime,'xingchiapi','thread/resume','custom').model,null);
  assert.equal(providerParams(params,runtime,'xingchiapi','thread/fork').modelProvider,'custom');
});
test('provider preparation does not touch remote hosts or ordinary model/turn/approval requests; lookup errors fail closed',async t=>{
  const {prepareProviderRequest}=await routing(),saved=global.fetch,params={model:'keep-this',threadId:'chat'};let requests=0;
  t.after(()=>global.fetch=saved);global.fetch=async()=>{requests++;throw Error('offline')};
  for(const [host,method] of [['remote','thread/resume'],['remote','turn/start'],['local','thread/settings/update'],['local','item/commandExecution/requestApproval']])
    assert.equal(await prepareProviderRequest(host,method,params),params);
  assert.equal(requests,0);await assert.rejects(prepareProviderRequest('local','thread/resume',params),/No chat request was sent/);assert.equal(requests,1);
});
test('local chat lists include history across providers without changing explicit filters or remote hosts',async()=>{
  const {prepareProviderRequest}=await routing(),params={modelProviders:null,archived:false,limit:20};
  const list=await prepareProviderRequest('local','thread/list',params);assert.deepEqual(list,{...params,modelProviders:[]});assert.equal(params.modelProviders,null);
  const filtered={...params,modelProviders:['specific']};assert.equal(await prepareProviderRequest('local','thread/list',filtered),filtered);
  assert.equal(await prepareProviderRequest('remote','thread/list',params),params);
});
test('provider preparation uses loopback only and protects running tasks, including approval waits',async()=>{
  const {providerParams,assertProviderIdle}=await routing();
  for(const runtimeUrl of ['https://evil.test/relay','http://evil.test/relay','http://token@127.0.0.1:5000/relay'])assert.throws(()=>providerParams({}, {id:'custom',runtimeUrl}),/relay is unavailable/);
  assert.doesNotThrow(()=>assertProviderIdle({getCachedConversations:()=>[]}));
  for(const chat of [{requests:[{}]},{threadRuntimeStatus:{type:'active'}},{turns:[{status:'inProgress'}]}])assert.throws(()=>assertProviderIdle({getCachedConversations:()=>[chat]}),/Nothing was changed/);
});
test('only successful local connections are remembered; later resumes keep chat-specific model settings',async t=>{
  const {prepareProviderRequest,finishProviderRequest}=await routing();
  const saved=Object.fromEntries(['window','fetch','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(global,key)]));
  t.after(()=>{for(const [key,value] of Object.entries(saved)){if(value===undefined)delete global[key];else Object.defineProperty(global,key,value)}});
  const storage=new Map();global.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
  global.window={zyloLocalManager:{getConversation:()=>({modelProvider:'xingchiapi'})}};
  let runtime={id:'custom',name:'Custom',model:'selected-model',runtimeUrl:'http://127.0.0.1:49000/relay',wireApi:'responses'};
  global.fetch=async()=>({ok:true,json:async()=>runtime});
  const params={threadId:'old-chat',model:null};
  const first=await prepareProviderRequest('local','thread/resume',params);
  assert.equal(first.model,'selected-model');assert.equal(storage.size,0);
  const result={thread:{id:'old-chat'}};assert.equal(finishProviderRequest('local','thread/resume',first,result),result);
  const next=await prepareProviderRequest('local','thread/resume',params);assert.equal(next.model,null);assert.equal(next.modelProvider,'xingchiapi');
  runtime={...runtime,id:'another',model:'another-selected'};
  const switched=await prepareProviderRequest('local','thread/resume',params);assert.equal(switched.model,'another-selected');
  global.window={};let readId;
  const uncached=await prepareProviderRequest('local','thread/resume',{threadId:'uncached-chat'},async id=>{readId=id;return {thread:{modelProvider:'original'}}});
  assert.equal(readId,'uncached-chat');assert.equal(uncached.modelProvider,'original');assert.equal(uncached.config['model_providers.original'].base_url,runtime.runtimeUrl);
});
test('loaded chats use the explicitly selected provider model on their next turn, without altering normal turns or Copilot',async t=>{
  const {prepareProviderRequest,finishProviderRequest,beginProviderSwitch}=await import('../app/webview/assets/provider-routing.mjs?loaded-turn');
  const saved=Object.fromEntries(['window','fetch','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(global,key)]));
  t.after(()=>{for(const [key,value] of Object.entries(saved)){if(value===undefined)delete global[key];else Object.defineProperty(global,key,value)}});
  const storage=new Map();global.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
  let provider='xingchiapi',runtime={id:'xingchiapi',connection:'old-endpoint',name:'Original',model:'original-model',wireApi:'responses',runtimeUrl:'http://127.0.0.1:49000/relay'};
  const manager={getConversation:()=>({modelProvider:provider}),getCachedConversations:()=>[],getHasInProgressLocalConversation:()=>false};
  global.window={zyloLocalManager:manager};global.fetch=async()=>({ok:true,json:async()=>runtime});
  const params={threadId:'loaded-chat',model:'chat-specific-model',effort:'high',approvalPolicy:'on-request',collaborationMode:{mode:'default',settings:{model:'chat-specific-model',reasoning_effort:'high'}}};
  const normal=await prepareProviderRequest('local','turn/start',params);assert.deepEqual(normal,params);finishProviderRequest('local','turn/start',normal,{});
  const release=beginProviderSwitch(manager);
  await assert.rejects(prepareProviderRequest('local','turn/start',params),/Provider change in progress/);
  assert.throws(()=>beginProviderSwitch(manager),/Nothing was changed/);
  runtime={...runtime,id:'custom',connection:'new-endpoint',model:'custom-selected'};release();
  const changed=await prepareProviderRequest('local','turn/start',params);
  assert.equal(changed.model,'custom-selected');assert.equal(changed.collaborationMode.settings.model,'custom-selected');
  assert.equal(changed.effort,'high');assert.equal(changed.approvalPolicy,'on-request');assert.equal(changed.collaborationMode.settings.reasoning_effort,'high');
  assert.equal(params.model,'chat-specific-model');assert.ok(!('modelProvider' in changed));assert.ok(!('config' in changed));
  assert.throws(()=>beginProviderSwitch(manager),/chat is connecting/);
  finishProviderRequest('local','turn/start',changed,{});
  const later=await prepareProviderRequest('local','turn/start',params);assert.deepEqual(later,params);finishProviderRequest('local','turn/start',later,{});
  runtime={...runtime,connection:'edited-endpoint',model:'edited-selected'};
  const edited=await prepareProviderRequest('local','turn/start',params);assert.equal(edited.model,'edited-selected');finishProviderRequest('local','turn/start',edited,{});
  const failed=await prepareProviderRequest('local','thread/start',{model:'manual'});finishProviderRequest('local','thread/start',failed);
  beginProviderSwitch(manager)();assert.throws(()=>beginProviderSwitch(null),/not ready/);
  provider='codex_vscode_copilot';global.fetch=()=>{throw Error('Copilot must not consult local provider settings')};
  assert.equal(await prepareProviderRequest('local','turn/start',params),params);
  assert.equal(await prepareProviderRequest('local','thread/start',{modelProvider:provider,model:'copilot-model'}).then(value=>value.model),'copilot-model');
});
