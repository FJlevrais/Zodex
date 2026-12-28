const {desktopCapturer,screen,BrowserWindow}=require('electron')
const fs=require('fs'),os=require('os'),path=require('path')
const {spawn}=require('child_process')
let marker=null,position=null,glide=null,activeCheck=null,topTimer=null
const cursorFile=path.join(os.homedir(),'.zodex-sky','sky-cursor.json')

function physicalToDip(point){
  try{
    if(typeof screen.screenToDipPoint==='function'){
      const dip=screen.screenToDipPoint(point)
      if(dip&&Number.isFinite(dip.x)&&Number.isFinite(dip.y))return dip
    }
  }catch{}
  const displays=screen.getAllDisplays()
  for(const d of displays){
    const sf=d.scaleFactor||1
    const px0=d.bounds.x*sf,py0=d.bounds.y*sf,pw=d.bounds.width*sf,ph=d.bounds.height*sf
    if(point.x>=px0-2&&point.x<=px0+pw+2&&point.y>=py0-2&&point.y<=py0+ph+2){
      return {x:d.bounds.x+(point.x-px0)/sf,y:d.bounds.y+(point.y-py0)/sf}
    }
  }
  const d=screen.getPrimaryDisplay(),sf=d.scaleFactor||1
  return {x:d.bounds.x+(point.x-d.bounds.x*sf)/sf,y:d.bounds.y+(point.y-d.bounds.y*sf)/sf}
}

function dipToPhysical(point){
  try{
    if(typeof screen.dipToScreenPoint==='function'){
      const p=screen.dipToScreenPoint(point)
      if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))return p
    }
  }catch{}
  const displays=screen.getAllDisplays()
  for(const d of displays){
    if(point.x>=d.bounds.x&&point.x<=d.bounds.x+d.bounds.width&&point.y>=d.bounds.y&&point.y<=d.bounds.y+d.bounds.height){
      const sf=d.scaleFactor||1
      return {x:d.bounds.x*sf+(point.x-d.bounds.x)*sf,y:d.bounds.y*sf+(point.y-d.bounds.y)*sf}
    }
  }
  const d=screen.getPrimaryDisplay(),sf=d.scaleFactor||1
  return {x:point.x*sf,y:point.y*sf}
}

function storedPosition(){
  try{
    const data=JSON.parse(fs.readFileSync(cursorFile,'utf8'))
    if(Number.isFinite(data.x)&&Number.isFinite(data.y)){
      const dip=physicalToDip({x:data.x,y:data.y})
      const onScreen=screen.getAllDisplays().some(d=>dip.x>=d.bounds.x&&dip.x<d.bounds.x+d.bounds.width&&dip.y>=d.bounds.y&&dip.y<d.bounds.y+d.bounds.height)
      if(onScreen)return dip
    }
  }catch{}
  const area=screen.getPrimaryDisplay().workArea
  return {x:area.x+Math.round(area.width*0.5),y:area.y+Math.round(area.height*0.55)}
}

function savePosition(){
  if(!position)return
  try{
    const physical=dipToPhysical(position)
    fs.mkdirSync(path.dirname(cursorFile),{recursive:true})
    fs.writeFileSync(cursorFile,JSON.stringify({x:Math.round(physical.x),y:Math.round(physical.y)}))
  }catch{}
}

function clear(){
  clearInterval(glide)
  glide=null;activeCheck=null
  if(marker&&!marker.isDestroyed())marker.hide()
}

async function capture(display,folder){
  fs.mkdirSync(folder,{recursive:true})
  const displays=screen.getAllDisplays()
  const current=displays.find(d=>d.id===display?.id)
  if(!current)throw Error('The selected display is no longer connected')
  let captureError=null
  try{
    const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1600,height:1200}})
    const source=sources.find(item=>String(item.display_id)===String(current.id))||(displays.length===1&&sources.length===1?sources[0]:null)
    if(source&&!source.thumbnail.isEmpty()){
      const file=path.join(folder,`sky-${require('crypto').randomUUID()}.jpg`)
      const bytes=source.thumbnail.toJPEG(90)
      if(!bytes.length)throw Error('Electron returned an empty screenshot')
      fs.writeFileSync(file,bytes,{flag:'wx'})
      return file
    }
    captureError='desktopCapturer sources='+sources.length+(source?' thumbnail empty':' no match')
  }catch(error){captureError=String(error&&error.message||error)}
  // Fallback: grab the screen with Pillow (works even when Electron's capturer returns nothing).
  const py=process.env.SKY_PYTHON||path.join(process.env.LOCALAPPDATA||'','Programs','Python','Python312','python.exe')
  const file=path.join(folder,`sky-${require('crypto').randomUUID()}.jpg`)
  // No BrowserWindow is available for dipToScreenRect during overlay capture.
  // The primary monitor needs no conversion. For secondary displays sample
  // an interior point to avoid rounding onto an adjacent monitor at the edge.
  const region=[]
  if(current.id!==screen.getPrimaryDisplay().id){
    const {x,y,width,height}=current.bounds,s=current.scaleFactor||1
    const center=screen.dipToScreenPoint({x:x+Math.floor(width/2),y:y+Math.floor(height/2)})
    const left=center.x-Math.round(Math.floor(width/2)*s),top=center.y-Math.round(Math.floor(height/2)*s)
    region.push(left,top,left+Math.round(width*s),top+Math.round(height*s))
  }
  const code="import sys\nfrom PIL import ImageGrab\nbox=tuple(map(int,sys.argv[2:])) or None\nimg=ImageGrab.grab(bbox=box,all_screens=bool(box))\nimg.convert('RGB').save(sys.argv[1],'JPEG',quality=90)"
  try{await new Promise((resolve,reject)=>{
    let proc
    try{proc=spawn(fs.existsSync(py)?py:'python',['-I','-c',code,file,...region.map(String)],{windowsHide:true,timeout:10000})}catch(error){return reject(error)}
    let errText=''
    proc.stderr.setEncoding('utf8').on('data',chunk=>{errText+=chunk;if(errText.length>2000)errText=errText.slice(-2000)})
    proc.on('error',error=>reject(new Error('Screen capture failed: '+error.message)))
    proc.on('close',codeExit=>{
      if(codeExit===0&&fs.existsSync(file))return resolve()
      const tail=errText.trim().split(/\r?\n/).pop()
      reject(new Error('Screen capture failed: '+(tail||captureError||('Pillow exit '+codeExit))))
    })
  })
    if(!fs.statSync(file).size)throw Error('Pillow returned an empty screenshot')
  }catch(error){
    fs.rm(file,{force:true},()=>{})
    throw Error(`${captureError}; ${error.message}`)
  }
  return file
}

function moveRequested(text){
  return /^(?:please |can you |could you )?move (?:my |the )?(?:mouse|cursor|pointer) (?:to|over|onto) /i.test(text.trim())||/^(?:\u043f\u0435\u0440\u0435\u0434\u0432\u0438\u043d\u044c|\u0434\u0432\u0438\u0433\u0430\u0439|\u043f\u0435\u0440\u0435\u043c\u0435\u0441\u0442\u0438) (?:\u043a\u0443\u0440\u0441\u043e\u0440|\u043c\u044b\u0448\u044c|\u043c\u044b\u0448\u043a\u0443) /iu.test(text.trim())
}

function place(){
  if(!marker||marker.isDestroyed()||!position)return
  // Keep the marker outside the pixel Windows hit-tests for the click.
  marker.setPosition(Math.round(position.x)+1,Math.round(position.y)+1)
  if(!marker.isVisible())marker.showInactive()
  try{marker.setAlwaysOnTop(true,'screen-saver');marker.moveTop()}catch{}
}

function pulse(){
  if(!marker||marker.isDestroyed())return
  marker.webContents.executeJavaScript('window.pulse&&window.pulse()',true).catch(()=>{})
}

async function createPointer(active=()=>true){
  if(marker&&!marker.isDestroyed()){activeCheck=active;return marker}
  activeCheck=active
  position=position||storedPosition()
  const window=marker=new BrowserWindow({width:32,height:32,show:false,focusable:false,transparent:true,frame:false,hasShadow:false,skipTaskbar:true,alwaysOnTop:true,webPreferences:{sandbox:true}})
  window.setIgnoreMouseEvents(true)
  window.setAlwaysOnTop(true,'screen-saver')
  await window.loadFile(path.join(__dirname,'pointer.html'))
  if(window.isDestroyed())return null
  if(!topTimer)topTimer=setInterval(()=>{
    if(!marker||marker.isDestroyed()||!marker.isVisible())return
    try{place()}catch{}
  },250)
  if(activeCheck&&!activeCheck())return window
  place()
  return window
}

let speed=1
function setSpeed(value){speed=value}
function animateTo(x,y,click){
  if(!marker||marker.isDestroyed())return
  const start=position||{x,y}
  const target={x,y}
  clearInterval(glide)
  const began=Date.now()
  const duration=80/speed
  const step=()=>{
    if(!marker||marker.isDestroyed())return clearInterval(glide)
    if(activeCheck&&!activeCheck())return clear()
    const amount=1-Math.pow(1-Math.min(1,(Date.now()-began)/duration),3)
    position={x:start.x+(target.x-start.x)*amount,y:start.y+(target.y-start.y)*amount}
    place()
    if(amount>=1){
      clearInterval(glide);glide=null
      position=target
      place()
      savePosition()
      if(click)pulse()
    }
  }
  step()
  if(amountNotFinished(start,target))glide=setInterval(step,10)
}

function amountNotFinished(start,target){
  return Math.abs(target.x-start.x)>0.5||Math.abs(target.y-start.y)>0.5
}

// Show Skydive's own cursor without touching the user's physical mouse.
async function begin(active=()=>true){
  activeCheck=active
  const win=await createPointer(active)
  if(!win||win.isDestroyed()||!active())return false
  place()
  return true
}

// Move Skydive's own cursor to a DIP screen point and optionally click-pulse there.
function moveTo(x,y,click=false){
  if(!Number.isFinite(x)||!Number.isFinite(y))return false
  if(!marker||marker.isDestroyed()){
    createPointer(activeCheck||(()=>true)).then(win=>{if(win)animateTo(x,y,click)}).catch(()=>{})
    return true
  }
  animateTo(x,y,click)
  return true
}

// Called from actions.py's sky events: coordinates are physical screen pixels.
function movePhysical(x,y,click=false){
  if(!Number.isFinite(x)||!Number.isFinite(y))return false
  const dip=physicalToDip({x,y})
  return moveTo(dip.x,dip.y,click)
}

async function point(display,coords,move,active){
  if(!Array.isArray(coords)||coords.length!==2||!coords.every(value=>Number.isFinite(value)&&value>=0&&value<=1000))return false
  const current=screen.getAllDisplays().find(item=>item.id===display.id)
  if(!current||JSON.stringify(current.bounds)!==JSON.stringify(display.bounds))return false
  const bounds=display.bounds
  const target={x:bounds.x+Math.round(coords[0]*(bounds.width-1)/1000),y:bounds.y+Math.round(coords[1]*(bounds.height-1)/1000)}
  if(!active())return false
  if(!marker||marker.isDestroyed()){
    activeCheck=active
    await createPointer(active)
  }
  if(!active()||!marker||marker.isDestroyed())return false
  moveTo(target.x,target.y,false)
  if(move)await new Promise(resolve=>setTimeout(resolve,110/speed))
  return true
}

module.exports={setSpeed,clear,capture,moveRequested,point,begin,moveTo,movePhysical,physicalToDip,dipToPhysical}
