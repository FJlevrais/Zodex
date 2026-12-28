const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');

test('click and keyboard plans map display coordinates and preserve shortcuts and text',()=>{
  const {prepareActions}=require('../sky/plan.cjs');
  const map=([x,y])=>({x:x*2-2000,y:y+80});
  const plan=prepareActions([{name:'click',point:[400,200]},{name:'press',keys:['Ctrl','A']},
    {name:'type_text',text:'Café 🎯'},{name:'press_key',key:'Enter'}],map);
  assert.deepEqual([plan[0].x,plan[0].y],[-1200,280]);
  assert.deepEqual(plan.map(a=>a.name),['click','hotkey','type','press']);
  assert.deepEqual([plan[1].combo,plan[2].text,plan[3].key],['Ctrl+A','Café 🎯','Enter']);
  for(const point of [[1001,10],[null,10],[0],[]])assert.throws(()=>prepareActions([{name:'click',point}],map));
  assert.throws(()=>prepareActions([{name:'click',point:[400,200]}],()=>null));
});

test('screen questions pass the captured display to vision without running suggested desktop actions',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../sky/main.cjs'),'utf8');
  const display={id:9},events=[];
  const context={selectedDisplay:display,generation:0,dictation:null,home:'test',path,fs:{rm:file=>events.push(file)},
    app:{commandLine:{hasSwitch:()=>false}},history:[],setTimeout:fn=>fn(),overlay:{hide(){},showInactive(){}},
    vision:{clear(){},capture:async d=>{events.push(d.id);return 'shot.jpg'}},
    brain:{ask:async q=>{events.push(q.image);return {raw:'ok'}},parse:()=>({reply:'A window',actions:[{name:'open'}]})},
    plan:{prepareActions:actions=>{events.push(actions.length);return actions}},show:(state,msg)=>{if(state==='answer')events.push(msg)},
    report(){},remember(){},actionSummary(){}};
  const ask=require('node:vm').runInNewContext(source.slice(source.indexOf('function filterActions'),source.indexOf('app.whenReady()'))+'\nanswer',context);
  await ask(null,'What is open on my screen?');
  assert.deepEqual(events,[9,'shot.jpg',0,'A window','shot.jpg']);
  events.length=0;
  await ask(null,'Décris mon écran');
  assert.deepEqual(events,[9,'shot.jpg',0,'A window','shot.jpg']);
  events.length=0;
  await ask(null,'Ne regarde pas mon écran');
  assert.ok(!events.includes(9)&&!events.includes('shot.jpg'));
  context.selectedDisplay=null;events.length=0;
  await ask(null,'What do you see?');
  assert.equal(events.length,1);assert.match(events[0],/checkbox/);
});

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
