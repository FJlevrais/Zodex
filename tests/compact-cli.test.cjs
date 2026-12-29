// Opt in with ZODEX_TEST_CLI=<path to the official codex.exe>.
// Uses an isolated home and a loopback provider; never calls a paid model.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {once, EventEmitter} = require('node:events');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const bootstrap = require.resolve('../app/.vite/build/bootstrap.js');
const source = fs.readFileSync(bootstrap,'utf8');
const factory = Function('require','return '+source.slice(source.indexOf('function createZyloRelay('),source.indexOf('var zyloRelay = (function')))(require('node:module').createRequire(bootstrap));
const transcript = 'Synthetic progress log: completed inspection; leave pending changes untouched.\n'.repeat(6000);
const checkpoint = 'Checkpoint violet-42. Current task: fix compaction. Preserve pending work and C:/synthetic/project. No release.';

for (const scenario of ['success','legacy reasoning history','available-model fallback','transient failure','stall','user cancellation']) test('official CLI compaction: '+scenario,{skip:!process.env.ZODEX_TEST_CLI,timeout:20000},async t=>{
  const base=path.join(process.env.LOCALAPPDATA || require('node:os').tmpdir(),'Temp/opencode');
  fs.mkdirSync(base,{recursive:true});
  const home=fs.mkdtempSync(path.join(base,'zodex-compact-test-'));
  let compactCalls=0, normalCalls=0;
  const inputs=[], notices=[], completedItems=[];
  const contextState=require('../app/.vite/build/context-state.cjs').create();
  const provider=http.createServer(async(req,res)=>{
    if(req.method==='GET'){res.writeHead(200);res.end('{"data":[{"id":"gpt-6.1-sol"}]}');return}
    const parts=[];for await(const chunk of req)parts.push(chunk);
    const payload=JSON.parse(Buffer.concat(parts));
    const compact=JSON.parse(req.headers['x-codex-turn-metadata'] || '{}').request_kind==='compaction';
    inputs.push({compact,payload});
    if(compact) {
      compactCalls++;
      assert.equal(payload.reasoning.effort,'low');
      if(scenario==='legacy reasoning history')assert.ok(!payload.input.some(item=>item.type==='reasoning'));
      if(scenario==='available-model fallback'&&payload.model!=='gpt-6.1-sol'){res.writeHead(404);res.end('{"error":{"code":"model_not_found","message":"Model is not supported by any configured account"}}');return}
      if(scenario==='transient failure'){res.writeHead(502);res.end('Temporary provider failure');return}
      if(scenario==='stall'){res.writeHead(200,{'content-type':'text/event-stream'});res.write(': still waiting\n\n');return}
      if(scenario==='user cancellation'){
        res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: {"type":"response.output_text.delta","delta":"Incomplete checkpoint"}\n\n');
        setImmediate(()=>contextState.cancel(contextState.snapshot().at(-1).id));return;
      }
    } else normalCalls++;
    const text=compact?checkpoint:normalCalls===1?transcript:'Continued from checkpoint violet-42.';
    const item={id:'msg_'+inputs.length,type:'message',role:'assistant',content:[{type:'output_text',text}]};
    res.writeHead(200,{'content-type':'text/event-stream'});
    if(scenario==='legacy reasoning history'&&!compact&&normalCalls===1){
      for(let i=0;i<500;i++)res.write('data: '+JSON.stringify({type:'response.output_item.done',item:{type:'reasoning',id:'rs_'+i,summary:[],encrypted_content:'legacy-opaque-record-'.repeat(200)}})+'\n\n');
    }
    for(const event of [{type:'response.created',response:{id:'r'+inputs.length}},{type:'response.output_item.done',item},{type:'response.completed',response:{id:'r'+inputs.length,status:'completed',output:[item],usage:{input_tokens:100,output_tokens:20,total_tokens:120}}}])res.write('data: '+JSON.stringify(event)+'\n\n');
    res.end();
  });
  provider.listen(0,'127.0.0.1');await once(provider,'listening');
  const relay=factory('http://127.0.0.1:'+provider.address().port,true,{compactAttemptMs:200,compactTotalMs:600,contextState});
  await once(relay.server,'listening');
  // Deliberately leave the CLI's five stream retries at their default.
  fs.writeFileSync(path.join(home,'config.toml'),`model="gpt-6.3-astra"\nmodel_reasoning_effort="xhigh"\nmodel_provider="test"\n[model_providers.test]\nname="test"\nwire_api="responses"\nbase_url="http://127.0.0.1:${relay.server.address().port}${relay.prefix}"\nrequires_openai_auth=false\nrequest_max_retries=0\n`);
  const child=spawn(process.env.ZODEX_TEST_CLI,['app-server','--stdio','-c','web_search="disabled"','-c','mcp_servers={}'],{cwd:home,env:{...process.env,CODEX_HOME:home},windowsHide:true});
  t.after(async()=>{
    if(child.exitCode==null){const exited=once(child,'exit');child.kill();await exited}
    relay.close();relay.server.closeAllConnections();provider.close();provider.closeAllConnections();
    // Windows may briefly retain a SQLite handle after the process exits.
    try {fs.rmSync(home,{recursive:true,force:true,maxRetries:4,retryDelay:150})} catch(error) {if(!['EPERM','EBUSY','ENOTEMPTY'].includes(error.code))throw error}
  });
  child.stderr.resume();
  const bus=new EventEmitter();let nextId=0;
  createInterface({input:child.stdout}).on('line',line=>{
    const event=JSON.parse(line);
    if(event.method==='error')notices.push(event.params);
    if(event.method==='item/completed')completedItems.push(event.params.item);
    bus.emit('message',event);
  });
  const waitFor=predicate=>new Promise(resolve=>{
    const listener=event=>{if(predicate(event)){bus.off('message',listener);resolve(event)}};
    bus.on('message',listener);
  });
  const send=async(method,params)=>{
    const id=++nextId, reply=waitFor(event=>event.id===id);
    child.stdin.write(JSON.stringify({id,method,params})+'\n');
    const event=await reply;assert.equal(event.error,undefined,JSON.stringify(event.error));return event.result;
  };
  const turn=async(method,params)=>{
    const complete=waitFor(event=>event.method==='turn/completed');
    await send(method,params);return (await complete).params.turn;
  };
  await send('initialize',{clientInfo:{name:'zodex_compaction_test',version:'1'}});
  child.stdin.write('{"method":"initialized"}\n');
  const started=await send('thread/start',{cwd:home,sandbox:'read-only',approvalPolicy:'never'});
  const threadId=started.thread.id;
  assert.equal((await turn('turn/start',{threadId,input:[{type:'text',text:'Remember checkpoint violet-42 and record progress.',text_elements:[]}]})).status,'completed');
  const time=Date.now();
  const compact=await turn('thread/compact/start',{threadId});
  const elapsed=Date.now()-time;
  const progress=contextState.snapshot().at(-1);
  assert.equal(progress.threadId,threadId);
  assert.equal(progress.stage,scenario==='user cancellation'?'cancelled':['success','legacy reasoning history','available-model fallback'].includes(scenario)?'completed':'failed');
  assert.ok(elapsed<4000,'compaction unexpectedly retried: '+elapsed+'ms');
  const successful=scenario==='success'||scenario==='legacy reasoning history'||scenario==='available-model fallback';
  if(successful) {
    assert.equal(compact.status,'completed');assert.equal(compactCalls,scenario==='available-model fallback'?2:1);
    assert.ok(completedItems.some(item=>item.type==='contextCompaction'));
  } else {
    assert.equal(compact.status,'failed');assert.ok(compactCalls<=2);assert.match(compact.error.message,/original chat is unchanged/);
    assert.equal(notices.some(notice=>notice.willRetry),false,'CLI restarted its own stream retries');
  }
  // Verify the following normal turn uses the actual summary (or unchanged
  // original context on failure), and its original xhigh effort is retained.
  assert.equal((await turn('turn/start',{threadId,input:[{type:'text',text:'Continue from checkpoint.',text_elements:[]}]})).status,'completed');
  const after=inputs.at(-1).payload;
  assert.equal(after.reasoning.effort,'xhigh');
  const history=JSON.stringify(after.input);
  if(successful){assert.ok(history.includes(checkpoint));assert.ok(!history.includes('Synthetic progress log'))}
  else assert.ok(history.includes('Synthetic progress log'));
  assert.equal(after.model,'gpt-6.3-astra');
  t.diagnostic('Compaction '+scenario+' finished in '+elapsed+'ms; provider compaction requests='+compactCalls);
});
