// Compaction must finish atomically: never feed a partial summary to the CLI.
// Otherwise its stream retries multiply the relay retries and can take minutes.
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const {promisify} = require('node:util');
const {StringDecoder} = require('node:string_decoder');

const HANDOFF = 'You are performing a CONTEXT CHECKPOINT COMPACTION. Create a handoff summary for another LLM that will resume the task.';
const BRIEF = '\nUse concise checkpoint bullets, usually under 600 words; exceed that if necessary to preserve essential state. Omit repeated logs, not requirements. Preserve exact paths, decisions, constraints, pending work, and the latest user request.';
const messageText = item => Array.isArray(item?.content) ? item.content.map(part => typeof part?.text === 'string' ? part.text : '').join('') : '';

async function prepare(body, route, headers) {
  let kind;
  try { kind = JSON.parse(headers['x-codex-turn-metadata']).request_kind; } catch {}
  const result = {body, compact:route === '/responses/compact' || kind === 'compaction', model:'', streamRequested:false};
  let decoded = body;
  const encoding = String(headers['content-encoding'] || 'identity').toLowerCase();
  if (encoding !== 'identity') {
    // Normal requests stay byte-for-byte unchanged, including their encoding.
    if (!result.compact) return result;
    const decompress = {gzip:zlib.gunzip, deflate:zlib.inflate, br:zlib.brotliDecompress, zstd:zlib.zstdDecompress}[encoding];
    if (!decompress) throw Error('This runtime cannot decode the compressed compaction request (' + encoding + '). Disable request compression and retry.');
    decoded = await promisify(decompress)(body, {maxOutputLength:128 * 1024 * 1024});
  }
  let payload;
  try { payload = JSON.parse(decoded); }
  catch (error) { if (result.compact) throw Error('Invalid compaction request: ' + error.message); return result; }
  if (!payload || typeof payload !== 'object') {
    if (result.compact) throw Error('Invalid compaction request.');
    return result;
  }
  result.model = String(payload.model || '').slice(0,80);
  result.streamRequested = payload.stream === true;
  const last = Array.isArray(payload.input) && payload.input.at(-1);
  const handoff = route === '/responses' && last?.type === 'message' && last.role === 'user' &&
    last.id == null && last.content?.length === 1 && last.content[0]?.type === 'input_text' &&
    typeof last.content[0].text === 'string' && last.content[0].text.startsWith(HANDOFF);
  // Metadata also identifies custom compact prompts and automatic compaction.
  result.compact ||= kind == null && handoff;
  if (result.compact) {
    // Encrypted reasoning is provider-internal replay state, not conversation
    // evidence. Old rollouts can contain thousands of these opaque records.
    // Replaying them during a checkpoint adds tens of MB and can make provider
    // processing dominate compaction. Retain messages, calls and results.
    if (route !== '/responses/compact' && Array.isArray(payload.input)) payload.input = payload.input.filter(item => item?.type !== 'reasoning');
    if (['medium','high','xhigh','max'].includes(payload.reasoning?.effort)) payload.reasoning.effort = 'low';
    if (handoff && !last.content[0].text.endsWith(BRIEF)) last.content[0].text += BRIEF;
    result.body = Buffer.from(JSON.stringify(payload));
    result.decoded = true;
  }
  return result;
}

function fail(response, message) {
  if (response.destroyed || response.writableEnded) return;
  // A terminal 400, not a 502/SSE failure: the CLI must not restart its five
  // stream retries after we've already retried the complete compaction request.
  response.writeHead(400, {'content-type':'application/json; charset=utf-8'});
  response.end(JSON.stringify({error:{type:'invalid_request_error',code:'zodex_compaction_failed',
    message:'Compaction did not complete. ' + message + ' Your original chat is unchanged; retry compaction when the provider is available.'}}));
}

function forward({endpoint, route, headers, body, response, options = {}, isEnabled = () => true, observe = () => {}, progress}) {
  if (response.destroyed) return;
  const positive = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  const totalMs = positive(options.compactTotalMs, 90000);
  const attemptMs = Math.min(totalMs, positive(options.compactAttemptMs, 45000));
  const start = Date.now();
  let finished = false, count = 0, activeRequest, activeReply, attemptTimer, retryTimer, fallbackModel;
  const stopAttempt = () => {
    clearTimeout(attemptTimer);
    activeReply?.destroy(); activeRequest?.destroy();
    activeReply = activeRequest = null;
  };
  const cleanup = () => { clearTimeout(deadline); clearTimeout(retryTimer); stopAttempt(); };
  const report = (stage,details={}) => { progress?.update(stage,{attempt:count,...details}); };
  report('preparing',{totalMs});
  const failure = (message,stage='failed') => {
    if (finished) return;
    finished = true; cleanup(); observe(0); report(stage); fail(response, message);
  };
  const deadline = setTimeout(() => failure('The provider exceeded the ' + Math.round(totalMs / 1000) + '-second compaction time limit.'), totalMs);
  deadline.unref?.();
  response.once('close', () => { if (!finished) { finished = true; cleanup(); report('cancelled'); } });
  progress?.onCancel(()=>failure('Compaction was cancelled.','cancelled'));

  function retry(message, delay = 250) {
    if (finished) return;
    stopAttempt();
    if (count >= 2 || !isEnabled()) return failure(message);
    if (delay >= totalMs - (Date.now() - start)) return failure(message + ' The provider asked to retry after the remaining compaction time limit.');
    report('retrying');
    retryTimer = setTimeout(attempt, delay);
    retryTimer.unref?.();
  }
  function success(status, type, data) {
    if (finished) return;
    finished = true; cleanup(); observe(200); report('completed');
    if (response.destroyed) return;
    const out = {'content-type':type,'content-length':data.length,'cache-control':'no-store'};
    if (fallbackModel) out['x-zodex-compaction-model'] = fallbackModel;
    response.writeHead(status,out);
    response.end(data);
  }
  function availableModel(message, proactive = false) {
    if (finished) return;
    stopAttempt();
    // Only recover a specifically unavailable model, never authentication,
    // billing, policy, or generic 404 errors. Never change provider or saved model.
    if (fallbackModel || count >= 2 || route.split('?')[0] !== '/responses') return failure(message);
    report('checking-model');
    let discoveryDone = false;
    const unavailable = detail => {
      if (finished || discoveryDone) return;
      discoveryDone = true;
      if (!proactive) return failure(detail);
      stopAttempt(); attempt(); // A missing model list is not a generation failure.
    };
    const discoveryHeaders = {...headers};
    for (const key of ['content-length','content-type','content-encoding']) delete discoveryHeaders[key];
    attemptTimer = setTimeout(() => unavailable(message + ' Available-model lookup timed out.'),5000);
    attemptTimer.unref?.();
    try {
      activeRequest = (endpoint.startsWith('https:') ? https : http).request(endpoint.replace(/\/+$/,'') + '/models',{method:'GET',headers:discoveryHeaders},reply => {
        if (finished || discoveryDone) { reply.destroy(); return; }
        activeReply = reply;
        let text = '';
        reply.setEncoding('utf8');
        let reading = true;
        const abandon = detail => { if (!reading) return; reading = false; unavailable(detail); };
        reply.on('data',chunk => { if (!reading) return; text += chunk; if (text.length > 262144) abandon(message + ' Invalid available-model list.'); });
        reply.once('error',() => abandon(message + ' Could not read the available-model list.'));
        reply.once('aborted',() => abandon(message + ' Could not read the available-model list.'));
        reply.once('end',() => {
          if (finished || !reading) return;
          reading = false;
          clearTimeout(attemptTimer);
          let models = [];
          try {
            const json = JSON.parse(text), list = json.data || json.models;
            if (Array.isArray(list)) models = [...new Set(list.map(item => typeof item === 'string' ? item : item?.id))];
          } catch {}
          // A single advertised text model is unambiguous. With multiple
          // choices the user must choose a model rather than us guessing one.
          if (reply.statusCode !== 200 || models.length !== 1 || typeof models[0] !== 'string' ||
              !/^(?:gpt-|o\d|claude-|gemini-)/i.test(models[0]) || /image|audio|transcri|tts|embedding|realtime/i.test(models[0])) return unavailable(message);
          let payload;
          try { payload = JSON.parse(body); } catch { return failure(message); }
          if (models[0] === payload.model) return unavailable(message);
          fallbackModel = models[0]; payload.model = fallbackModel;
          body = Buffer.from(JSON.stringify(payload)); headers = {...headers,'content-length':String(body.length)};
          try {
            const metadata = JSON.parse(headers['x-codex-turn-metadata']);
            metadata.model = fallbackModel;
            headers['x-codex-turn-metadata'] = JSON.stringify(metadata);
          } catch {}
          discoveryDone = true; stopAttempt(); attempt();
        });
      });
      activeRequest.once('error',() => unavailable(message + ' Could not look up an available compaction model.'));
      activeRequest.end();
    } catch { unavailable(message); }
  }
  function attempt() {
    if (finished) return;
    count++;
    report('uploading',fallbackModel?{model:fallbackModel}:{});
    let settled = false;
    let gotReply = false;
    const decide = callback => {
      if (finished || settled) return;
      settled = true; clearTimeout(attemptTimer); callback();
    };
    attemptTimer = setTimeout(() => decide(() => retry('The provider did not finish a compaction attempt within ' + Math.round(attemptMs / 1000) + ' seconds.')), attemptMs);
    attemptTimer.unref?.();
    try {
      activeRequest = (endpoint.startsWith('https:') ? https : http).request(endpoint + route, {method:'POST',headers}, reply => {
        if (finished || settled) { reply.destroy(); return; }
        gotReply = true; report('waiting');
        activeReply = reply;
        const status = reply.statusCode || 502;
        const type = String(reply.headers['content-type'] || 'application/json');
        const streaming = type.toLowerCase().includes('text/event-stream');
        const parts = [];
        const decoder = new StringDecoder('utf8');
        let size = 0, buffer = '', text = '', terminal = false, problem, retryable = false, writingSummary = false;
        const inspect = frame => {
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
          if (!data) return;
          if (data.trim() === '[DONE]') { terminal = true; return; }
          let event;
          try { event = JSON.parse(data); } catch { problem = 'The provider sent malformed compaction output.'; return; }
          if (!event || typeof event !== 'object' || Array.isArray(event)) { problem = 'The provider sent invalid compaction output.'; return; }
          const error = event.error || event.response?.error;
          if (error || ['error','response.failed','response.error','response.incomplete','response.cancelled','response.canceled'].includes(event.type) || ['failed','incomplete','cancelled','canceled'].includes(event.response?.status)) {
            problem = String(error?.message || event.message || 'The provider returned an incomplete compaction.').slice(0,500);
            const code = String(error?.code || error?.type || '');
            retryable = /^(upstream_error|server_error|overloaded|service_unavailable|timeout)$/.test(code);
            return;
          }
          if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') text += event.delta;
          if (event.type === 'response.output_text.done' && typeof event.text === 'string') text ||= event.text;
          if (event.type === 'response.output_item.done') text ||= messageText(event.item);
          if (event.type === 'response.completed') {
            terminal = true;
            if (Array.isArray(event.response?.output)) text ||= event.response.output.map(messageText).join('');
          }
          for (const choice of Array.isArray(event.choices) ? event.choices : []) {
            if (typeof choice?.delta?.content === 'string') text += choice.delta.content;
            if (choice?.finish_reason === 'stop') terminal = true;
            else if (choice?.finish_reason) problem = 'The provider truncated or blocked the compaction summary.';
          }
          // Once the summary is arriving, don't discard good progress at the
          // first-event threshold and start over. The overall deadline remains.
          if (!writingSummary && text.trim()) { writingSummary = true; clearTimeout(attemptTimer); report('summarizing'); }
        };
        const finishStream = () => {
          if (problem) return decide(() => retryable ? retry(problem) : failure(problem));
          if (!terminal || !text.trim()) return decide(() => retry('The provider disconnected before returning a complete, non-empty summary.'));
          if (/^(?:This conversation has reached 100 model turns|\u5f53\u524d\u4f1a\u8bdd\u6a21\u578b\u5df2\u56de\u590d\s*100\s*\u8f6e)/i.test(text.trim())) return decide(() => failure('The provider returned its conversation limit notice instead of a summary.'));
          decide(() => success(status,type,Buffer.concat(parts)));
        };
        reply.on('data', chunk => {
          if (settled || finished) return;
          size += chunk.length;
          if (size > 8 * 1024 * 1024) return decide(() => failure('The provider compaction response was too large.'));
          parts.push(chunk);
          if (status < 200 || status >= 300 || !streaming) return;
          buffer += decoder.write(chunk);
          let match;
          while ((match = /\r?\n\r?\n/.exec(buffer))) {
            const frame = buffer.slice(0,match.index); buffer = buffer.slice(match.index + match[0].length);
            inspect(frame);
            if (problem) break;
          }
          if (problem) return decide(() => retryable ? retry(problem) : failure(problem));
          if (terminal) finishStream(); // Don't wait for the provider to close a completed SSE connection.
        });
        reply.once('end', () => {
          if (settled || finished) return;
          const data = Buffer.concat(parts);
          let json;
          if (!streaming || status >= 300) { try { json = JSON.parse(data); } catch {} }
          const error = json?.error || json?.response?.error;
          const message = String(error?.message || (status >= 300 ? 'Provider returned HTTP ' + status + ': ' + data.toString('utf8').slice(0,300) : 'The provider returned an invalid compaction result.')).slice(0,650);
          if (status < 200 || status >= 300 || error) {
            const unavailableModel = (status === 400 || status === 404) &&
              (error?.code === 'model_not_found' || /model[^\n]*(?:not supported|not found|not available|does not exist|unavailable)/i.test(message));
            if (unavailableModel) return decide(() => availableModel(message));
            const quota = /insufficient.quota|billing|insufficient.credit|quota exhausted/i.test(JSON.stringify(error || {}));
            const transient = !quota && (status === 408 || status === 425 || status === 429 || status >= 500 && status !== 501 && status !== 505 || /^(upstream_error|server_error)$/.test(error?.code || ''));
            let delay = 250;
            if (reply.headers['retry-after']) {
              const hint = String(reply.headers['retry-after']);
              const ms = /^\d+(\.\d+)?$/.test(hint) ? Number(hint)*1000 : Date.parse(hint) - Date.now();
              if (Number.isFinite(ms)) delay = Math.max(delay,ms);
            } else if (status === 429) delay = 1000;
            return decide(() => transient ? retry(message,delay) : failure(message));
          }
          if (streaming) { buffer += decoder.end(); if (buffer.trim()) inspect(buffer); finishStream(); return; }
          // The native /responses/compact endpoint returns opaque compaction items.
          const output = json?.output || json?.response?.output;
          const valid = Array.isArray(output) && output.some(item =>
            item?.type === 'compaction' && typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0 ||
            item?.type === 'message' && messageText(item).trim());
          if (!valid || json.status && json.status !== 'completed') return decide(() => failure(message));
          decide(() => success(status,type,data));
        });
        reply.once('error', () => decide(() => retry('The provider connection was interrupted during compaction.')));
        reply.once('aborted', () => decide(() => retry('The provider connection was interrupted during compaction.')));
      });
      activeRequest.once('error', error => decide(() => {
        if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(error.code || '')) return failure('Provider certificate validation failed. Check the system clock and trusted certificates.');
        retry('Provider connection failed during compaction (' + String(error.code || 'network error') + ').');
      }));
      activeRequest.once('finish',()=>{if(!finished&&!settled&&!gotReply)report('waiting')});
      activeRequest.end(body);
    } catch (error) { decide(() => failure('Could not send the compaction request: ' + error.message)); }
  }
  // Avoid uploading a multi-MB image/tool history to a model the provider no
  // longer offers, only to wait for its rejection and upload it all again.
  if (body.length >= 1024 * 1024 && route.split('?')[0] === '/responses') availableModel('The selected compaction model is unavailable.',true);
  else attempt();
}

module.exports = {prepare, forward, fail};
