// Local provider profiles do not carry ChatGPT cloud credentials. Share one auth
// lookup between the sidebar and rate-limit queries, invalidated on account changes.
const accounts=new WeakMap();
export async function hasCloudAccount(manager=globalThis.zyloLocalManager){
  if(!manager?.getAccount)return false;
  let state=accounts.get(manager);
  if(!state){
    state={};accounts.set(manager,state);
    manager.addAuthStatusCallback?.(()=>{state.check=null});
  }
  if(!state.check){
    const check=Promise.resolve().then(()=>manager.getAccount()).then(result=>result?.account?.type==='chatgpt',()=>{
      if(state.check===check)state.check=null;
      return false;
    });
    state.check=check;
  }
  return state.check;
}

// A spawned thread can emit turn events before its first rollout record is flushed.
// Prefer the event metadata; only retry the specific transient empty-file error.
export async function readReceiver(store, id, delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (const ms of [80, 180, 420, 900]) {
    await delay(ms);
    if (store.params.isConversationArchiving(id) || store.conversations.has(id)) return null;
    const known = store.threadsById.get(id);
    if (known) return known;
    try {
      return (await store.readThread(id)).thread;
    } catch (err) {
      if (ms === 900 || !/rollout .* is empty|empty session file/i.test(err?.message ?? String(err))) throw err;
    }
  }
}

const queues = new WeakMap();
export function deferReceiverEvent(manager, method, params) {
  const id = params?.threadId;
  if (!id || !/^(turn|item|thread\/status)\//.test(method)) return false;
  const store = manager.threadStore;
  if (store.conversations.has(id)) {
    flushReceiverEvents(store,id);
    return false;
  }
  const collab=store.pendingCollabThreadReads.has(id);
  if (!collab && !queues.get(store)?.has(id) && method!=='turn/started' && method!=='turn/completed')return false;
  if (!collab && (store.threadsById?.has(id) || !manager.events?.emitNotification))return false;
  let pending = queues.get(store);
  if (!pending) queues.set(store, pending = new Map());
  let queue = pending.get(id);
  if (!queue) {
    pending.set(id, queue = []);
    // Title generation and other ephemeral turns have no conversation. Give
    // thread/started a chance to register a real chat before routing to listeners.
    if(!collab)queue.timer=setTimeout(()=>{
      if(pending.get(id)!==queue || store.pendingCollabThreadReads.has(id))return;
      if(store.conversations.has(id))return flushReceiverEvents(store,id);
      pending.delete(id);
      for(const event of queue)event.manager.events.emitNotification({method:event.method,params:event.params});
    },800);
  }
  queue.push({manager, method, params});
  return true;
}

export function flushReceiverEvents(store, id) {
  const pending = queues.get(store);
  const queue = pending?.get(id);
  if (!queue) return;
  clearTimeout(queue.timer);
  pending.delete(id);
  if (!store.conversations.has(id)) return;
  for (const {manager, method, params} of queue) manager.onNotification(method, params);
}
