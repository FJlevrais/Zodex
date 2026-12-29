// Actual official-CLI starts, resumes and forks with synthetic providers only.
// No real credentials, chats, paid requests, tools or endpoint changes.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {once,EventEmitter}=require('node:events'),{spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const bootstrap=require.resolve('../app/.vite/build/bootstrap.js'),source=fs.readFileSync(bootstrap,'utf8');
const factory=Function('require','return '+source.slice(source.indexOf('function createZyloRelay('),source.indexOf('var zyloRelay = (function')))(require('node:module').createRequire(bootstrap));
function reply(res,text){
  const message={id:'msg_test',type:'message',role:'assistant',content:[{type:'output_text',text}]};
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const event of [{type:'response.created',response:{id:'r_test'}},{type:'response.output_item.done',item:message},{type:'response.completed',response:{id:'r_test',status:'completed',output:[message],usage:{input_tokens:50,output_tokens:10,total_tokens:60}}}])res.write('data: '+JSON.stringify(event)+'\n\n');
  res.end();
}
async function server(t,handler){const s=http.createServer(handler);s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>{s.close();s.closeAllConnections()});return 'http://127.0.0.1:'+s.address().port}
for(const scenario of ['same model ID','different model ID','fork old chat','new chat','loaded same model ID','loaded different model ID'])test('official CLI custom provider: '+scenario,{skip:!process.env.ZODEX_TEST_CLI,timeout:35000},async t=>{
  const {providerParams,prepareProviderRequest,finishProviderRequest}=await import('../app/webview/assets/provider-routing.mjs?'+encodeURIComponent(scenario));
  const loaded=scenario.startsWith('loaded');
  const globals=Object.fromEntries(['window','fetch','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(global,key)]));
  t.after(()=>{for(const [key,value] of Object.entries(globals)){if(value===undefined)delete global[key];else Object.defineProperty(global,key,value)}});
  const storage=new Map();global.localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
  const home=fs.mkdtempSync(path.join(process.env.USERPROFILE||require('node:os').homedir(),'.zodex-provider-test-'));
  const oldRequests=[],customRequests=[],notifications=[];let child;
  t.after(async()=>{if(child&&child.exitCode===null){const ended=once(child,'exit');child.kill();await ended.catch(()=>{})}try{fs.rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:100})}catch(error){t.diagnostic('Isolated test profile cleanup: '+error.code)}});
  const oldUrl=await server(t,async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;oldRequests.push({url:req.url,body:JSON.parse(text),authorization:req.headers.authorization});reply(res,'Old provider checkpoint.');});
  const customUrl=await server(t,async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;customRequests.push({url:req.url,body:JSON.parse(text),authorization:req.headers.authorization});reply(res,'Custom provider reached.');});
  let selected=loaded?{id:'xingchiapi',name:'Original',baseUrl:oldUrl,apiKey:'old-secret',userAgent:'Zodex test',wireApi:'responses'}:{id:'custom',name:'Custom',baseUrl:customUrl,apiKey:'custom-secret',userAgent:'Zodex test',wireApi:'responses'};
  const relay=factory(selected.baseUrl,true,{provider:()=>selected});await once(relay.server,'listening');t.after(()=>{relay.server.close();relay.server.closeAllConnections()});
  fs.writeFileSync(path.join(home,'config.toml'),`model="shared-model"\nmodel_provider="xingchiapi"\napproval_policy="never"\nsandbox_mode="read-only"\n[model_providers.xingchiapi]\nname="Old"\nbase_url=${JSON.stringify(oldUrl)}\nwire_api="responses"\nrequires_openai_auth=false\nexperimental_bearer_token="old-secret"\n`);
  async function launch(){
    const cli=spawn(process.env.ZODEX_TEST_CLI,['app-server'],{env:{...process.env,CODEX_HOME:home,CODEX_ELECTRON_USER_DATA_PATH:home,CODEX_INTERNAL_ORIGINATOR_OVERRIDE:'codex_desktop'},windowsHide:true});child=cli;
    let seq=0,stderr='';const pending=new Map(),events=new EventEmitter();cli.stderr.on('data',chunk=>stderr+=chunk);events.on('error',()=>{});
    const lines=createInterface({input:cli.stdout});lines.on('line',line=>{let msg;try{msg=JSON.parse(line)}catch{return}if(msg.id!=null&&pending.has(msg.id)){const {resolve,reject}=pending.get(msg.id);pending.delete(msg.id);msg.error?reject(Error(JSON.stringify(msg.error))):resolve(msg.result)}else if(msg.method){notifications.push(msg.method);events.emit(msg.method,msg.params)}});
    cli.on('error',error=>{for(const promise of pending.values())promise.reject(error)});
    cli.on('exit',()=>{const error=Error('Isolated CLI exited. '+stderr.slice(-1500));for(const promise of pending.values())promise.reject(error);events.emit('error',error)});
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});cli.stdin.write(JSON.stringify({id,method,params})+'\n')});
    const completed=()=>once(events,'turn/completed',{signal:AbortSignal.timeout(12000)}).catch(error=>{t.diagnostic(JSON.stringify({oldRequests:oldRequests.map(r=>({url:r.url,model:r.body.model})),customRequests:customRequests.map(r=>({url:r.url,model:r.body.model})),lastEvents:notifications.slice(-15),stderr:stderr.slice(-1500)}));throw error});
    await send('initialize',{clientInfo:{name:'zodex_provider_test',version:'1.0.0'},capabilities:{experimentalApi:true}});cli.stdin.write('{"method":"initialized"}\n');
    return {send,completed,async close(){const exited=once(cli,'exit');cli.kill();await exited;lines.close();cli.stdin.destroy();cli.stdout.destroy();cli.stderr.destroy();if(child===cli)child=null}};
  }
  const first=await launch();let start={cwd:home,model:'shared-model',approvalPolicy:'never',sandbox:'read-only',experimentalRawEvents:false};
  if(loaded)start=providerParams(start,{...selected,model:'shared-model',runtimeUrl:relay.runtimeUrl()},null,'thread/start');
  const started=await first.send('thread/start',start);
  const id=started.thread.id;let completed=first.completed();await first.send('turn/start',{threadId:id,input:[{type:'text',text:'Synthetic provider-routing test only.',text_elements:[]}]});await completed;if(!loaded)await first.close();
  assert.equal(oldRequests.length,1);assert.equal(started.thread.modelProvider,'xingchiapi');
  // Simulate the saved custom connection becoming the global default. Older
  // rollout IDs must remain listed and resumable after that change.
  const configFile=path.join(home,'config.toml');
  const switchedConfig=fs.readFileSync(configFile,'utf8').replace('model_provider="xingchiapi"','model_provider="custom"')+
    `\n[model_providers.custom]\nname="Custom"\nbase_url=${JSON.stringify(customUrl)}\nwire_api="responses"\nrequires_openai_auth=false\nexperimental_bearer_token="custom-secret"\n`;
  fs.writeFileSync(configFile,switchedConfig);
  selected={id:'custom',name:'Custom',baseUrl:customUrl,apiKey:'custom-secret',userAgent:'Zodex test',wireApi:'responses'};relay.setEndpoint(customUrl);
  const cli=loaded?first:await launch(),model=scenario.includes('different')?'custom-only-model':'shared-model';
  const listed=await cli.send('thread/list',await prepareProviderRequest('local','thread/list',{modelProviders:null,archived:false,limit:100}));
  assert.ok(listed.data.some(thread=>thread.id===id),'provider changes must not hide old chats');
  const method=scenario==='new chat'?'thread/start':scenario==='fork old chat'?'thread/fork':'thread/resume';
  const params=providerParams({...(scenario==='new chat'?{}:{threadId:id}),model:null,cwd:home,approvalPolicy:'never',sandbox:'read-only'},{...selected,runtimeUrl:relay.runtimeUrl(),model},'xingchiapi',method);
  const resumed=loaded?started:await cli.send(method,params);
  if(!loaded){assert.equal(resumed.thread.modelProvider,scenario==='fork old chat'||scenario==='new chat'?'custom':'xingchiapi');assert.equal(resumed.model,model)}
  let turn={threadId:resumed.thread.id,input:[{type:'text',text:'Confirm the synthetic custom endpoint.',text_elements:[]}]};
  if(loaded){
    global.window={zyloLocalManager:{getConversation:()=>({modelProvider:'xingchiapi'})}};
    global.fetch=async()=>({ok:true,json:async()=>({...selected,runtimeUrl:relay.runtimeUrl(),model})});
    turn=await prepareProviderRequest('local','turn/start',{...turn,model:'shared-model',collaborationMode:{mode:'default',settings:{model:'shared-model',reasoning_effort:null,developer_instructions:null}}});
  }
  completed=cli.completed();const accepted=await cli.send('turn/start',turn);if(loaded)finishProviderRequest('local','turn/start',turn,accepted);const [done]=await completed;
  assert.equal(done.turn.status,'completed',JSON.stringify(done.turn.error));await cli.close();
  assert.equal(oldRequests.length,1,'a resumed chat must not contact its old endpoint');assert.equal(customRequests.length,1);
  assert.equal(customRequests[0].authorization,'Bearer custom-secret');assert.equal(customRequests[0].body.model,model);assert.equal(customRequests[0].url,'/responses');
  if(scenario!=='new chat')assert.ok(JSON.stringify(customRequests[0].body).includes('Synthetic provider-routing test only.'));
  assert.equal(fs.readFileSync(configFile,'utf8'),switchedConfig,'per-request routing must not rewrite unrelated CLI config');
});
