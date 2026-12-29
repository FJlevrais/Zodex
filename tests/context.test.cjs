const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {create}=require('../app/.vite/build/context-state.cjs');
const policy=()=>import('../app/webview/assets/context-policy.mjs');

async function provider(t,handler) {
  const server=http.createServer(handler);server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections()});
  return {id:'test',name:'Test provider',baseUrl:'http://127.0.0.1:'+server.address().port,apiKey:'secret-test-key',userAgent:'Zodex test'};
}
test('model checks are cached, deduplicated and do not mutate provider configuration',async t=>{
  let requests=0;
  const p=await provider(t,(req,res)=>{requests++;assert.equal(req.method,'GET');assert.equal(req.url,'/models');assert.equal(req.headers.authorization,'Bearer secret-test-key');res.end('{"data":[{"id":"gpt-test"}]}')});
  const before=JSON.stringify(p),state=create();
  const results=await Promise.all(Array.from({length:5},()=>state.availability(p,'gpt-other')));
  assert.equal(requests,1);assert.ok(results.every(r=>r.status==='not-listed'));
  assert.equal((await state.availability(p,'gpt-test')).status,'available');assert.equal(requests,1);
  assert.equal(JSON.stringify(p),before);assert.ok(!JSON.stringify(results).includes('secret-test-key'));
});
test('provider and credential changes invalidate checks; manual refresh has a minimum interval',async t=>{
  let requests=0,now=1000;
  const p=await provider(t,(_req,res)=>{requests++;res.end('["gpt-test"]')});
  const state=create({now:()=>now});
  await state.availability(p,'gpt-test');await state.availability(p,'gpt-test',true);assert.equal(requests,1);
  now+=5001;await state.availability(p,'gpt-test',true);assert.equal(requests,2);
  await state.availability({...p,apiKey:'new-secret'},'gpt-test');assert.equal(requests,3);
  await state.availability({...p,id:'another'},'gpt-test');assert.equal(requests,4);
  now+=60001;await state.availability(p,'gpt-test');assert.equal(requests,5);
});
test('unsupported listing, authentication and rate limits remain distinct from model rejection',async t=>{
  for(const [code,expected] of [[404,'unknown'],[401,'auth-error'],[403,'auth-error'],[429,'rate-limited'],[500,'unknown']]){
    const p=await provider(t,(_req,res)=>{res.writeHead(code);res.end('not a model list')});
    assert.equal((await create().availability(p,'gpt-test')).status,expected);
  }
});
test('malformed, empty and oversized model catalogs never claim a model is unavailable',async t=>{
  for(const body of ['null','{}','{"data":[]}','not JSON','x'.repeat(1024*1024+1)]){
    const p=await provider(t,(_req,res)=>res.end(body));
    assert.equal((await create().availability(p,'gpt-test')).status,'unknown');
  }
});
test('model-list stalls have a total deadline, even with continued data',async t=>{
  let stopped;
  const closed=new Promise(resolve=>stopped=resolve);
  const p=await provider(t,(_req,res)=>{res.write(' ');res.once('close',stopped)});
  const start=Date.now();assert.equal((await create({lookupMs:40}).availability(p,'gpt-test')).status,'unknown');
  await closed;assert.ok(Date.now()-start<1000);
});
test('confirmed rejection overrides advertised availability temporarily, not auth or quota errors',async t=>{
  let now=1000;
  const p=await provider(t,(_req,res)=>res.end('{"data":[{"id":"gpt-test"}]}')),state=create({now:()=>now});
  state.noteRejection(p,'gpt-test',401,'{"error":{"message":"model not available"}}');
  assert.equal((await state.availability(p,'gpt-test')).status,'available');
  state.noteRejection(p,'gpt-test',400,'{"error":{"code":"insufficient_quota","message":"billing required"}}');
  assert.equal((await state.availability(p,'gpt-test')).status,'available');
  state.noteRejection(p,'gpt-test',404,'{"error":{"code":"model_not_found"}}');
  assert.equal((await state.availability(p,'gpt-test')).status,'unavailable');
  now+=60001;assert.equal((await state.availability(p,'gpt-test')).status,'available');
});
test('compaction progress is ephemeral, contains no transcript, and cancellation is scoped and terminal',()=>{
  let now=1000,cancelled=0;
  const state=create({now:()=>now}),a=state.begin('thread-a','gpt-test',48000000,9000000),b=state.begin('thread-b','gpt-other',1000,1000);
  a.onCancel(()=>{cancelled++;a.update('cancelled')});a.update('waiting',{attempt:1});
  const snapshot=state.snapshot();assert.equal(snapshot[0].stage,'waiting');assert.equal(snapshot[0].inputBytes,9000000);
  assert.equal(snapshot[0].cancel,undefined);assert.equal(state.cancel('missing'),false);
  assert.equal(state.cancel(a.id),true);assert.equal(state.cancel(a.id),false);assert.equal(cancelled,1);
  a.update('completed');assert.equal(state.snapshot()[0].stage,'cancelled');assert.equal(state.snapshot()[1].stage,'preparing');
  b.update('completed');now+=60001;assert.deepEqual(state.snapshot(),[]);
});

function chat(overrides={}) {return {id:'chat',turns:[{turnId:'turn-1',status:'completed',items:[{type:'agentMessage'}]}],
  threadRuntimeStatus:{type:'idle'},latestTokenUsageInfo:{modelContextWindow:100000,last:{totalTokens:81000}},...overrides}}
test('automatic checkpoints default off, with bounded thresholds and warnings on',async()=>{
  const {preferences,checkpointReason}=await policy();
  assert.deepEqual(preferences(),{automatic:false,warnings:true,threshold:80});
  assert.deepEqual(preferences({automatic:'on',warnings:false,threshold:999}),{automatic:false,warnings:false,threshold:80});
  assert.equal(checkpointReason(chat(),preferences()),null);
  assert.equal(checkpointReason(chat(),preferences({automatic:true})),'80% context threshold');
  assert.equal(checkpointReason(chat(),preferences({automatic:true,threshold:90})),null);
});
test('automatic checkpoints never interrupt turns, goals, approvals, subagents or compactions',async()=>{
  const {checkpointReason}=await policy(),prefs={automatic:true,threshold:80};
  for(const c of [chat({requests:[{}]}),chat({threadGoal:{status:'active'}}),chat({threadRuntimeStatus:{type:'active'}}),
    chat({source:{subAgent:{}}}),chat({source:{subagent:{}}}),chat({source:'subagent'}),chat({isSubagentSource:true}),
    chat({turns:[{turnId:'t',status:'inProgress'}]}),chat({turns:[{turnId:'t',status:'failed'}]}),
    chat({turns:[{turnId:'t',status:'completed',error:{message:'error'}}]}),
    chat({turns:[{turnId:'t',status:'completed',items:[{type:'contextCompaction'}]}]})])assert.equal(checkpointReason(c,prefs),null);
});
test('90 completed replies triggers early maintenance; a previous checkpoint resets the count',async()=>{
  const {checkpointReason}=await policy(),prefs={automatic:true,threshold:80};
  const turns=Array.from({length:90},(_,i)=>({turnId:'t'+i,status:'completed',items:[{type:'agentMessage'}]}));
  const c=chat({turns,latestTokenUsageInfo:undefined});assert.equal(checkpointReason(c,prefs),'90 completed replies');
  turns[40].items.push({type:'contextCompaction'});assert.equal(checkpointReason(c,prefs),null);
  turns[40].items.pop();turns[30].status='failed';assert.equal(checkpointReason(c,prefs),null);
});
test('one checkpoint attempt per idle boundary; never auto-continues or changes models',async()=>{
  const {createCheckpointer}=await policy(),c=chat(),calls=[],attempts=new Map();
  const manager={getConversation:()=>c,getCachedConversations:()=>[c],getStreamRole:()=>({role:'owner'}),compactThread:async id=>{calls.push(id)}};
  const check=createCheckpointer({manager,prefs:()=>({automatic:true,threshold:80}),currentId:()=>c.id,
    attempted:(id,boundary)=>attempts.get(id)===boundary,remember:(id,boundary)=>attempts.set(id,boundary)});
  assert.equal(await check(c.id),true);assert.equal(await check(c.id),false);assert.deepEqual(calls,['chat']);
  c.turns.push({...c.turns[0],turnId:'turn-2'});assert.equal(await check(c.id),true);assert.equal(calls.length,2);
});
test('checkpoint failure is remembered; inactive views, drafts, follower windows and other active tasks cannot start it',async()=>{
  const {createCheckpointer}=await policy(),c=chat();let calls=0,allowed=true,role='owner',current='chat',other=[],remembered=false,errors=0;
  const manager={getConversation:()=>c,getCachedConversations:()=>[c,...other],getStreamRole:()=>({role}),compactThread:async()=>{calls++;throw Error('test failure')}};
  const check=createCheckpointer({manager,prefs:()=>({automatic:true,threshold:80}),currentId:()=>current,canStart:()=>allowed,
    attempted:()=>remembered,remember:()=>remembered=true,onError:()=>errors++});
  current='another';assert.equal(await check('chat'),false);current='chat';
  allowed=false;assert.equal(await check('chat'),false);allowed=true;
  role='follower';assert.equal(await check('chat'),false);role='owner';
  other=[{threadRuntimeStatus:{type:'active'}}];assert.equal(await check('chat'),false);other=[];
  assert.equal(await check('chat'),false);assert.equal(calls,1);assert.equal(errors,1);assert.equal(remembered,true);
  assert.equal(await check('chat'),false);assert.equal(calls,1);
});
test('model warning copy does not overclaim availability or switch models',async()=>{
  const {availabilityMessage}=await policy();
  assert.match(availabilityMessage({status:'not-listed',model:'gpt-example'}),/list may also be incomplete/);
  assert.match(availabilityMessage({status:'available'}),/does not guarantee/);
  assert.match(availabilityMessage({status:'unknown'}),/not blocked/);
  assert.match(availabilityMessage({status:'unavailable'}),/has not been changed/);
});
