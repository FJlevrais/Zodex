'use strict';
// Standalone Windows benchmark: node tests/mobile-soak.cjs [poll cycles]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const https = require('node:https');
const {once} = require('node:events');
const {setTimeout: wait} = require('node:timers/promises');
const {createSync} = require('../app/.vite/build/mobile.cjs');

const host = '127.0.0.1';
const cycles = Number(process.argv[2] ?? 14);
const period = 4500;
const reply = text => `Response to ${text}\n` + 'Synthetic project notes. '.repeat(80);

async function freePort() {
  const probe = net.createServer().listen(0, host);
  await once(probe, 'listening');
  const {port} = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

function stats(samples) {
  samples.sort((a,b) => a-b);
  const percentile = p => +samples[Math.ceil(samples.length*p)-1].toFixed(1);
  return {count:samples.length, p50:percentile(.5), p95:percentile(.95), max:percentile(1)};
}

async function main() {
  assert.equal(process.platform, 'win32', 'Windows DPAPI required');
  assert.ok(Number.isInteger(cycles) && cycles >= 2 && cycles <= 19200, 'Expected 2–19200 cycles');
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zodex-soak-'));
  const devices = [], history = new Map(), timings = {}, statuses = {};
  let sync, pin, active = 0, peak = 0, calls = 0;
  const options = {dir, hosts:()=>[host], listenPort:port,
    settings:()=>({model:'fixture',enabledModels:'fixture'}),
    funnel:()=>assert.fail('Unexpected tunnel'), task:()=>assert.fail('Unexpected build'),
    async answer(messages) {
      calls++;
      peak = Math.max(peak, ++active);
      try {
        await wait(900);
        return reply(messages.at(-1).content);
      } finally { active--; }
    }};

  async function post(device, action, body={}, expected=200) {
    const start = performance.now();
    const req = https.request({host,port,path:'/'+action,method:'POST',agent:device.agent,
      signal:AbortSignal.timeout(15000),rejectUnauthorized:false,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+(device.token || '')}});
    const response = once(req,'response');
    req.end(JSON.stringify(body));
    const [res] = await response;
    assert.equal(res.socket.getPeerCertificate().fingerprint256.replaceAll(':','').toLowerCase(),pin);
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString());
    const status = res.statusCode;
    statuses[status] = (statuses[status] || 0)+1;
    assert.ok([].concat(expected).includes(status), `${action}: unexpected HTTP ${status}`);
    if (status===200) (timings[action] ??= []).push(performance.now()-start);
    return {status,data};
  }

  function check(chat) {
    assert.deepEqual(chat.messages.map(({role,content})=>({role,content})),history.get(chat.id));
  }
  async function send(device, text, id, burst=false) {
    const revision = id ? history.get(id).length : 0;
    const {status,data} = await post(device,'send',{id,text,revision},burst?[200,429]:200);
    if (status===429) return;
    if (id) assert.equal(data.id,id);
    else {
      assert.ok(data.id && !history.has(data.id));
      history.set(data.id,[]);
    }
    history.get(data.id).push({role:'user',content:text},{role:'assistant',content:reply(text)});
    check(data);
    return data.id;
  }
  async function refresh(device, id) {
    const {data} = await post(device,'list');
    const summary = data.chats.find(c=>c.id===id);
    assert.equal(summary?.revision,history.get(id).length);
    if (device.id!==id || device.revision!==summary.revision) {
      const chat = (await post(device,'chat',{id})).data;
      assert.equal(chat.id,id);
      check(chat);
      device.id=id;
      device.revision=summary.revision;
    }
  }

  try {
    sync = createSync(options);
    await sync.local('enable',{name:'Soak fixture',host});
    for (let i=0;i<4;i++) {
      const device = {agent:new https.Agent({keepAlive:true,maxCachedSessions:0})};
      devices.push(device);
      const [,address,fingerprint,code] = new URL(await sync.local('invite')).pathname.split('/');
      assert.equal(address,host);
      pin = fingerprint;
      device.token = (await post(device,'pair',{code,name:`Phone ${i}`})).data.token;
      assert.ok(device.token);
    }
    assert.equal(new Set(devices.map(d=>d.token)).size,4);
    for (let i=0;i<100;i++) await sync.local('copy',{title:`Reference ${i}`,messages:[
      {role:'user',content:`Question ${i}`},{role:'assistant',content:reply(String(i))}]});

    const start = performance.now();
    const burst = await Promise.all(devices.map((d,i)=>send(d,`Opening ${i}`,undefined,true)));
    assert.equal(statuses[429],1);
    assert.equal(peak,3);
    let id = burst.find(Boolean);
    await post(devices[0],'send',{id,text:'Outdated',revision:0},409);
    let overruns=0;
    const pollStart = performance.now();
    for (let i=0;i<cycles;i++) {
      const deadline = pollStart+(i+1)*period;
      const writer = devices[i%devices.length];
      const readers = devices.filter(d=>d!==writer);
      const next = send(writer,`Follow-up ${i}`,i%40===39 ? undefined : id);
      const [updated] = await Promise.all([next,...readers.map(d=>refresh(d,id))]);
      id=updated;
      writer.id=id;
      writer.revision=history.get(id).length;
      await refresh(writer,id);
      const left = deadline-performance.now();
      if (left<0) overruns++;
      else await wait(left);
    }
    const elapsed = performance.now()-start;
    assert.equal(calls,cycles+3);
    assert.equal(sync.busy(),false);
    sync.stop();
    for (const device of devices) device.agent.destroy();
    sync=createSync(options);
    await sync.ready;
    await Promise.all(devices.map(async device=>{
      device.id=undefined;
      await refresh(device,id);
    }));
    for (const key of history.keys()) {
      const chat = await sync.local('chat',{id:key});
      assert.equal(chat.id,key);
      check(chat);
    }
    console.log(JSON.stringify({node:process.version,os:os.release(),cycles,loadSeconds:+(elapsed/1000).toFixed(2),
      peak,calls,overruns,statuses,ms:Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,stats(v)]))},null,2));
    assert.equal(overruns,0,'Missed poll deadlines');
  } finally {
    sync?.stop();
    for (const device of devices) device.agent.destroy();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
