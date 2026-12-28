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
  if (!store.pendingCollabThreadReads.has(id) || store.conversations.has(id)) return false;
  let pending = queues.get(store);
  if (!pending) queues.set(store, pending = new Map());
  let queue = pending.get(id);
  if (!queue) pending.set(id, queue = []);
  queue.push({manager, method, params});
  return true;
}

export function flushReceiverEvents(store, id) {
  const pending = queues.get(store);
  const queue = pending?.get(id);
  if (!queue) return;
  pending.delete(id);
  if (!store.conversations.has(id)) return;
  for (const {manager, method, params} of queue) manager.onNotification(method, params);
}
