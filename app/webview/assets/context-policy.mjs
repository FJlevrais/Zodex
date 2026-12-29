// Checkpoints are maintenance between turns, never a reason to interrupt or
// resume a task. Keep the policy separate from DOM rendering for regression tests.
export function preferences(value = {}) {
  if (!value || typeof value!=='object') value={};
  return {automatic:value.automatic===true,warnings:value.warnings!==false,
    threshold:[70,80,90].includes(Number(value.threshold))?Number(value.threshold):80};
}
export function checkpointReason(chat, prefs) {
  if (!prefs.automatic || !chat || chat.source?.subAgent || chat.source?.subagent || chat.source==='subagent' || chat.isSubagentSource || chat.subagentParentThreadId) return null;
  if (chat.threadGoal?.status==='active' || chat.requests?.length || chat.threadRuntimeStatus?.type==='active') return null;
  const turns=chat.turns||[],latest=turns.at(-1);
  if (!latest?.turnId || latest.status!=='completed' || latest.error || latest.items?.some(i=>i.type==='contextCompaction')) return null;
  const info=chat.latestTokenUsageInfo, used=info?.last?.totalTokens, capacity=info?.modelContextWindow;
  if (Number.isFinite(used)&&capacity>0&&used/capacity>=prefs.threshold/100) return `${prefs.threshold}% context threshold`;
  let replies=0;
  for (let i=turns.length-1;i>=0;i--) {
    const turn=turns[i];
    if (turn.items?.some(item=>item.type==='contextCompaction')) break;
    if (turn.status==='completed'&&!turn.error&&turn.items?.some(item=>item.type==='agentMessage')) replies++;
  }
  return replies>=90?'90 completed replies':null;
}
export function createCheckpointer({manager,prefs,currentId,canStart=()=>true,remember=()=>{},attempted=()=>false,onStart=()=>{},onError=()=>{}}) {
  const pending=new Set();
  return async function check(id) {
    const chat=manager.getConversation(id),reason=checkpointReason(chat,prefs());
    if (!reason || pending.has(id) || currentId()!==id || !canStart() || manager.getStreamRole?.(id)?.role!=='owner') return false;
    if ((manager.getCachedConversations()||[]).some(c=>c.turns?.at(-1)?.status==='inProgress'||c.threadRuntimeStatus?.type==='active')) return false;
    const boundary=chat.turns.at(-1).turnId;
    if (attempted(id,boundary)) return false;
    pending.add(id);
    try {
      // Persist before starting: a failed compaction must not loop after reload.
      remember(id,boundary);onStart(id,reason);
      await manager.compactThread(id);
      return true;
    } catch(error) {onError(id,error);return false;}
    finally {pending.delete(id);}
  };
}
export function availabilityMessage(data) {
  const model=data?.model||'Selected model',provider=data?.providerName||'the provider';
  switch(data?.status) {
    case 'unavailable':return `${provider} rejected ${model} as unavailable. Choose another model; your selection has not been changed.`;
    case 'not-listed':return `${model} is not listed by ${provider}. Requests may fail; the model list may also be incomplete. Your selection has not been changed.`;
    case 'auth-error':return `Model availability could not be checked. Check your API key and provider access. Your selection has not been changed.`;
    case 'rate-limited':return 'The provider rate-limited the availability check. Try again later; no model was changed.';
    case 'available':return `${model} is listed by ${provider}. This does not guarantee capacity or account access.`;
    default:return 'Model availability could not be verified. The provider may not support model listing. Chat is not blocked.';
  }
}
