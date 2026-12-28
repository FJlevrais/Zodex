const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const https = require('node:https');
const {once} = require('node:events');
const {createSync} = require('../app/.vite/build/mobile.cjs');

test('mobile transport bounds transfers, recovers capacity and closes pending TLS',
  {skip:process.platform!=='win32',timeout:30000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zodex-transport-'));
  const host='127.0.0.1';
  let port, token, ready, release, count=0;
  const entered=new Promise(resolve=>ready=resolve);
  const gate=new Promise(resolve=>release=resolve);
  const sync=createSync({dir,funnel:async p=>{
    port=p;
    return {hostname:'test.ts.net',close(){}};
  },browser:async()=>{
    if(++count===4) ready();
    await gate;
    return {tabs:[]};
  }});
  t.after(()=>{ release(); sync.stop(); fs.rmSync(dir,{recursive:true,force:true}); });
  await sync.local('enable',{host:'internet',name:'Transport'});
  function post(route,body='{}',headers={}) {
    return new Promise((resolve,reject)=>{
      const req=https.request({host,port,path:route,method:'POST',agent:false,rejectUnauthorized:false,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers}},res=>{
        let text='';
        res.on('error',reject).on('data',chunk=>text+=chunk).on('end',()=>resolve({status:res.statusCode,text}));
      });
      req.on('error',reject);
      if(body===null) req.flushHeaders();
      else req.end(body);
    });
  }
  const code=(await sync.local('invite')).split('/').pop();
  token=JSON.parse((await post('/pair',JSON.stringify({code}))).text).token;
  const [device]=(await sync.local('status')).devices;
  await sync.local('browser',{id:device.id,enabled:true});
  assert.equal((await post('/attach',null,{'Content-Length':5600001})).status,413);
  assert.equal((await post('/list','x'.repeat(100001),{'Transfer-Encoding':'chunked'})).status,413);
  assert.equal((await post('/list','{')).status,400);
  const transfers=Promise.all(Array.from({length:4},()=>post('/browser')));
  await entered;
  const busy=await post('/browser');
  assert.equal(busy.status,503);
  assert.ok(JSON.parse(busy.text).error);
  assert.equal((await post('/list')).status,200);
  release();
  for(const reply of await transfers) assert.equal(reply.status,200);
  assert.equal((await post('/browser')).status,200);

  const raw=net.connect(port,host);
  t.after(()=>raw.destroy());
  await once(raw,'connect');
  const closed=once(raw,'close',{signal:AbortSignal.timeout(2000)});
  sync.stop();
  await closed;
});
