const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const bootstrap = require.resolve('../app/.vite/build/bootstrap.js');
const source = require('node:fs').readFileSync(bootstrap, 'utf8');
const relayFactory = Function('require', 'return '+source.slice(source.indexOf('function createZyloRelay('),source.indexOf('var zyloRelay = (function'))) (require('node:module').createRequire(bootstrap));
const prompt = 'You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary for another LLM that will resume the task.';
const summary = {id:'msg_summary',type:'message',role:'assistant',content:[{type:'output_text',text:'Checkpoint: preserve violet-42 and all pending work.'}]};
const result = {id:'r_summary',status:'completed',output:[summary]};
function stream(res, {end=true, text=summary.content[0].text}={}) {
  res.writeHead(200,{'content-type':'text/event-stream'});
  for (const event of [{type:'response.created',response:{id:'r_summary'}},{type:'response.output_text.delta',delta:text},{type:'response.output_item.done',item:summary},{type:'response.completed',response:result}]) {
    res.write('data: '+JSON.stringify(event)+'\n\n');
  }
  if (end) res.end();
}
async function setup(t, handler, options={}) {
  const seen=[], requests=[];
  const server=http.createServer(async(req,res)=>{
    const parts=[];for await (const data of req) parts.push(data);
    if(req.method==='POST')seen.push(JSON.parse(Buffer.concat(parts)));
    requests.push({headers:req.headers,url:req.url});
    if (handler) handler(req,res,seen.length);
    else { res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(result)); }
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const relay=relayFactory('http://127.0.0.1:'+server.address().port,true,{backoffMs:1,...options});
  await once(relay.server,'listening');
  t.after(()=>{relay.close();relay.server.closeAllConnections();server.close();server.closeAllConnections()});
  const url='http://127.0.0.1:'+relay.server.address().port+relay.prefix+'/responses';
  return {seen,requests,url,relay,send:async(body,path='',headers={})=> {
    const res=await fetch(url+path,{method:'POST',headers,body:Buffer.isBuffer(body)?body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
    return {status:res.status,text:await res.text(),headers:res.headers};
  }};
}
const payload={model:'test',reasoning:{effort:'xhigh'},input:[{type:'message',id:'msg_1',role:'user',content:[{type:'input_text',text:'Keep this'}]},{type:'message',role:'user',content:[{type:'input_text',text:prompt}]}]};
const metadata = {'x-codex-turn-metadata':JSON.stringify({request_kind:'compaction'})};
test('only compaction changes effort; preserve history, model, and regular turns',async t=>{
  const {seen,send}=await setup(t);
  const normal=structuredClone(payload);normal.input.at(-1).id='msg_2';
  assert.equal((await send(normal)).status,200);assert.deepEqual(seen[0],normal);
  assert.equal((await send(payload)).status,200);assert.equal(seen[1].reasoning.effort,'low');
  assert.deepEqual(seen[1].input[0],payload.input[0]);assert.equal(seen[1].model,payload.model);
  assert.match(seen[1].input.at(-1).content[0].text,/concise checkpoint bullets/);
  await send(normal,'/compact');assert.deepEqual(seen[2],{...normal,reasoning:{effort:'low'}});
});
test('compaction stops after one transient retry with a non-retryable CLI error',async t=>{
  const {seen,send}=await setup(t,(_req,res)=>{res.writeHead(502);res.end('Upstream unavailable')});
  const res=await send(payload);
  assert.equal(res.status,400);assert.equal(seen.length,2);
  assert.match(res.text,/zodex_compaction_failed/);assert.match(res.text,/original chat is unchanged/);
});
test('recognize custom/automatic compaction from CLI metadata, never from a normal turn',async t=>{
  const {seen,send}=await setup(t);
  const custom=structuredClone(payload);custom.input.at(-1).content[0].text='Preserve every filename and pending request.';
  await send(custom,'',metadata);assert.equal(seen[0].reasoning.effort,'low');
  assert.deepEqual(seen[0].input,custom.input);
  await send(payload,'',{'x-codex-turn-metadata':'{"request_kind":"turn"}'});assert.deepEqual(seen[1],payload);
});
test('compressed compaction is decoded before optimization and normal compressed turns are untouched',async t=>{
  const {prepare}=require('../app/.vite/build/compaction.cjs');
  const zlib=require('node:zlib');
  for (const [encoding,encode] of [['gzip',zlib.gzipSync],['deflate',zlib.deflateSync],['br',zlib.brotliCompressSync],...(zlib.zstdCompressSync?[['zstd',zlib.zstdCompressSync]]:[])]) {
    const raw=encode(Buffer.from(JSON.stringify(payload)));
    const compact=await prepare(raw,'/responses',{...metadata,'content-encoding':encoding});
    assert.equal(compact.decoded,true);assert.equal(JSON.parse(compact.body).reasoning.effort,'low');
    const normal=await prepare(raw,'/responses',{'content-encoding':encoding});assert.equal(normal.body,raw);assert.equal(normal.compact,false);
  }
  const {send,requests}=await setup(t);
  await send(zlib.gzipSync(JSON.stringify(payload)),'',{...metadata,'content-encoding':'gzip'});
  assert.equal(requests[0].headers['content-encoding'],undefined);
});
test('successful SSE compaction finishes without waiting for the upstream socket to close',async t=>{
  const {send}=await setup(t,(_req,res)=>stream(res,{end:false}));
  const res=await send({...payload,stream:true});
  assert.equal(res.status,200);assert.match(res.text,/response.completed/);assert.match(res.text,/violet-42/);
});
test('partial summaries are never committed; a transient disconnect can safely retry',async t=>{
  const {seen,send}=await setup(t,(_req,res,n)=>{
    if(n===2) return stream(res);
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end('data: {"type":"response.output_text.delta","delta":"DO NOT COMMIT"}\n\n');
  });
  const res=await send({...payload,stream:true});
  assert.equal(res.status,200);assert.equal(seen.length,2);assert.doesNotMatch(res.text,/DO NOT COMMIT/);
});
test('a stalled compaction has a hard total deadline even if the provider sends heartbeats',async t=>{
  const {send,seen,relay}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});res.write(': keepalive\n\n');
    res.write('data: {"type":"response.created","response":{"id":"r"}}\n\n');
  },{compactAttemptMs:70,compactTotalMs:100});
  const start=Date.now();const res=await send({...payload,stream:true});
  assert.equal(res.status,400);assert.match(res.text,/time limit/);assert.ok(Date.now()-start<1500);
  assert.ok(seen.length<=2);assert.equal(relay.busy(),false);
});
test('model unavailable and exhausted quota errors fail promptly without retry',async t=>{
  for(const [status,code,message] of [[404,'model_not_found','Model test is not supported by any configured account'],[429,'insufficient_quota','Insufficient credits']]) {
    const {send,seen}=await setup(t,(_req,res)=>{res.writeHead(status);res.end(JSON.stringify({error:{code,message}}))});
    const res=await send(payload);
    assert.equal(res.status,400);assert.equal(seen.length,1);assert.match(res.text,new RegExp(message));
  }
});
test('respect Retry-After without waiting beyond the compaction budget',async t=>{
  const {send,seen}=await setup(t,(_req,res)=>{res.writeHead(429,{'retry-after':'120'});res.end('{"error":{"message":"Too many requests"}}')},{compactTotalMs:500});
  const res=await send(payload);assert.equal(res.status,400);assert.equal(seen.length,1);assert.match(res.text,/retry after/);
});
test('empty, incomplete and malformed compactions are not reported as success',async t=>{
  for(const data of ['{}','data: {"type":"response.incomplete"}\n\n','data: not-json\n\n']) {
    const {send}=await setup(t,(_req,res)=>{res.writeHead(200,{'content-type':data.startsWith('data:')?'text/event-stream':'application/json'});res.end(data)});
    const res=await send(payload);assert.equal(res.status,400);assert.match(res.text,/original chat is unchanged/);
  }
});
test('native opaque compaction results are passed through unchanged',async t=>{
  const opaque={id:'cmp_1',output:[{type:'compaction',encrypted_content:'opaque-provider-result'}]};
  const {send}=await setup(t,(_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(opaque))});
  const res=await send(payload,'/compact');assert.equal(res.status,200);assert.deepEqual(JSON.parse(res.text),opaque);
});
test('disabling general retries does not disable the compaction deadline',async t=>{
  const {send,relay}=await setup(t,()=>{}, {compactAttemptMs:80,compactTotalMs:120});relay.set(false);
  const res=await send(payload);assert.equal(res.status,400);assert.match(res.text,/did not finish/);
});
test('unavailable model can use the single advertised text model for compaction only',async t=>{
  const {send,seen}=await setup(t,(req,res,n)=>{
    if(req.method==='GET'){res.writeHead(200);res.end('{"data":[{"id":"gpt-6.1-sol"}]}');return}
    if(n===1){res.writeHead(404);res.end('{"error":{"code":"model_not_found","message":"Model test is not supported"}}');return}
    stream(res);
  });
  const res=await send({...payload,stream:true},'',metadata);
  assert.equal(res.status,200);assert.equal(seen.length,2);assert.equal(seen[0].model,'test');assert.equal(seen[1].model,'gpt-6.1-sol');
  assert.equal(res.headers.get('x-zodex-compaction-model'),'gpt-6.1-sol');
  assert.deepEqual(seen[0].input,seen[1].input);assert.equal(payload.model,'test');
});
test('do not guess between multiple advertised models or retry billing/authentication failures',async t=>{
  for(const ids of [['gpt-a','gpt-b'],['image-generator'],['test']]) {
    let lookups=0;
    const {send,seen}=await setup(t,(req,res)=>{
      if(req.method==='GET'){lookups++;res.writeHead(200);res.end(JSON.stringify({data:ids.map(id=>({id}))}));return}
      res.writeHead(404);res.end('{"error":{"code":"model_not_found","message":"Model test is not supported"}}');
    });
    const res=await send(payload);assert.equal(res.status,400);assert.equal(lookups,1);assert.equal(seen.length,1);
  }
});
test('invalid provider event shapes and conversation-limit notices cannot become checkpoints',async t=>{
  for(const event of [null,{type:'response.output_item.done',item:{content:'invalid'}},{type:'response.completed',response:{output:[null]}},{type:'response.completed',response:{status:'incomplete',output:[summary]}},{type:'response.completed',response:{output:[{...summary,content:[{text:'This conversation has reached 100 model turns. Run /compact.'}]}]}}]) {
    const {send}=await setup(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end('data: '+JSON.stringify(event)+'\n\n')});
    const res=await send(payload);assert.equal(res.status,400);
  }
});
test('UTF-8 checkpoint text survives split network chunks',async t=>{
  const checkpoint={...summary,content:[{type:'output_text',text:'Checkpoint café — 文件 violet-42'}]};
  const data=Buffer.from('data: '+JSON.stringify({type:'response.completed',response:{output:[checkpoint]}})+'\n\n');
  const {send}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});
    const split=data.indexOf(Buffer.from('文件'))+1;res.write(data.subarray(0,split));setImmediate(()=>res.end(data.subarray(split)));
  });
  const res=await send(payload);assert.equal(res.status,200);assert.ok(res.text.includes('café — 文件'));assert.ok(!res.text.includes('\ufffd'));
});
test('cancelling compaction closes the upstream request and clears pending health',async t=>{
  let upstreamClosed,upstreamOpened;
  const closed=new Promise(resolve=>{upstreamClosed=resolve});
  const opened=new Promise(resolve=>{upstreamOpened=resolve});
  const {url,relay}=await setup(t,(_req,res)=>{
    res.on('close',upstreamClosed);
    res.writeHead(200,{'content-type':'text/event-stream'});res.write(': waiting\n\n');
    upstreamOpened();
  });
  const controller=new AbortController();
  const request=fetch(url,{method:'POST',body:JSON.stringify(payload),signal:controller.signal});
  const rejected=assert.rejects(request,error=>error.name==='AbortError');
  // Wait until an upstream request is open before simulating Stop.
  await opened;
  controller.abort();await rejected;await closed;
  assert.equal(relay.busy(),false);
});
test('legacy opaque reasoning is excluded only from text compaction; all actual conversation evidence is retained',async()=>{
  const {prepare}=require('../app/.vite/build/compaction.cjs');
  const evidence=[
    payload.input[0],
    {type:'function_call',call_id:'call_a',name:'read_file',arguments:'{"path":"C:/important.txt"}'},
    {type:'function_call_output',call_id:'call_a',output:[{type:'input_text',text:'Preserve the exact result and file path.'},{type:'input_image',image_url:'data:image/png;base64,EXACT_ORIGINAL_IMAGE'}]},
    {type:'message',role:'assistant',content:[{type:'output_text',text:'The test failed. Fix it next; do not publish.'}]},
    payload.input[1]
  ];
  const input=[...evidence.slice(0,1),...Array.from({length:1200},(_,i)=>({type:'reasoning',id:'rs_'+i,encrypted_content:'opaque'.repeat(500),summary:[]})),...evidence.slice(1)];
  const raw=Buffer.from(JSON.stringify({...payload,input}));
  const compact=await prepare(raw,'/responses',metadata),after=JSON.parse(compact.body);
  assert.ok(compact.body.length<raw.length/100);
  assert.deepEqual(after.input.slice(0,-1),evidence.slice(0,-1));
  assert.ok(after.input.at(-1).content[0].text.startsWith(prompt));
  const normal=await prepare(raw,'/responses',{'x-codex-turn-metadata':'{"request_kind":"turn"}'});
  assert.equal(normal.body,raw);
  const native=await prepare(raw,'/responses/compact',{});assert.deepEqual(JSON.parse(native.body).input,input);
});
test('large requests discover the available model before uploading the history',async t=>{
  const order=[];
  const {send,seen}=await setup(t,(req,res)=>{
    order.push(req.method);
    if(req.method==='GET'){res.end('{"data":[{"id":"gpt-6.1-sol"}]}');return}
    stream(res);
  });
  const large=structuredClone(payload);large.input[0].content[0].text='Large input. '.repeat(100000);
  const res=await send(large,'',metadata);
  assert.equal(res.status,200);assert.deepEqual(order,['GET','POST']);assert.equal(seen.length,1);
  assert.equal(seen[0].model,'gpt-6.1-sol');assert.deepEqual(seen[0].input[0],large.input[0]);
});
test('model discovery error or absent model list does not prevent large compaction',async t=>{
  for(const discovery of ['invalid-list','socket-error']){
    let posts=0;
    const {send}=await setup(t,(req,res)=>{
      if(req.method==='GET'){
        if(discovery==='socket-error')req.socket.destroy();else res.end('{"data":[]}');return;
      }
      posts++;stream(res);
    });
    const large=structuredClone(payload);large.input[0].content[0].text='Evidence. '.repeat(110000);
    const res=await send(large,'',metadata);assert.equal(res.status,200);assert.equal(posts,1);
  }
});
test('do not restart a compaction already streaming a valid summary',async t=>{
  const {send,seen}=await setup(t,(_req,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.write('data: '+JSON.stringify({type:'response.output_text.delta',delta:'Checkpoint violet-42.'})+'\n\n');
    setTimeout(()=>res.end('data: '+JSON.stringify({type:'response.completed',response:result})+'\n\n'),100);
  },{compactAttemptMs:40,compactTotalMs:500});
  const res=await send(payload);assert.equal(res.status,200);assert.equal(seen.length,1);
});
test('progress shows real stages, separate compaction model and terminal completion',async t=>{
  const state=require('../app/.vite/build/context-state.cjs').create();
  const stages=[];
  const original=state.begin;state.begin=(...args)=>{const job=original(...args),update=job.update;job.update=(stage,details)=>{stages.push(stage);update(stage,details)};return job};
  const {send}=await setup(t,(_req,res)=>stream(res),{contextState:state});
  const res=await send(payload,'',{'x-codex-turn-metadata':'{"request_kind":"compaction","thread_id":"progress-thread"}'});
  assert.equal(res.status,200);assert.equal(state.snapshot()[0].threadId,'progress-thread');
  assert.equal(state.snapshot()[0].stage,'completed');
  for(const stage of ['preparing','uploading','waiting','summarizing','completed'])assert.ok(stages.includes(stage),stage);
  assert.ok(!JSON.stringify(state.snapshot()).includes('Keep this'));
});
test('progress cancellation closes the provider request without committing partial output',async t=>{
  const state=require('../app/.vite/build/context-state.cjs').create();
  let opened,closed;const ready=new Promise(resolve=>opened=resolve),ended=new Promise(resolve=>closed=resolve);
  const {send,relay}=await setup(t,(_req,res)=>{
    res.once('close',closed);res.writeHead(200,{'content-type':'text/event-stream'});
    res.write('data: {"type":"response.output_text.delta","delta":"Partial checkpoint"}\n\n');opened();
  },{contextState:state});
  const response=send(payload);await ready;
  assert.equal(state.cancel(state.snapshot()[0].id),true);
  const result=await response;await ended;
  assert.equal(result.status,400);assert.match(result.text,/cancelled/);assert.ok(!result.text.includes('Partial checkpoint'));
  assert.equal(state.snapshot()[0].stage,'cancelled');assert.equal(relay.busy(),false);
});
test('normal model rejection is reported without changing its body or retry behavior',async t=>{
  const state=require('../app/.vite/build/context-state.cjs').create();
  const provider={id:'test',name:'Test provider',apiKey:'',userAgent:'Zodex test',baseUrl:''};
  const rejection='{"error":{"code":"model_not_found","message":"Selected model is unavailable"}}';
  const {send,seen,requests}=await setup(t,(req,res)=>{
    if(req.method==='GET'){res.end('{"data":[{"id":"test"}]}');return}
    res.writeHead(404,{'content-type':'application/json'});res.end(rejection);
  },{contextState:state,provider:()=>provider});
  const normal=structuredClone(payload);normal.input.at(-1).id='regular-message';
  const result=await send(normal);
  assert.equal(result.status,404);assert.equal(result.text,rejection);assert.deepEqual(seen,[normal]);
  assert.equal(requests.length,1);
  assert.equal((await state.availability(provider,'test')).status,'unavailable');
});
