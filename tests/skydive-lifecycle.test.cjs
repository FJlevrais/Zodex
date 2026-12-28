const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {PassThrough}=require('node:stream')
const vm=require('node:vm'),path=require('node:path'),fs=require('node:fs')

// Only the module source is read from disk. No fallback to real Electron, processes or network.
function load(name,modules,globals={}){
  const source=fs.readFileSync(path.join(__dirname,'../sky',name+'.cjs'),'utf8')
  const context=vm.createContext({exports:{},module:{},process:{env:{},resourcesPath:'fake'},
    AbortController,setTimeout,clearTimeout,...globals,require(id){
      const dep=({path,os:{homedir:()=>'.',tmpdir:()=>'.'},'node:readline':require('node:readline'),
        'node:timers/promises':require('node:timers/promises'),...modules})[id.startsWith('node:')?id:path.basename(id)]
      if(!dep)throw Error('Unexpected dependency: '+id)
      return dep
    }})
  vm.runInContext(source,context,{filename:name+'.cjs'})
  return context
}

function client(){
  return Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),
    exitCode:null,killed:false,kill(){this.killed=true;this.emit('close',null)}})
}

function provider(fetch,timers){
  const config={providers:[{name:'test',baseUrl:'https://example.invalid',apiKey:'dummy',models:['a','b']}]}
  return load('brain',{fs:{existsSync:()=>true,readFileSync:()=>JSON.stringify(config)},
    'node:timers/promises':timers||require('node:timers/promises')},{fetch}).module.exports
}

test('cancellation aborts fetch and prevents model fallback',async()=>{
  const controller=new AbortController()
  let calls=0
  const brain=provider((url,{signal})=>new Promise((resolve,reject)=>{
    calls++
    signal.addEventListener('abort',()=>reject(signal.reason))
  }))
  const result=brain.ask({text:'hello',signal:controller.signal})
  controller.abort()
  await assert.rejects(result,{name:'AbortError'})
  await assert.rejects(brain.ask({text:'hello',signal:controller.signal}),{name:'AbortError'})
  assert.equal(calls,1)
})

test('only rate-limited models retry; access errors are not reported as rate limits',async()=>{
  const calls=[]
  const brain=provider(async(url,{body})=>{
    const {model}=JSON.parse(body)
    calls.push(model)
    return {ok:false,status:model==='a'?401:429,text:async()=>''}
  },{setTimeout:async()=>{}})
  await assert.rejects(brain.ask({text:'hello'}),error=>/denied access/.test(error.friendly))
  assert.deepEqual(calls,['a','b','b'])
})

test('cancellation interrupts retry delay',async()=>{
  const controller=new AbortController()
  let calls=0
  const brain=provider(async()=>{
    calls++
    return {ok:false,status:429,text:async()=>''}
  })
  const result=brain.ask({text:'hello',signal:controller.signal})
  setImmediate(()=>controller.abort())
  await assert.rejects(result,{name:'AbortError'})
  assert.equal(calls,2)
})

test('desktop client cleans scratch directory on spawn failure, cancellation and stream error',async()=>{
  for(const mode of ['spawn','cancel','stream']){
    const removed=[],child=client(),controller=new AbortController()
    const brain=load('brain',{fs:{existsSync:file=>!file.endsWith('providers.json'),
      readFileSync:()=>JSON.stringify({baseUrl:'test',model:'test',apiKey:'dummy',wireApi:'responses'}),
      mkdtempSync:()=>'scratch',rm:file=>removed.push(file)},
      'node:child_process':{spawn(){if(mode==='spawn')throw Error('spawn failed');return child}}}).module.exports
    const result=brain.ask({text:'hello',signal:controller.signal})
    if(mode==='cancel')controller.abort()
    if(mode==='stream')child.stdout.emit('error',Error('broken pipe'))
    await assert.rejects(result,mode==='cancel'?{name:'AbortError'}:/spawn failed|broken pipe/)
    assert.equal(child.killed,mode!=='spawn')
    assert.deepEqual(removed,['scratch'])
  }
})

async function harness(){
  const windows=[],children=[],requests=[],events=[]
  const app=Object.assign(new EventEmitter(),{whenReady:()=>Promise.resolve(),commandLine:{hasSwitch:()=>false}})
  const ipcMain=Object.assign(new EventEmitter(),{handle(key,fn){this.control=fn}})
  class Window extends EventEmitter{
    constructor(){
      super();windows.push(this)
      this.webContents=Object.assign(new EventEmitter(),{session:{setPermissionCheckHandler(){},setPermissionRequestHandler(){}},
        setWindowOpenHandler(){},send:(key,state,text)=>events.push([state,text])})
    }
    getBounds(){return {width:440,height:170}}
    isDestroyed(){return !!this.destroyed}
    destroy(){this.destroyed=true;this.emit('closed')}
    setAlwaysOnTop(){} setPosition(){} showInactive(){} hide(){} async loadFile(){}
  }
  const electron={app,ipcMain,BrowserWindow:Window,session:{defaultSession:{registerPreloadScript(){}}},
    screen:{getCursorScreenPoint(){},getDisplayNearestPoint:()=>({workArea:{x:0,y:0,width:900,height:600}})}}
  const vision={clear:()=>events.push('clear'),begin:async()=>true,movePhysical:()=>events.push('pointer')}
  const brain={ask:({signal})=>new Promise(resolve=>requests.push({signal,resolve})),parse:raw=>raw}
  load('main',{electron,fs:{mkdirSync(){},existsSync:()=>true,readFileSync:()=>'',appendFileSync(){},writeFileSync(){},rmSync(){}},
    child_process:{spawn(){const child=client();children.push(child);return child}},'bindings.cjs':()=>()=>{},
    'vision.cjs':vision,'brain.cjs':brain,'speech.cjs':{cancel(){},stop(){}},'plan.cjs':{prepareActions:a=>a,actionLabel:()=>''}})
  await Promise.resolve()
  const mainFrame={url:'app://test'}
  const ask=()=>ipcMain.control({senderFrame:mainFrame,sender:{mainFrame}},'type',{text:'hello'})
  const close=()=>ipcMain.emit('sky-action',{sender:windows.at(-1).webContents},'close')
  return {ask,close,app,windows,children,requests,events}
}

const flush=()=>new Promise(resolve=>setImmediate(resolve))
test('renderer loss cancels the old turn; late completion leaves replacement overlay alone',async()=>{
  const h=await harness()
  await h.ask()
  h.windows[0].webContents.emit('render-process-gone')
  assert.ok(h.requests[0].signal.aborted)
  await h.ask()
  assert.equal(h.windows.length,2)
  h.events.length=0
  h.requests[0].resolve({raw:{reply:'old',actions:[]}})
  await flush()
  assert.deepEqual(h.events,[])
  h.app.emit('will-quit')
  assert.ok(h.requests[1].signal.aborted)
})

test('close terminates pending worker and ignores stale output; broken pipe settles next turn',async()=>{
  const h=await harness()
  for(let i=0;i<2;i++){
    await h.ask()
    h.requests[i].resolve({raw:{reply:'test',actions:[{name:'mock'}]}})
    await flush()
    if(!i)h.close()
  }
  assert.ok(h.children[0].killed)
  h.children[0].stdout.write('{"sky":{"x":1,"y":2}}\n')
  h.children[1].stdin.emit('error',Error('broken pipe'))
  await flush()
  assert.ok(h.children[1].killed)
  assert.ok(!h.events.includes('pointer'))
  assert.deepEqual(h.events.filter(e=>e[0]==='answer'),[['answer','Failed: broken pipe']])
})
