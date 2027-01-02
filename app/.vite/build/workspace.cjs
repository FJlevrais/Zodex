const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const exec = require('node:util').promisify(execFile);
const { pipeline } = require('node:stream/promises');
const VERSION = '2.3.4';
const RELEASES = 'https://api.github.com/repos/FJlevrais/Zodex/releases/latest';
const ASSET = 'Zodex-26.616.81150-cli180-sky2-app.asar';

async function git(cwd, args, index) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  if (index) env.GIT_INDEX_FILE = index;
  const result = await exec('git', args, { cwd, env, windowsHide: true, timeout: 120000 });
  return result.stdout.trim();
}

async function repository(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw Error('Open a local project first.');
  const root = await git(cwd, ['rev-parse', '--show-toplevel']);
  if (await fs.realpath(root) !== await fs.realpath(cwd)) throw Error('Open the Git repository root for file checkpoints.');
  return root;
}

// Snapshot using a disposable index. Never stage changes in the user's index.
async function snapshot(root, restoreId, reviewed) {
  if (restoreId !== undefined && !/^[a-f0-9-]{36}$/.test(restoreId)) throw Error('Invalid checkpoint.');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zodex-'));
  const run = (...args) => git(root, args, path.join(tmp, 'index'));
  const id = randomUUID();
  const ref = key => 'refs/zodex/checkpoints/' + key;
  try {
    const target = restoreId && await run('rev-parse', '--verify', ref(restoreId) + '^{tree}');
    await run('read-tree', 'HEAD');
    await run('add', '-A', '--', '.');
    const tree = await run('write-tree');
    let paths;
    if (target) {
      const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-filter=AMT', tree, target];
      const fields = (await run(...diff, '--name-status', '-z')).split('\0');
      paths = [];
      const changes = [];
      for (let i = 0; i + 1 < fields.length; i += 2) {
        const [status, file] = [fields[i], fields[i + 1]];
        if (status === 'A') {
          // An ignored file or a directory may occupy a supposedly missing path.
          try {
            await fs.lstat(path.join(root, file));
            throw Error(`Cannot safely overwrite ${file}. Move it before restoring.`);
          } catch (err) { if (err.code !== 'ENOENT') throw err; }
        }
        paths.push(file);
        changes.push({ file, action: status === 'A' ? 'Recreate' : 'Overwrite' });
      }
      const revision = tree + ':' + target;
      if (reviewed === undefined) {
        let patch;
        try { patch = await run(...diff, '--patch', '--unified=3'); }
        catch (err) {
          if (err.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw err;
          patch = 'Diff exceeds 1 MB. Review the complete file list above.';
        }
        return { changes, patch, revision };
      }
      if (reviewed !== revision) throw Error('Files changed after preview. Preview again before restoring.');
      if (!paths.length) return null;
    }
    await run('update-ref', ref(id), tree);
    if (target) {
      const list = path.join(tmp, 'paths');
      await fs.writeFile(list, paths.join('\0') + '\0');
      await run('--literal-pathspecs', 'restore', '--worktree', '--source=' + target, '--pathspec-from-file=' + list, '--pathspec-file-nul');
    }
    return id;
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}

function releaseInfo(release) {
  const version = release.tag_name?.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Unrecognized release version.');
  const current = VERSION.split('.').map(Number);
  const delta = version.split('.').map((v, i) => Number(v) - current[i]).find(n => n !== 0);
  if (!(delta > 0)) return { current: VERSION };
  const asset = release.assets?.find(a => a.name === ASSET);
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || !Number.isSafeInteger(asset.id) ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 500_000_000) {
    throw Error(`Version ${version} has no verified update for this runtime.`);
  }
  return { current: VERSION, version, size: asset.size, digest: asset.digest, id: asset.id };
}

async function check() {
  const response = await fetch(RELEASES, { signal: AbortSignal.timeout(15000) });
  if (response.status === 404) return { current: VERSION, empty: true };
  if (!response.ok) throw Error(`GitHub returned ${response.status}`);
  return releaseInfo(await response.json());
}

async function download(info, file) {
  const response = await fetch(RELEASES.replace('/latest', '/assets/' + info.id), {
    headers: { Accept: 'application/octet-stream' }, signal: AbortSignal.timeout(600000)
  });
  if (!response.ok) throw Error(`Download failed (${response.status})`);
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > info.size) throw Error('Unexpected package size.');
      hash.update(chunk);
      yield chunk;
    }
  }, require('node:fs').createWriteStream(file, { flags: 'wx' }));
  if (size !== info.size || 'sha256:' + hash.digest('hex') !== info.digest) throw Error('Package verification failed.');
}

// This child outlives Electron. Paths are passed as environment values, not code.
const swap = `
$ErrorActionPreference = 'Stop'
Wait-Process -Id $env:ZY_PID -ErrorAction SilentlyContinue
if (-not [IO.File]::Exists($env:ZY_NEXT)) { exit }
$target = Join-Path (Split-Path $env:ZY_NEXT) 'app.asar'
try {
  if ((Get-FileHash -LiteralPath $env:ZY_NEXT).Hash -ne $env:ZY_HASH) { throw 'Checksum mismatch' }
  [IO.File]::Replace($env:ZY_NEXT, $target, "$target.previous")
  Start-Process -FilePath $env:ZY_EXE
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Zodex update failed')
}`;

function closeHandler({ app, dialog }, active) {
  let closing = false;
  return (win, nativeBusy) => {
    if (closing) return;
    closing = true;
    try {
      if ((nativeBusy || active()) && dialog.showMessageBoxSync(win, {
        type: 'warning', title: 'Close Zodex?', message: 'An AI task is still running. Close Zodex?',
        detail: 'Closing Zodex will stop the AI from coding and interrupt running subagents.',
        buttons: ['Keep working', 'Stop AI and quit'], defaultId: 0, cancelId: 0, noLink: true
      }) !== 1) return;
      // Leave this close event before Electron begins its normal app-wide shutdown.
      setImmediate(() => app.quit());
    } finally { closing = false; }
  };
}

// Electron expects premultiplied BGRA on Windows. Cache one complete rotation.
function ringFrames(nativeImage) {
  return Array.from({length:16}, (_, step) => {
    const bitmap = Buffer.alloc(32 * 32 * 4);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const dx = x - 15.5, dy = y - 15.5, radius = Math.hypot(dx, dy);
      const alpha = Math.min(1, 16 - radius);
      if (alpha <= 0) continue;
      const angle = (Math.atan2(dy, dx) / (2 * Math.PI) - step / 16 + 2) % 1;
      const arc = Math.max(0, Math.min(1, 3 - Math.abs(radius - 11)));
      const light = arc * (0.2 + 0.8 * angle);
      bitmap.set([(38 + light * 217) * alpha, (23 + light * 195) * alpha,
        (10 + light * 75) * alpha, 255 * alpha], (y * 32 + x) * 4);
    }
    return nativeImage.createFromBitmap(bitmap, {width:32, height:32});
  });
}

function taskbar(nativeImage) {
  const windows = new Set();
  const notices = new WeakMap();
  let frames, timer, frame = 0;
  function stop(win) {
    if (!windows.delete(win)) return;
    if (!windows.size) { clearInterval(timer); timer = null; }
    const notice = notices.get(win);
    notices.delete(win);
    if (!win.isDestroyed()) {
      if (notice) notice();
      else if (typeof win.setOverlayIcon === 'function') win.setOverlayIcon(null, '');
    }
  }
  function tick() {
    frame = (frame + 1) % frames.length;
    for (const win of windows) {
      if (win.isDestroyed() || typeof win.setOverlayIcon !== 'function') stop(win);
      else win.setOverlayIcon(frames[frame], 'AI working');
    }
  }
  return {
    has: win => windows.has(win), stop,
    notice(win, display) {
      if (windows.has(win)) notices.set(win, display);
      else display();
    },
    dismiss(win) { notices.delete(win); },
    start(win) {
      if (windows.has(win) || win.isDestroyed() || typeof win.setOverlayIcon !== 'function') return;
      frames ??= ringFrames(nativeImage);
      windows.add(win);
      if (typeof win.setProgressBar === 'function') win.setProgressBar(-1);
      win.setOverlayIcon(frames[frame], 'AI working');
      timer ??= setInterval(tick, 75).unref();
    }
  };
}

// Only Zodex browser webviews. Never capture an Electron window, desktop or external app.
async function browserPreview(tab){
  const {webContents,session}=require('electron');
  const eligible=w=>!w.isDestroyed()&&w.getType()==='webview'&&/^https?:\/\//i.test(w.getURL())&&w.session===session.fromPartition('persist:codex-browser-app');
  const tabs=webContents.getAllWebContents().filter(eligible);
  if(tab==null)return {tabs:tabs.map(w=>({id:w.id,title:w.getTitle().slice(0,100),host:new URL(w.getURL()).hostname}))};
  const w=tabs.find(w=>w.id===tab);
  if(!w)throw Error('Browser tab closed.');
  const url=w.getURL();
  let image=await w.capturePage();
  if(!eligible(w)||url!==w.getURL()||image.isEmpty())throw Error('Browser preview unavailable.');
  const {width,height}=image.getSize();
  if(Math.max(width,height)>1440)image=image.resize(width>height?{width:1440}:{height:1440});
  return {data:image.toJPEG(78).toString('base64')};
}

function register({ ipcMain, dialog, app, BrowserWindow, nativeImage }, sky, settings) {
  let sync;
  app.once('will-quit',()=>sync?.stop());
  const ready = app.whenReady().then(async () => {
    const { createSync, reply } = require('./mobile.cjs');
    sync = createSync({dir:process.env.CODEX_HOME,builds:path.join(app.getPath('documents'),'Zodex','Mobile'), settings, browser:browserPreview, answer:(messages,options) => reply(settings,messages,options)});
    await sync.ready;
  });
  ready.catch(err => console.error('Mobile sync unavailable', err));
  ipcMain.handle('zodex:mobile', async (event, action, input) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !frame.url.startsWith('app://-/')) throw Error('Invalid app window.');
    await ready;
    if(action==='pickFile'){
      const win=BrowserWindow.fromWebContents(event.sender);
      const selected=await dialog.showOpenDialog(win,{title:'Share file in synced chat (2 MB max)',properties:['openFile']});
      if(selected.canceled)return;
      const file=selected.filePaths[0],stat=await fs.stat(file);
      if(!stat.isFile()||stat.size>2097152)throw Error('Select a file up to 2 MB.');
      return sync.local('attach',{id:input.id,name:path.basename(file),data:await fs.readFile(file,'base64')});
    }
    if(action==='saveFile'){
      const file=await sync.local('file',input);
      const target=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{title:'Save synced file',defaultPath:path.join(app.getPath('downloads'),file.name)});
      if(!target.canceled)await fs.writeFile(target.filePath,Buffer.from(file.data,'base64'));
      return;
    }
    if(action==='openBuild'){
      const chat=await sync.local('chat',{id:input.id});
      if(!chat.owner||!chat.location||!(await fs.stat(chat.location)).isDirectory())throw Error('Project folder unavailable.');
      const error=await require('electron').shell.openPath(chat.location);
      if(error)throw Error(error);
      return;
    }
    if(action==='project'){
      const device=(await sync.local('status')).devices.find(d=>d.id===input?.id);
      if(!device)throw Error('Pair this phone first.');
      if(input.revoke)return sync.local('project',{id:device.id});
      const win=BrowserWindow.fromWebContents(event.sender);
      if(input.managed){
        if(await confirm(win,`Enable PC builds for ${device.name}?`,'New Build chats can edit files and run commands in separate folders under Documents → Zodex → Mobile. You can revoke access in Sync.', 'Enable builds'))return sync.local('project',{id:device.id,managed:true});
        return;
      }
      const selection=await dialog.showOpenDialog(win,{title:'Choose a project for phone AI tasks',properties:['openDirectory']});
      if(selection.canceled)return;
      const folder=selection.filePaths[0];
      if(!await confirm(win,`Allow AI tasks from ${device.name}?`,`${folder}\n\nThis phone can ask the background AI to edit project files and run commands using your PC provider. Approval lasts until revoked in Sync.`, 'Allow tasks'))return;
      return sync.local('project',{id:device.id,folder});
    }
    return sync.local(action, input);
  });
  const spinner = globalThis.zodexSpinner = taskbar(nativeImage);
  const working = new WeakSet();
  const observed = new WeakSet();
  ipcMain.on('zodex:working', (event, active, running) => {
    if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame?.url.startsWith('app://-/')) return;
    if (active) working.add(event.sender);
    else working.delete(event.sender);
    if (process.platform !== 'win32') return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (!observed.has(win)) {
      observed.add(win);
      const sender = event.sender;
      const clear = () => { working.delete(sender); spinner.stop(win); };
      sender.on('render-process-gone', clear);
      sender.on('did-start-navigation', (_, url, sameDocument, mainFrame) => {
        if (mainFrame && !sameDocument) clear();
      });
      win.once('closed', clear);
    }
    if (active && running) spinner.start(win);
    else spinner.stop(win);
  });
  // Include waiting/approval states, not only windows showing a running spinner.
  const active = () => sync?.busy() || BrowserWindow.getAllWindows().some(win => working.has(win.webContents)) || globalThis.zyloRetries?.busy() || sky?.isBusy();
  globalThis.zodexCloseWindow = closeHandler({ app, dialog }, active);
  const requireUpdateIdle = () => {
    if (active()) throw Error('Finish all active or pending AI work before updating. Zodex was not restarted.');
  };
  let busy = false;
  const handle = (action, fn) => ipcMain.handle('zodex:' + action, async (event, ...args) => {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !frame.url.startsWith('app://-/')) throw Error('Invalid app window.');
    if (busy) throw Error('Another workspace operation is running.');
    busy = true;
    try { return await fn(BrowserWindow.fromWebContents(event.sender), ...args); }
    finally { busy = false; }
  });
  const confirm = async (win, message, detail, action) => (await dialog.showMessageBox(win, {
    type: 'question', message, detail, buttons: ['Cancel', action], defaultId: 0, cancelId: 0
  })).response === 1;
  handle('preview', async (win, cwd, id) => {
    if (!id) throw Error('Select a checkpoint.');
    return snapshot(await repository(cwd), id);
  });
  for (const action of ['snapshot', 'restore']) handle(action, async (win, cwd, id, revision) => {
    const root = await repository(cwd);
    const restore = action === 'restore';
    if (restore && (!id || !revision)) throw Error('Preview this checkpoint before restoring.');
    if (!await confirm(win, restore ? 'Restore checkpoint files?' : 'Save a local file checkpoint?', root + '\n\n' +
      (restore ? 'Overwrite checkpoint paths and keep later files. Current files will be backed up first. Your Git index stays unchanged.' :
        'Includes tracked and non-ignored untracked files in a local Git ref. Requires an initial commit.'), restore ? 'Restore' : 'Save')) return null;
    return snapshot(root, restore ? id : undefined, restore ? revision : undefined);
  });
  handle('check', check);
  handle('update', async (win, version) => {
    if (process.platform !== 'win32' || !app.isPackaged) throw Error('Updates require packaged Windows Zodex.');
    requireUpdateIdle();
    const info = await check();
    requireUpdateIdle();
    if (!info.version || info.version !== version) throw Error('Release changed. Check again.');
    if (!await confirm(win, `Install Zodex ${version} from FJlevrais/Zodex?`, 'Finish active work first. Zodex will download the app package, quit and restart.', 'Update and restart')) return false;
    requireUpdateIdle();
    const file = path.join(process.resourcesPath, 'zodex-' + randomUUID() + '.download');
    let child;
    try {
      await download(info, file);
      requireUpdateIdle();
      child = spawn(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', swap], { detached: true, windowsHide: true, stdio: 'ignore',
          env: { ...process.env, ZY_PID: String(process.pid), ZY_EXE: process.execPath, ZY_NEXT: file, ZY_HASH: info.digest.slice(7) } });
      await require('node:events').once(child, 'spawn');
      child.unref();
      // Do not yield between this last activity check and quitting.
      requireUpdateIdle();
      app.quit();
      return true;
    } catch (err) {
      // A task may also start while Windows is launching the helper.
      try { child?.kill(); }
      finally { await fs.rm(file, { force: true }); }
      throw err;
    }
  });
}
// Windows tools add PATH in uppercase. A second spelling breaks Start-Process.
function windowsShellEnv(env) {
  const result = { ...env };
  for (const name of Object.keys(result)) {
    if (name.toUpperCase() === 'PATH' && name !== 'PATH') {
      result.PATH ??= result[name];
      delete result[name];
    }
  }
  if (result.TEMP && !Object.keys(result).some(name => name.toLowerCase() === 'npm_config_cache')) {
    result.npm_config_cache = path.join(result.TEMP, 'zodex-npm-cache');
  }
  return result;
}

module.exports = { register, snapshot, repository, releaseInfo, download, closeHandler, taskbar, windowsShellEnv };
