const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');

test('Skydive desktop responses use an ephemeral client turn and only return its final message',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sky-test-'));
  const old=process.env.CODEX_HOME,resources=process.resourcesPath,config=process.env.SKY_PROVIDERS;
  t.after(()=>{
    for(const [key,value] of [['CODEX_HOME',old],['SKY_PROVIDERS',config]]){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    process.resourcesPath=resources;fs.rmSync(dir,{recursive:true,force:true});
  });
  process.env.CODEX_HOME=process.resourcesPath=dir;process.env.SKY_PROVIDERS=path.join(dir,'providers.json');
  for(const name of ['codex.exe','config.toml'])fs.writeFileSync(path.join(dir,name),'');
  fs.writeFileSync(path.join(dir,'zylo-settings.json'),JSON.stringify({model:'test',baseUrl:'https://example.invalid',apiKey:'dummy',wireApi:'responses'}));
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close')}});
  t.mock.method(require('node:child_process'),'spawn',()=>child);
  const events=[];
  const emit=data=>child.stdout.write(JSON.stringify(data)+'\n');
  child.stdin.on('data',data=>{
    const msg=JSON.parse(data);events.push(msg);
    if(msg.id===1)emit({id:1,result:{}});
    if(msg.id===2)emit({id:2,result:{thread:{id:'current'}}});
    if(msg.id===3){
      emit({id:11,method:'item/commandExecution/requestApproval',params:{}});
      for(const threadId of ['current','other'])emit({method:'item/completed',params:{threadId,item:{type:'agentMessage',text:threadId}}});
      emit({method:'turn/completed',params:{threadId:'current',turn:{status:'completed'}}});
    }
  });
  const answer=await require('../sky/brain.cjs').ask({text:'Describe this',image:'sample.jpg',history:[{role:'user',content:'hello'}]});
  assert.equal(answer.raw,'current');
  const thread=events.find(e=>e.id===2).params;
  assert.ok(thread.ephemeral);assert.equal(thread.sandbox,'read-only');
  assert.ok(events.find(e=>e.id===11).error);
  const input=events.find(e=>e.id===3).params.input;
  assert.equal(JSON.parse(input[0].text).history[0].content,'hello');
  assert.equal(input[1].path,path.resolve('sample.jpg'));
});
