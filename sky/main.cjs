const {app,BrowserWindow,globalShortcut,ipcMain,screen}=require('electron')
const path=require('path'), fs=require('fs'), {spawn}=require('child_process')
const assets=path.join(process.resourcesPath,'sky')
const home=path.join(require('os').homedir(),'.zodex-sky')
fs.mkdirSync(home,{recursive:true})
let vision,brain,plan,speech
const runtime=path.join(home,'runtime','Scripts','python.exe')
const modelDir=path.join(home,'speech-model')
const PYTHON=process.env.SKY_PYTHON||(fs.existsSync(runtime)?runtime:path.join(process.env.LOCALAPPDATA||'','Programs','Python','Python312','python.exe'))
let selectedDisplay=null
let overlay,request,worker=null,workerSeq=0,phase='idle',generation=0,timer,last=0,dictation=null,quitting=false
const workerPending=new Map()
const history=[]
const historyFile=path.join(home,'skydive-dialogue.json')
try{
  const saved=JSON.parse(fs.readFileSync(historyFile,'utf8'))
  if(saved&&Array.isArray(saved.messages)){
    for(const m of saved.messages)if(m&&(m.role==='user'||m.role==='assistant')&&typeof m.content==='string')history.push({role:m.role,content:m.content})
  }
}catch{}
const settingsFile=path.join(home,'microphone.json')
let prefs={deviceId:'',label:'',language:'auto'}
try{if(fs.existsSync(settingsFile))prefs={...prefs,...JSON.parse(fs.readFileSync(settingsFile,'utf8'))}}catch{}
function report(message){try{fs.appendFileSync(path.join(home,'sky-status.log'),message+'\n')}catch{}}
function show(state,text){
  phase=state
  clearTimeout(timer)
  if(overlay&&!overlay.isDestroyed())overlay.webContents.send('sky-state',state,text,prefs)
}
function cancelTurn(){
  generation++
  clearTimeout(timer)
  phase='idle'
  dictation=selectedDisplay=null
  request?.abort()
  request=null
  if(worker)failWorker(worker,'Cancelled')
  try{speech?.cancel()}catch{}
  vision?.clear()
}
function startAnswer(bytes,typed){
  const current=request=new AbortController()
  return answer(bytes,typed,current.signal).finally(()=>{if(request===current)request=null})
}
function close(){
  cancelTurn()
  show('idle','')
  const win=overlay
  timer=setTimeout(()=>{if(win===overlay&&!win.isDestroyed())win.hide()},220)
}
const positionFile=path.join(home,'skydive-position.json')
let savedPosition=null,placedBounds=null
try{
  const saved=JSON.parse(fs.readFileSync(positionFile,'utf8'))
  if(Number.isInteger(saved?.x)&&Number.isInteger(saved?.y)&&Math.abs(saved.x)<1000000&&Math.abs(saved.y)<1000000)savedPosition=saved
}catch{}
function rememberPosition(){
  if(!placedBounds||!overlay||overlay.isDestroyed())return
  const {x,y}=overlay.getBounds()
  if(x===placedBounds.x&&y===placedBounds.y)return
  placedBounds=savedPosition={x,y}
  try{fs.writeFileSync(positionFile,JSON.stringify(savedPosition))}catch(error){console.warn('Could not save Skydive position',error.message)}
}
function toggle(target=null,withScreen=false,typed='',speed=1){
  if(quitting||!overlay||overlay.isDestroyed()||(!typed&&Date.now()-last<350))return
  if(typed&&(phase==='listening'||phase==='busy'))throw Error('Finish or stop the current Skydive request first.')
  last=Date.now()
  if(phase==='listening')return overlay.webContents.send('sky-stop')
  if(phase==='busy')return close()
  dictation=target
  prefs.speed=[0.5,1,2,4].includes(speed)?speed:1
  vision.setSpeed?.(prefs.speed)
  vision.clear()
  const display=screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  selectedDisplay=withScreen&&!target?display:null
  const bounds=overlay.getBounds()
  const area=(savedPosition?screen.getDisplayMatching({...bounds,x:savedPosition.x,y:savedPosition.y}):display).workArea
  const x=savedPosition?.x??Math.round(area.x+(area.width-bounds.width)/2)
  const y=savedPosition?.y??(area.y+area.height-bounds.height-10)
  placedBounds=null
  overlay.setPosition(Math.max(area.x,Math.min(x,area.x+area.width-bounds.width)),
    Math.max(area.y,Math.min(y,area.y+area.height-bounds.height)))
  placedBounds=overlay.getBounds()
  overlay.showInactive()
  if(typed){startAnswer(null,typed);return true}
  show('listening',selectedDisplay?'Listening + screen':'Listening')
}
exports.toggle=toggle
exports.isBusy=()=>phase==='busy'
app.on('will-quit',()=>{
  quitting=true
  cancelTurn()
  try{speech?.stop()}catch{}
  try{fs.rmSync(historyFile,{force:true})}catch{}
})

async function findPython(){
  if(!process.env.SKY_MODEL&&fs.existsSync(path.join(modelDir,'model.bin')))process.env.SKY_MODEL=modelDir
  if(fs.existsSync(PYTHON)){process.env.SKY_PYTHON=PYTHON;return}
  // Windows can expose a working py launcher alongside a Store-only python alias.
  const exe=await new Promise(resolve=>require('child_process').execFile('py.exe',['-I','-c','import sys;print(sys.executable)'],
    {windowsHide:true,timeout:2500,env:{...process.env,PYTHONIOENCODING:'utf-8'}},(err,out)=>resolve(err?'':out.trim())))
  if(path.isAbsolute(exe)&&fs.existsSync(exe))process.env.SKY_PYTHON=exe
}
function pyExe(){return process.env.SKY_PYTHON||'python'}
function handleLine(line){
  const text=String(line||'').trim()
  if(!text.startsWith('{'))return
  try{
    const msg=JSON.parse(text)
    if(msg&&msg.sky&&Number.isFinite(msg.sky.x)&&Number.isFinite(msg.sky.y)){
      vision.movePhysical(msg.sky.x,msg.sky.y,!!msg.sky.click)
    }
  }catch{}
}
function startWorker(){
  if(worker&&!worker.killed&&worker.exitCode===null)return worker
  if(worker)failWorker(worker,'Action worker stopped')
  const proc=spawn(pyExe(),['-u','-I',path.join(assets,'actions.py'),'--serve'],{cwd:home,windowsHide:true})
  worker=proc
  let pending=''
  proc.stdout.setEncoding('utf8').on('data',chunk=>{
    if(worker!==proc||!workerPending.size)return
    pending+=chunk
    let index
    while((index=pending.indexOf('\n'))>=0){
      const line=pending.slice(0,index)
      pending=pending.slice(index+1)
      if(!line.trim())continue
      handleLine(line)
      let msg=null
      try{msg=JSON.parse(line)}catch{}
      if(msg&&msg.id!=null&&workerPending.has(msg.id)){
        const job=workerPending.get(msg.id)
        workerPending.delete(msg.id)
        clearTimeout(job.timer)
        job.resolve(msg.result)
      }
    }
  })
  let err=''
  proc.stderr.setEncoding('utf8').on('data',chunk=>{err+=chunk;if(err.length>3000)err=err.slice(-3000)})
  proc.on('error',error=>failWorker(proc,error.message||'Worker error'))
  proc.on('close',code=>failWorker(proc,err.trim().split(/\r?\n/).pop()||('Action worker stopped ('+code+')')))
  for(const stream of [proc.stdin,proc.stdout,proc.stderr])stream.on('error',error=>failWorker(proc,error.message))
  return proc
}

function failWorker(proc,message){
  if(worker!==proc)return
  if(/ModuleNotFoundError|Python was not found|spawn .* ENOENT/.test(message))message='Skydive needs its Windows runtime. Run installer/setup-skydive.ps1 and restart Zodex.'
  worker=null
  if(!proc.killed&&proc.exitCode===null)try{proc.kill()}catch{}
  for(const [id,job] of workerPending){clearTimeout(job.timer);job.resolve({ok:false,message:String(message||'Action worker failed')})}
  workerPending.clear()
}

function runPython(action){
  return new Promise(resolve=>{
    let proc
    try{proc=startWorker()}catch(error){return resolve({ok:false,message:error.message})}
    const id=++workerSeq
    const timeoutMs=action.name==='message'?95000:60000+(action.name==='type'?String(action.text||'').length*40:0)
    const timer=setTimeout(()=>{
      if(!workerPending.has(id))return
      failWorker(proc,'Action timed out')
    },timeoutMs)
    workerPending.set(id,{resolve,timer})
    try{
      proc.stdin.write(JSON.stringify({id,action,speed:prefs.speed})+'\n',error=>{
        if(error&&workerPending.has(id))failWorker(proc,error.message)
      })
    }catch(error){failWorker(proc,error.message)}
  })
}

function pointToPhysical(display,point){
  if(!Array.isArray(point)||point.length!==2)return null
  const px=Number(point[0]),py=Number(point[1])
  if(!Number.isFinite(px)||!Number.isFinite(py)||px<0||py<0||px>1000||py>1000)return null
  const current=display&&screen.getAllDisplays().find(d=>d.id===display.id)
  if(!current||JSON.stringify(current.bounds)!==JSON.stringify(display.bounds))return null
  const b=current.bounds
  const dip={x:b.x+Math.round(px*(b.width-1)/1000),y:b.y+Math.round(py*(b.height-1)/1000)}
  try{const p=screen.dipToScreenPoint(dip);if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))return p}catch{}
  return vision.dipToPhysical(dip)
}

function remember(text,parsed){
  history.push({role:'user',content:String(text)})
  history.push({role:'assistant',content:JSON.stringify({reply:parsed.reply||'',actions:Array.isArray(parsed.actions)?parsed.actions:[]})})
  while(history.length>40)history.splice(0,2)
  try{fs.writeFileSync(historyFile,JSON.stringify({messages:history,updated:Date.now()}))}catch{}
}

function actionSummary(action){
  const detail=action.app||action.friend||action.target||action.query||action.command||action.path||action.url||''
  return action.name+(detail?'('+String(detail).slice(0,60)+')':'')
}

function filterActions(actions,text){
  const t=String(text||'')
  const asksClose=/\b(close|closed|shut|quit|exit|kill|terminate)\b|закр|закро|закры|заверш|выключ|закрой/i.test(t)
  const asksMinimize=/\b(minimize|minimise|hide)\b|сверн|минимиз/i.test(t)
  const asksMaximize=/\b(maximize|maximise|fullscreen|full screen|expand)\b|разверн|максимиз/i.test(t)
  return actions.filter(action=>{
    const name=String(action.name||'').toLowerCase()
    if(name==='close'&&!asksClose)return false
    if(name==='minimize'&&!asksMinimize)return false
    if(name==='maximize'&&!asksMaximize)return false
    return true
  })
}

function visualQuestion(text){
  if(/(?:regarde|lis|décris|decris|analyse|vois|affich[eé]|qu['’]est.ce|il y a|montre).{0,65}(?:[ée]cran|fen[êe]tre|bureau|message d['’]erreur)|que vois.tu|tu vois quoi/i.test(text))return true
  if(/\b(?:what|which|where)\b.*\b(?:screen|monitor|desktop|window|visible|open right now|looking at)\b|\b(?:can you see|what do you see|what's open|what is open|what am i doing)\b/i.test(text))return true
  return /\b(?:look at|check|read|describe|inspect|analyze|see) (?:my |the |this |your )?(?:screen|display|monitor|desktop|open window|error message|popup)|\b(?:what (?:do|can) you see|what am i looking at|what(?:'s| is) visible|read (?:this|that) (?:window|dialog|error)|look at (?:this|that) (?:window|dialog|error))\b/i.test(text)
}
function noScreen(text){
  if(/(?:\bpas\b|\bsans\b|\bjamais\b|ne pas).{0,45}(?:captur|regard|voir|partag|envoy|utilis).{0,35}(?:[ée]cran|capture|image)|(?:ne |n['’])(?:regarde|capture|partage|envoie|utilise) (?:surtout )?(?:pas|jamais).{0,35}(?:[ée]cran|capture|image)|sans (?:mon |l['’]|la )?(?:[ée]cran|capture)/i.test(text))return true
  return /\b(?:don't|do not|never|stop|without|dont)\b.{0,50}\b(?:screen|monitor|display|screenshot|capture|look|see)\b/i.test(text)
}

function extractMoveTarget(text){
  let t=String(text||'').trim().replace(/\s+/g,' ')
  let m=t.match(/(?:move|bring|put)\s+(?:the\s+|your\s+|my\s+|skydive(?:'s)?\s+)?(?:mouse|cursor|pointer)\s+(?:to|over|onto)\s+(.+)$/i)
  if(!m)m=t.match(/(?:перемести|передвинь|подвинь|двигай|наведи)\s+(?:мышь|мышку|курсор|указатель)?\s*(?:на|к|в)\s+(.+)$/i)
  if(!m)return ''
  let target=m[1].trim()
  target=target.replace(/[?!.]+$/,'').trim()
  target=target.replace(/^(?:(?:the|a|an)\s+)?(?:(?:visible|on[- ]screen)\s+)?(?:text|button|label|heading|title|words?|link|icon|option|tab|field|element|thing)(?:\s+(?:on|in)\s+(?:a\s+|the\s+)?screen)?\s+(?:that\s+)?(?:says?|reads?|reading|labeled|labelled|named|called|showing)\s+/i,'')
  target=target.replace(/^(?:on|in)\s+(?:a\s+|the\s+)?screen\s+(?:that\s+)?(?:says?|reads?)\s+/i,'')
  target=target.replace(/^(?:what\s+)?(?:it\s+)?(?:says?|reads?)\s+/i,'')
  target=target.replace(/[,;]?\s*(?:like\s+)?(?:the\s+)?text\s+(?:on\s+)?(?:the\s+)?screen.*$/i,'')
  target=target.replace(/[,;]?\s*(?:on|in)\s+(?:the\s+)?screen.*$/i,'')
  target=target.replace(/[,;]?\s*(?:на|по)\s+экране.*$/i,'')
  target=target.replace(/^["'«“”](.*)["'»“”]$/,'$1').trim()
  let prev=''
  while(prev!==target){
    prev=target
    target=target.replace(/\s+(?:question\s+mark|exclamation\s+(?:mark|point)|full\s+stop|period|comma|colon|semicolon|quote|unquote|in\s+quotes?|вопросительный\s+знак|вопросительный|точка|запятая|в\s+кавычках)$/i,'').trim()
  }
  return target
}

async function answer(bytes,typed='',signal){
  const turn=++generation
  let display=selectedDisplay
  let image
  let keepPointer=false
  show('busy','Working')
  if(!typed)timer=setTimeout(()=>show('busy','Transcribing'),1050)
  let failure=typed?'Skydive could not answer':'Transcription stopped. Check the microphone and Skydive speech model.'
  try{
    const started=Date.now()
    const text=typed||await speech.transcribe(bytes,prefs.language)
    if(app.commandLine.hasSwitch('use-fake-device-for-media-stream'))report('STT ms '+(Date.now()-started))
    if(turn!==generation)return
    if(!text||(!typed&&/^\[.*\]$/.test(text)))return show('answer','No speech detected')
    if(dictation){
      if(!dictation.isDestroyed())dictation.send('sky-transcript',text)
      return close()
    }
    if(noScreen(text))display=null
    const looking=visualQuestion(text)&&!/(?:^|\b(?:and|then|please|et|puis)\s+)(?:click|open|move|type|scroll|close|press|drag|launch|clique|tape|appuie|ouvre)\b/i.test(text)
    if(looking&&!display&&!noScreen(text))return show('answer','Enable the screenshot checkbox in Skydive so I can see your screen.')
    const earlyMoveTarget=looking?null:extractMoveTarget(text)
    if(earlyMoveTarget&&!/\b(click|double|right|type|press|open|close|scroll|drag|send|message|minimize|maximize)\b|нажми|клик|печатай|открой|закрой|напиши/i.test(text)){
      try{
        await vision.begin(()=>turn===generation)
        if(turn!==generation)return
        const moved=await runPython({name:'move_mouse',target:earlyMoveTarget})
        if(turn!==generation)return
        if(moved&&moved.ok){
          keepPointer=true
          await new Promise(resolve=>setTimeout(resolve,140))
          if(turn!==generation)return
          const where=String(moved.message||earlyMoveTarget).replace(/^Moved Skydive cursor to\s*/i,'')
          const reply='Moved the mouse to '+where+'.'
          report('turn "'+String(text).slice(0,120)+'" -> [move_mouse('+earlyMoveTarget+')]')
          remember(text,{reply,actions:[{name:'move_mouse',target:earlyMoveTarget}]})
          report('answer '+reply.slice(0,160))
          show('answer',reply)
          return
        }
        vision.clear()
      }catch{if(turn!==generation)return;vision.clear()}
    }
    if(display){
      failure='Could not capture screen'
      show('busy','Reading screen')
      overlay.hide()
      try{
        for(const delay of [90,240]){
          await new Promise(resolve=>setTimeout(resolve,delay))
          if(turn!==generation)return
          try{image=await vision.capture(display,path.join(home,'voice'));if(image)break}
          catch(error){
            report('capture '+String(error.message||error).replace(/[\r\n]+/g,' ').slice(0,350))
            if(delay===240)throw error
          }
        }
        if(!image)throw Error(failure)
      }
      finally{if(turn===generation)overlay.showInactive()}
      if(turn!==generation)return
    }
    failure='Skydive could not answer'
    show('busy',image?'Looking at screen':'Thinking')
    let result
    try{
      const context=image?history.filter(message=>message.role!=='assistant'||!/can(?:not|'t) see|no screenshot|unable to see|no screen access/i.test(message.content)):history
      result=await brain.ask({text,image,history:[...context],signal})
    }
    catch(error){
      if(turn===generation){
        report('provider '+String((error&&error.message)||error).replace(/sk-[A-Za-z0-9_-]+/g,'sk-***').slice(0,260))
        show('answer',(error&&error.friendly)||failure)
      }
      return
    }
    if(turn!==generation)return
    const parsed=brain.parse(result.raw)
    let rawActions=looking?[]:filterActions(parsed.actions,text)
    const moveTarget=looking?null:extractMoveTarget(text)
    if(moveTarget&&!rawActions.some(a=>a.name!=='move_mouse'&&a.name!=='wait')){
      rawActions=[{name:'move_mouse',target:moveTarget}]
      if(!parsed.reply||/^ok[.!]?$/i.test(parsed.reply.trim()))parsed.reply='Moving the mouse there.'
    }
    failure='Cannot locate the target. Enable screen sharing and keep the target visible.'
    const actions=plan.prepareActions(rawActions,point=>image&&pointToPhysical(display,point))
    failure='Skydive could not complete the action.'
    report('turn "'+String(text).slice(0,120)+'" -> ['+actions.map(actionSummary).join(', ')+']')
    const hidden=actions.length>0
    if(hidden&&!overlay.isDestroyed())overlay.hide()
    if(actions.length)await vision.begin(()=>turn===generation)
    let reply=parsed.reply
    let failed=''
    let focusWindow=null,focusApp=null,previous=null,lastPoint=null
    for(const action of actions){
      if(previous&&previous!=='wait'&&action.name!=='wait')await new Promise(resolve=>setTimeout(resolve,180/(prefs.speed||1)))
      if(turn!==generation)return
      previous=action.name
      if(['click','double_click','right_click'].includes(action.name)&&!action.target&&action.x==null&&lastPoint)Object.assign(action,lastPoint)
      lastPoint=action.name==='move_mouse'&&action.x!=null?{x:action.x,y:action.y}:null
      if(['type','press','hotkey'].includes(action.name)){
        action.focusWindow=focusWindow
        action.focusApp=focusApp
      }else if(action.name!=='wait'){
        focusWindow=null
        focusApp=['open','focus'].includes(action.name)?action.app:null
      }
      show('busy',plan.actionLabel(action))
      let outcome
      if(action.name==='move_mouse'&&Array.isArray(action.point)&&display){
        const found=await vision.point(display,action.point,true,()=>turn===generation)
        if(turn!==generation)return
        outcome=found?{ok:true,message:'Moved mouse'}:await runPython(action)
      }else{
        outcome=await runPython(action)
      }
      if(turn!==generation)return
      if(!outcome||!outcome.ok){
        failed=(outcome&&outcome.message)||'Action failed'
        report('action '+actionSummary(action)+' -> fail '+String(failed).slice(0,140))
        break
      }
      report('action '+actionSummary(action)+' -> ok')
      if(outcome.focusWindow)focusWindow=outcome.focusWindow
      if(typeof outcome.reply==='string'&&outcome.reply.trim())reply=outcome.reply.trim()
    }
    if(turn!==generation)return
    if(failed){
      reply='Failed: '+failed
      remember(text,{reply,actions:[]})
    }else{
      if(!reply)reply='Done.'
      remember(text,{reply,actions:rawActions})
    }
    if(turn!==generation)return
    report('answer '+String(reply||failure).slice(0,160))
    if(hidden&&!overlay.isDestroyed())overlay.showInactive()
    show('answer',reply||failure)
  }catch(error){
    if(failure==='Could not capture screen')report('screen stage '+String(error.stack||error).split('\n').slice(0,2).join(' ').slice(0,450))
    if(turn===generation){overlay.showInactive();show('answer',failure)}
  }finally{if(turn===generation&&!keepPointer)vision.clear();if(image)fs.rm(image,{force:true,maxRetries:3},()=>{})}
}

app.whenReady().then(async()=>{
  require('electron').session.defaultSession.registerPreloadScript({type:'frame',filePath:path.join(assets,'chat.cjs')})
  const launchers=new WeakSet()
  function openSkydive(){
    const windows=BrowserWindow.getAllWindows().filter(win=>!win.isDestroyed()&&launchers.has(win.webContents)&&win.webContents.getURL().startsWith('app://'))
    const target=windows.find(win=>win.isFocused())||windows.find(win=>win.isVisible())||windows[0]
    if(!target)return
    if(phase==='busy'||phase==='listening')return toggle()
    if(target.isMinimized())target.restore()
    target.show()
    target.focus()
    target.webContents.send('sky-open')
  }
  const shortcuts=require(path.join(assets,'bindings.cjs'))(globalShortcut,path.join(home,'shortcuts.json'),{voice:openSkydive})
  ipcMain.handle('sky-control',async(event,action,data)=>{
    if(event.senderFrame!==event.sender.mainFrame||!event.senderFrame.url.startsWith('app://'))return
    if(['dictate','ask','devices','type'].includes(action))await ensureOverlay()
    if(action==='type'){
      const text=typeof data?.text==='string'?data.text.trim():''
      if(!text||text.length>8000)throw Error('Enter a command of up to 8000 characters.')
      return toggle(null,data.screen===true,text,data.speed)
    }
    if(action==='dictate')return toggle(event.sender)
    if(action==='open-ready'){launchers.add(event.sender);return}
    if(action==='ask')return toggle(null,data?.screen===true,'',data?.speed)
    if(action==='prefs')return prefs
    if(action==='shortcuts')return shortcuts(data)
    if(action==='devices')return overlay.webContents.executeJavaScript('listMicrophones()',true)
    if(action==='save'&&typeof data?.deviceId==='string'&&['auto','ru','en'].includes(data.language)){
      prefs={deviceId:data.deviceId,label:typeof data?.label==='string'?data.label:'',language:data.language}
      fs.writeFileSync(settingsFile,JSON.stringify(prefs))
      return true
    }
  })
  ipcMain.on('sky-action',(event,action,data)=>{
    if(event.sender!==overlay?.webContents)return
    if(action==='close')close()
    if(action==='mic'&&typeof data?.deviceId==='string'){
      prefs={deviceId:data.deviceId,label:typeof data?.label==='string'?data.label:'',language:prefs.language||'auto'}
      fs.writeFileSync(settingsFile,JSON.stringify(prefs))
      return
    }
    if(phase!=='listening')return
    if(action==='audio')startAnswer(data)
    if(action==='error')show('answer',data)
  })
  let loading
  function ensureOverlay(){
    if(!loading){
      const pending=loading=createOverlay().catch(error=>{
        if(loading===pending){
          loading=null
          if(overlay&&!overlay.isDestroyed())overlay.destroy()
        }
        throw error
      })
    }
    return loading
  }
  async function createOverlay(){
    await findPython()
    if(quitting)throw Error('Skydive is shutting down')
    vision=require(path.join(assets,'vision.cjs'))
    brain=require('./brain.cjs')
    plan=require(path.join(assets,'plan.cjs'))
    speech=require(path.join(assets,'speech.cjs'))
    try{app.setAccessibilitySupportEnabled(true)}catch{}
    fs.mkdirSync(path.join(home,'voice'),{recursive:true})
    overlay=new BrowserWindow({width:440,height:170,transparent:true,frame:false,movable:true,show:false,focusable:false,resizable:false,skipTaskbar:true,alwaysOnTop:true,hasShadow:false,webPreferences:{preload:path.join(assets,'preload.cjs'),partition:'persist:skydive',sandbox:true,contextIsolation:true}})
    const win=overlay,contents=win.webContents
    win.once('closed',()=>{
      if(overlay!==win)return
      overlay=loading=placedBounds=null
      cancelTurn()
    })
    contents.once('render-process-gone',()=>{if(!win.isDestroyed())win.destroy()})
    overlay.on('moved',rememberPosition)
    overlay.on('hide',rememberPosition)
    overlay.setAlwaysOnTop(true,'floating')
    overlay.webContents.on('will-navigate',event=>event.preventDefault())
    overlay.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    const isolated=overlay.webContents.session
    isolated.setPermissionCheckHandler((sender,permission,origin,details)=>sender===contents&&permission==='media'&&details.mediaType!=='video')
    isolated.setPermissionRequestHandler((sender,permission,done,details)=>done(sender===contents&&permission==='media'&&!details.mediaTypes?.includes('video')))
    await overlay.loadFile(path.join(assets,'index.html'))
    if(overlay!==win||quitting)throw Error('Skydive overlay closed')

    if(!fs.existsSync(settingsFile)&&!app.commandLine.hasSwitch('use-fake-device-for-media-stream')){
      const usb=await overlay.webContents.executeJavaScript('findUsbInput()').catch(()=>null)
      if(overlay!==win||quitting)throw Error('Skydive overlay closed')
      if(usb){
        prefs={deviceId:usb.deviceId,label:usb.label,language:prefs.language||'auto'}
        fs.writeFileSync(settingsFile,JSON.stringify(prefs))
        report('Default mic: '+usb.label)
      }else prefs.preferUsb=true
    }
  }
  if(app.commandLine.hasSwitch('use-fake-device-for-media-stream'))await ensureOverlay()
}).catch(error=>report('Overlay setup failed '+error.name))
