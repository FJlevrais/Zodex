const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { snapshot, repository, releaseInfo, download, closeHandler, taskbar, windowsShellEnv } = require('../app/.vite/build/workspace.cjs');

test('Windows shell environment normalizes Path and respects an explicit npm cache', () => {
  const result = windowsShellEnv({ Path:'tools', TEMP:'temp', unrelated:'value' });
  assert.deepEqual(result, { PATH:'tools', TEMP:'temp', unrelated:'value', npm_config_cache:path.join('temp', 'zodex-npm-cache') });
  assert.deepEqual(windowsShellEnv({ PATH:'new', Path:'old', TEMP:'temp', NPM_CONFIG_CACHE:'custom' }),
    { PATH:'new', TEMP:'temp', NPM_CONFIG_CACHE:'custom' });
});

test('cloud queries wait for a ChatGPT account and refresh after an account change',async()=>{
  const {hasCloudAccount}=await import('../app/webview/assets/thread-startup.mjs');
  let notify,account=null,reads=0;
  const manager={addAuthStatusCallback(fn){notify=fn},async getAccount(){reads++;return {account}}};
  assert.deepEqual(await Promise.all([hasCloudAccount(manager),hasCloudAccount(manager)]),[false,false]);
  assert.equal(reads,1);
  account={type:'chatgpt'};notify();assert.equal(await hasCloudAccount(manager),true);
  account={type:'apiKey'};notify();assert.equal(await hasCloudAccount(manager),false);
});

test('early turn is replayed in order and temporary generation reaches listeners only',async t=>{
  const {deferReceiverEvent,flushReceiverEvents}=await import('../app/webview/assets/thread-startup.mjs');
  const store={conversations:new Map(),pendingCollabThreadReads:new Set(),threadsById:new Map()};
  const turns=[],events=[];
  const manager={threadStore:store,onNotification:method=>turns.push(method),events:{emitNotification:e=>events.push(e.method)}};
  const timeouts=[];
  t.mock.method(global,'setTimeout',fn=>{timeouts.push(fn)});
  for(const method of ['turn/started','item/started'])assert.equal(deferReceiverEvent(manager,method,{threadId:'real'}),true);
  store.conversations.set('real',{});flushReceiverEvents(store,'real');
  assert.deepEqual(turns,['turn/started','item/started']);
  for(const method of ['turn/started','turn/completed'])deferReceiverEvent(manager,method,{threadId:'title'});
  timeouts.forEach(fn=>fn());
  assert.deepEqual(events,['turn/started','turn/completed']);
  assert.equal(turns.length,2);
});

test('subagent turn notifications survive an empty rollout during startup', async () => {
  const { readReceiver, deferReceiverEvent, flushReceiverEvents } = await import('../app/webview/assets/thread-startup.mjs');
  const id = 'child', events = [], thread = {id};
  let reads = 0;
  const store = {
    conversations:new Map(), threadsById:new Map(), pendingCollabThreadReads:new Set([id]),
    params:{ isConversationArchiving:()=>false },
    async readThread() { if (++reads === 1) throw Error('rollout at path is empty'); return {thread}; }
  };
  const manager = { threadStore:store, onNotification:(...args)=>events.push(args) };
  assert.equal(deferReceiverEvent(manager, 'turn/started', {threadId:id}), true);
  assert.equal(await readReceiver(store, id, async()=>{}), thread);
  store.conversations.set(id, thread);
  flushReceiverEvents(store, id);
  assert.deepEqual(events, [['turn/started', {threadId:id}]]);
  assert.equal(await readReceiver(store, id, async()=>{}), null);
  assert.equal(reads, 2);
});

test('taskbar tolerates missing overlay support at startup, during work and on stop', async t => {
  const spinner = taskbar({ createFromBitmap: bitmap => bitmap });
  const win = { isDestroyed: () => false };
  t.after(() => spinner.stop(win));
  spinner.start(win);
  assert.equal(spinner.has(win), false);
  win.setOverlayIcon = () => {};
  spinner.start(win);
  assert.equal(spinner.has(win), true);
  delete win.setOverlayIcon;
  spinner.stop(win);
  assert.equal(spinner.has(win), false);
  win.setOverlayIcon = () => {};
  spinner.start(win);
  let notified = 0;
  spinner.notice(win, () => notified++);
  win.setOverlayIcon = null;
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(spinner.has(win), false);
  assert.equal(notified, 1);
});

test('taskbar animates only active windows and hands off to completion notifications', async t => {
  const frames = [], icons = [];
  const spinner = taskbar({ createFromBitmap(bitmap) { frames.push(bitmap); return bitmap; } });
  const win = { isDestroyed:()=>false, setProgressBar(){}, setOverlayIcon:image=>icons.push(image) };
  t.after(() => spinner.stop(win));
  spinner.start(win);
  spinner.start(win);
  assert.equal(icons.length, 1);
  await new Promise(resolve => setTimeout(resolve, 110));
  assert.notDeepEqual(icons[0], icons[1]);
  assert.ok(icons.length > 1);
  spinner.notice(win, () => icons.push('done'));
  assert.notEqual(icons.at(-1), 'done');
  spinner.stop(win);
  assert.equal(icons.at(-1), 'done');
  const count = frames.length;
  spinner.start(win);
  spinner.stop(win);
  assert.equal(frames.length, count);
  assert.equal(icons.at(-1), null);
  const stopped = icons.length;
  await new Promise(resolve => setTimeout(resolve, 110));
  assert.equal(icons.length, stopped);
});
const metrics = import('../app/webview/assets/metrics.mjs');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'zodex-test-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  return dir;
}

test('token accounting handles prior history, duplicates, midnight, cache counts and compaction', async () => {
  const { record, context } = await metrics;
  const data = { threads:{}, days:{} };
  const usage = (inputTokens, cachedInputTokens, outputTokens) => ({ inputTokens, cachedInputTokens, outputTokens });
  const info = { total:usage(15000, 5000, 4000), last:usage(3000, 2000, 400) };
  record(data, 'thread', info, 'model', '2026-01-01');
  record(data, 'thread', info, 'model', '2026-01-01');
  const row = data.days['2026-01-01'][0];
  assert.deepEqual(row, { model:'model', input:3000, cached:2000, output:400 });
  record(data, 'thread', { total:usage(15050,5010,4010) }, 'model', '2026-01-02');
  record(data, 'thread', { total:usage(10,0,2), last:usage(10,0,2) }, 'model', '2026-01-02');
  assert.deepEqual(data.days['2026-01-02'][0], { model:'model', input:60, cached:10, output:12 });
  assert.equal(context(info), null);
  assert.equal(context({ last:{ totalTokens:300 }, modelContextWindow:1000 }).remaining, 700);
  assert.equal(context({ last:{ totalTokens:1200 }, modelContextWindow:1000 }).remaining, 0);
});

test('agent list merges thread cache and live conversations, excluding parent chats', async () => {
  const { agents } = await metrics;
  const source = { subAgent:{ thread_spawn:{ parent_thread_id:'root', agent_nickname:'Scout' } } };
  const manager = { threadStore:{ threadsById:new Map([['child', { id:'child', source }]]) },
    getCachedConversations: () => [{ id:'root' }, { id:'child', turns:[{ status:'inProgress', turnStartedAtMs:1000 }] }] };
  const rows = agents(manager, 9500);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].elapsed, 8500);
  assert.equal(rows[0].name, 'Scout');
  assert.equal(rows[0].running, true);
});

test('file restore includes untracked paths, preserves staging and later files, and can be undone', async t => {
  const root = temp(t);
  const git = (...args) => execFileSync('git', args, {cwd:root,encoding:'utf8'}).trim();
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  git('init','-q'); write('file','initial'); write('.gitignore','ignored\n'); git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','initial');
  write('file','staged'); git('add','file'); write('file','checkpoint'); write('new','included'); write('ignored','private');
  const id = await snapshot(await repository(root));
  write('file','later'); write('new','changed'); write('extra','keep'); write('ignored','changed');
  const preview = await snapshot(root, id);
  assert.deepEqual(preview.changes.map(c => c.file), ['file', 'new']);
  assert.match(preview.patch, /-later/);
  assert.match(preview.patch, /\+checkpoint/);
  assert.equal(read('file'), 'later');
  write('file', 'after preview');
  await assert.rejects(snapshot(root, id, preview.revision), /changed after preview/);
  assert.equal(read('file'), 'after preview');
  fs.unlinkSync(path.join(root, 'new'));
  const fresh = await snapshot(root, id);
  assert.equal(fresh.changes.find(x => x.file === 'new').action, 'Recreate');
  const backup = await snapshot(root, id, fresh.revision);
  assert.equal(read('file'),'checkpoint'); assert.equal(read('new'),'included');
  assert.equal(read('extra'),'keep'); assert.equal(read('ignored'),'changed');
  assert.equal(git('show',':file'),'staged');
  await snapshot(root, backup, (await snapshot(root, backup)).revision);
  assert.equal(read('file'),'after preview'); assert.equal(read('new'),'included');
});

test('close quits when idle, allows cancel for active AI and quits only after explicit confirmation', async () => {
  let prompts = 0, quits = 0, choice = 0, active = false;
  const close = closeHandler({ app:{ quit(){ quits++; } }, dialog:{ showMessageBoxSync(win, opts) {
    assert.match(opts.detail, /stop the AI from coding/);
    assert.equal(opts.cancelId, 0);
    prompts++;
    return choice;
  } } }, () => active);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  close({}, false); await flush();
  assert.deepEqual([prompts, quits], [0, 1]);
  close({}, true); await flush();
  assert.deepEqual([prompts, quits], [1, 1]);
  active = true; choice = 1;
  close({}, false); await flush();
  assert.deepEqual([prompts, quits], [2, 2]);
});

test('update manager requires a newer matching package and checks the downloaded bytes', async t => {
  const payload = Buffer.from('demo payload');
  const asset = { name:'Zodex-26.616.81150-cli180-sky2-app.asar', size:payload.length, id:123,
    digest:'sha256:' + createHash('sha256').update(payload).digest('hex') };
  assert.equal(releaseInfo({tag_name:'v2.1.99'}).version, undefined);
  assert.throws(() => releaseInfo({tag_name:'v2.10.0', assets:[]}), /verified/);
  assert.throws(() => releaseInfo({tag_name:'v2.10.0', assets:[{...asset,name:'Zodex-26.616.81150-app.asar'}]}), /verified/);
  const info = releaseInfo({tag_name:'v2.10.0', assets:[asset]});
  const dir = temp(t);
  t.mock.method(global, 'fetch', async () => new Response(payload));
  await download(info, path.join(dir,'ok'));
  assert.deepEqual(fs.readFileSync(path.join(dir,'ok')), payload);
  await assert.rejects(download({...info, digest:'sha256:'+'0'.repeat(64)},path.join(dir,'bad')), /verification/);
});

// Exercise the real main-process IPC handler with memory-only files, downloads,
// mobile sync and child processes. Never load Electron or a real user profile.
async function updaterHarness(hooks = {}) {
  const { EventEmitter } = require('node:events');
  const { Writable } = require('node:stream');
  const resourcePath = path.join('synthetic', 'resources');
  const payload = Buffer.from('synthetic verified update');
  const asset = { name:'Zodex-26.616.81150-cli180-sky2-app.asar', size:payload.length, id:123,
    digest:'sha256:' + createHash('sha256').update(payload).digest('hex') };
  const original = new Map(['app.asar', 'app.asar.previous', 'unrelated.download'].map(name =>
    [path.join(resourcePath, name), Buffer.from('keep ' + name)]));
  const files = new Map(original), handlers = new Map(), state = {};
  const stats = { checks:0, confirmations:0, downloads:0, writes:[], removed:[], children:[], quits:0 };
  const ipcMain = Object.assign(new EventEmitter(), { handle:(name, fn) => handlers.set(name, fn) });
  const windows = [0, 1].map(() => Object.assign(new EventEmitter(), {
    webContents:Object.assign(new EventEmitter(), { mainFrame:{ url:'app://-/synthetic' } }),
    isDestroyed:() => false
  }));
  const event = win => ({ sender:win.webContents, senderFrame:win.webContents.mainFrame });
  const app = Object.assign(new EventEmitter(), {
    isPackaged:true, whenReady:async () => {}, getPath:() => 'synthetic-documents',
    quit() { stats.quits++; }
  });
  const h = {
    stats, files, original, payload, file:path.join(resourcePath, 'zodex-owned-update.download'),
    setBusy(source, active = true) {
      if (source === 'chat' || source === 'approval') {
        // Activity in another window must also block the invoking window.
        ipcMain.emit('zodex:working', event(windows[1]), active, source === 'chat');
      } else state[source] = active;
    },
    update:() => handlers.get('zodex:update')(event(windows[0]), '2.10.0')
  };
  const modules = {
    'node:path':path, 'node:os':{}, 'node:crypto':{ createHash, randomUUID:() => 'owned-update' },
    'node:util':require('node:util'), 'node:events':require('node:events'),
    'node:stream/promises':require('node:stream/promises'),
    'node:fs/promises':{ async rm(file, options) {
      assert.equal(file, h.file);
      assert.equal(options.force, true);
      assert.equal(options.recursive, undefined);
      stats.removed.push(file); files.delete(file);
    } },
    'node:fs':{ createWriteStream(file, options) {
      assert.equal(options.flags, 'wx');
      assert.equal(files.has(file), false);
      stats.writes.push(file); files.set(file, Buffer.alloc(0));
      return new Writable({ write(chunk, encoding, done) {
        files.set(file, Buffer.concat([files.get(file), chunk])); done();
      } });
    } },
    'node:child_process':{ execFile() { throw Error('Unexpected process execution'); }, spawn(exe, args, options) {
      const child = Object.assign(new EventEmitter(), { exe, args, options, killed:false, unreferenced:false,
        kill() { this.killed = true; return true; },
        unref() { this.unreferenced = true; hooks.unref?.(h); }
      });
      stats.children.push(child);
      queueMicrotask(() => { hooks.spawn?.(h); child.emit('spawn'); });
      return child;
    } },
    './mobile.cjs':{ createSync:() => ({ ready:Promise.resolve(), busy:() => state.sync, stop() {} }) }
  };
  const context = {
    module:{ exports:{} }, Buffer, console, setImmediate,
    setInterval() { throw Error('Unexpected background timer'); }, clearInterval() {},
    AbortSignal:{ timeout:() => undefined },
    process:{ platform:'win32', resourcesPath:resourcePath, pid:123, execPath:'synthetic-Codex.exe', env:{ SystemRoot:'synthetic-Windows' } },
    zyloRetries:{ busy:() => state.retry },
    async fetch(url) {
      if (url === 'https://api.github.com/repos/FJlevrais/Zodex/releases/latest') {
        stats.checks++; await hooks.check?.(h);
        return Response.json({ tag_name:'v2.10.0', assets:[asset] });
      }
      assert.equal(url, 'https://api.github.com/repos/FJlevrais/Zodex/releases/assets/123');
      stats.downloads++; await hooks.download?.(h);
      return new Response(payload);
    },
    require(name) {
      if (!(name in modules)) throw Error('Unexpected dependency: ' + name);
      return modules[name];
    }
  };
  const filename = require.resolve('../app/.vite/build/workspace.cjs');
  require('node:vm').runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  context.module.exports.register({ app, ipcMain, nativeImage:{}, BrowserWindow:{
    fromWebContents:sender => windows.find(win => win.webContents === sender), getAllWindows:() => windows
  }, dialog:{ async showMessageBox() {
    stats.confirmations++; await hooks.confirm?.(h);
    return { response:hooks.cancel ? 0 : 1 };
  } } }, { isBusy() {
    if (state.unavailable) throw Error('Activity state unavailable');
    return state.skydive;
  } }, {});
  await Promise.resolve();
  return h;
}

function assertUpdateStopped(h, downloaded = false) {
  assert.equal(h.stats.quits, 0);
  assert.equal(h.stats.children.length, 0);
  assert.deepEqual(h.stats.writes, downloaded ? [h.file] : []);
  assert.deepEqual(h.stats.removed, downloaded ? [h.file] : []);
  assert.deepEqual(h.files, h.original);
}

for (const source of ['chat', 'approval', 'sync', 'retry', 'skydive']) {
  test('updater refuses initially active or pending work: ' + source, async () => {
    const h = await updaterHarness();
    h.setBusy(source);
    await assert.rejects(h.update(), /active or pending AI work/);
    assert.deepEqual([h.stats.checks, h.stats.confirmations, h.stats.downloads], [0, 0, 0]);
    assertUpdateStopped(h);
  });
  for (const phase of ['confirm', 'download']) test(`updater refuses ${source} started during ${phase}`, async () => {
    const h = await updaterHarness({ [phase]:h => h.setBusy(source) });
    await assert.rejects(h.update(), /active or pending AI work/);
    assert.deepEqual([h.stats.checks, h.stats.confirmations, h.stats.downloads], [1, 1, phase === 'download' ? 1 : 0]);
    assertUpdateStopped(h, phase === 'download');
  });
}

test('updater rechecks work after fetching release metadata', async () => {
  const h = await updaterHarness({ check:h => h.setBusy('approval') });
  await assert.rejects(h.update(), /active or pending AI work/);
  assert.deepEqual([h.stats.checks, h.stats.confirmations, h.stats.downloads], [1, 0, 0]);
  assertUpdateStopped(h);
});

for (const phase of ['spawn', 'unref']) test('updater cancels its helper if work starts at ' + phase, async () => {
  const h = await updaterHarness({ [phase]:h => h.setBusy('approval') });
  await assert.rejects(h.update(), /active or pending AI work/);
  assert.equal(h.stats.children.length, 1);
  assert.equal(h.stats.children[0].killed, true);
  assert.equal(h.stats.quits, 0);
  assert.deepEqual(h.stats.removed, [h.file]);
  assert.deepEqual(h.files, h.original);
});

for (const phase of ['check', 'download']) test('updater fails closed when activity cannot be read after ' + phase, async () => {
  const h = await updaterHarness({ [phase]:h => h.setBusy('unavailable') });
  await assert.rejects(h.update(), /Activity state unavailable/);
  assertUpdateStopped(h, phase === 'download');
});

test('updater cancellation leaves all files and processes alone', async () => {
  const h = await updaterHarness({ cancel:true });
  assert.equal(await h.update(), false);
  assertUpdateStopped(h);
});

test('updater downloads and restarts only when all shared activity signals stay idle', async () => {
  const h = await updaterHarness();
  assert.equal(await h.update(), true);
  assert.deepEqual([h.stats.checks, h.stats.confirmations, h.stats.downloads, h.stats.quits], [1, 1, 1, 1]);
  assert.deepEqual(h.files.get(h.file), h.payload);
  for (const [file, data] of h.original) assert.deepEqual(h.files.get(file), data);
  assert.deepEqual(h.stats.removed, []);
  assert.equal(h.stats.children.length, 1);
  const child = h.stats.children[0];
  assert.equal(child.killed, false);
  assert.equal(child.unreferenced, true);
  assert.equal(child.options.env.ZY_NEXT, h.file);
  assert.equal(child.options.env.ZY_HASH, createHash('sha256').update(h.payload).digest('hex'));
  const swap = child.args.at(-1);
  assert.match(swap, /if \(-not \[IO.File\]::Exists\(\$env:ZY_NEXT\)\) \{ exit \}/);
  assert.ok(swap.indexOf('Start-Process') < swap.indexOf('} catch {'), 'failed or canceled swaps must not restart Zodex');
});
