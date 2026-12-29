// Local, ephemeral diagnostics only: never retain prompts, summaries or API keys
// in public state, and never change the selected provider/model or its catalog.
const http = require('node:http');
const https = require('node:https');
const {randomUUID} = require('node:crypto');

function create({now = Date.now, lookupMs = 5000, cacheMs = 60000} = {}) {
  const jobs = new Map(), catalogs = new Map(), rejected = new Map();
  const keyOf = p => JSON.stringify([p.id,p.baseUrl,p.apiKey,p.userAgent]);
  const terminal = stage => ['completed','failed','cancelled'].includes(stage);
  function prune() {
    for (const [id,job] of jobs) if (terminal(job.stage) && now()-job.updatedAt>60000) jobs.delete(id);
    for (const [key,item] of catalogs) if (!item.pending && now()-item.checkedAt>cacheMs*3) catalogs.delete(key);
    for (const [key,item] of rejected) if (now()-item.checkedAt>cacheMs) rejected.delete(key);
  }
  function begin(threadId, model, originalBytes, inputBytes) {
    prune();
    const id=randomUUID(), job={id,threadId:String(threadId||'').slice(0,128),model:String(model||'').slice(0,512),selectedModel:String(model||'').slice(0,512),
      stage:'preparing',startedAt:now(),updatedAt:now(),attempt:0,originalBytes,inputBytes};
    jobs.set(id,job);
    return {
      update(stage, details = {}) {
        if (terminal(job.stage)) return;
        job.stage=stage; job.updatedAt=now();
        for (const field of ['attempt','model','summaryChars','totalMs']) if (details[field]!=null) job[field]=details[field];
        if (terminal(stage)) job.cancel=null;
      },
      onCancel(fn) { if (!terminal(job.stage)) job.cancel=fn; },
      id
    };
  }
  function cancel(id) {
    const job=jobs.get(id);
    if (!job || terminal(job.stage) || !job.cancel) return false;
    job.cancel(); return true;
  }
  function snapshot() {
    prune();
    return [...jobs.values()].slice(-32).map(({cancel,...job})=>({...job}));
  }
  function lookup(provider) {
    return new Promise(resolve=>{
      let request, reply, settled=false;
      const finish = (status,models=[]) => {
        if (settled) return; settled=true; clearTimeout(timer);
        reply?.destroy();request?.destroy();resolve({status,models,checkedAt:now()});
      };
      const timer=setTimeout(()=>finish('unknown'),lookupMs);timer.unref?.();
      try {
        const url=new URL(provider.baseUrl.replace(/\/+$/,'')+'/models');
        if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return finish('unknown');
        const headers={accept:'application/json','user-agent':provider.userAgent||'Zodex'};
        if (provider.apiKey) headers.authorization='Bearer '+provider.apiKey;
        request=(url.protocol==='https:'?https:http).get(url,{headers},response=>{
          reply=response;
          const status=response.statusCode;
          if (status!==200) return finish(status===401||status===403?'auth-error':status===429?'rate-limited':'unknown');
          let text='';response.setEncoding('utf8');
          response.on('data',chunk=>{text+=chunk;if(text.length>1024*1024)finish('unknown')});
          response.once('error',()=>finish('unknown'));response.once('aborted',()=>finish('unknown'));
          response.once('end',()=>{
            if (settled) return;
            try {
              const data=JSON.parse(text),rows=Array.isArray(data)?data:(data?.data||data?.models);
              if (!Array.isArray(rows)) return finish('unknown');
              const ids=[...new Set(rows.map(item=>typeof item==='string'?item:item?.id||item?.name||item?.model)
                .filter(id=>typeof id==='string'&&/^[^\s\x00-\x1f]{1,512}$/.test(id)))];
              finish(ids.length?'listed':'unknown',ids.slice(0,2000));
            } catch { finish('unknown'); }
          });
        });
        request.once('error',()=>finish('unknown'));
      } catch { finish('unknown'); }
    });
  }
  async function availability(provider, model, refresh=false) {
    prune();const key=keyOf(provider);let item=catalogs.get(key);
    const age=item?now()-item.checkedAt:Infinity;
    if (!item || (!item.pending && (age>=cacheMs || refresh&&age>=5000))) {
      item={checkedAt:now()};catalogs.set(key,item);
      item.pending=lookup(provider).then(result=>{Object.assign(item,result);delete item.pending;return item});
    }
    if (item.pending) await item.pending;
    const denial=rejected.get(key+'\n'+model);
    return {providerId:provider.id,providerName:provider.name||provider.id,model,
      status:denial?'unavailable':item.status==='listed'?(item.models.includes(model)?'available':'not-listed'):item.status,
      checkedAt:denial?.checkedAt||item.checkedAt,availableModels:(item.models||[]).slice(0,200)};
  }
  function noteRejection(provider,model,status,text) {
    if (![400,404].includes(status)) return;
    let error;try{error=JSON.parse(text)?.error}catch{}
    if (/insufficient.quota|billing|insufficient.credit|authentication|api.?key/i.test(JSON.stringify(error||{}))) return;
    if (error?.code!=='model_not_found'&&!/model[^\n]*(?:not supported|not found|not available|does not exist|unavailable)/i.test(String(error?.message||''))) return;
    prune();rejected.set(keyOf(provider)+'\n'+model,{checkedAt:now()});
  }
  return {begin,cancel,snapshot,availability,noteRejection};
}
module.exports={create};
