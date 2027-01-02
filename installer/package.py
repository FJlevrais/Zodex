import hashlib
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
BASE = 'Zodex-Desktop-v2.0.0-win64/'
OUTPUT = 'Zodex-Desktop-v2.3.4-win64'
EXPECTED = '79fba0c20121773b9b876f38bdd621ef1210d701849087bd36fed5950fd35f8f'
SKY = '''actions.py audio.js bindings.cjs brain.cjs center.svg chat.cjs cursor.svg flower.svg
index.html main.cjs OpenSky-LICENSE plan.cjs pointer.html preload.cjs speech.cjs speech.py
uia.py vision.cjs voice.js'''.split()
EMBEDDED = {'.vite/build/skydive.cjs': ROOT/'sky/main.cjs', '.vite/build/brain.cjs': ROOT/'sky/brain.cjs'}
EMBEDDED['webview/assets/zodex-icon.png'] = ROOT/'installer/appicon.png'
MODULES = list(EMBEDDED) + ['webview/index.html'] + ['.vite/build/' + name for name in
    'bootstrap.js worker.js compaction.cjs context-state.cjs main-CMg-5md_.js src-DBVh5FZA.js preload.js workspace.cjs mobile.cjs'.split()] + ['webview/assets/' + name for name in
    '''startup-guard.js diff-unified-DfJ2JT4f.js review-file-source-tab-BJ1NaCpq.js image-preview-dialog-CiGsa_Nf.js user-message-attachments-D3uG7ZJU.js thinking-shimmer-KTwIS_Hb.js local-conversation-turn-C0miEnOK.js commands.js composer-CQBq_Awk.js dropdown-Cq1gji_m.js flower.svg local-remote-selection-DRnEOc8g.js
    model-and-reasoning-dropdown-Dck20oeZ.js model-list-filter-BOpqDcyc.js picker.css picker.js
    thread-app-shell-chrome-Cuq8EJLE.js thread-context-inputs-B6tQCr7t.js
    zylo-settings.js zodex-release.js metrics.mjs workspace.mjs workspace.css context-policy.mjs context-controls.mjs provider-routing.mjs provider-menu.mjs thread-startup.mjs qrcode.mjs use-permissions-mode-H7h2gKaw.js
    app-main-CGDE2lG3.js appearance-settings-BqBN0lta.js galaxy2018.png galaxy2018-preview.png'''.split()]


def digest(data):
    return hashlib.sha256(data).hexdigest()


# Bind only the two background queries that the upstream bundle runs without
# checking login. Keep interactive cloud requests and provider traffic intact.
CLOUD_QUERIES = {
    'webview/assets/thread-context-inputs-B6tQCr7t.js': (b'try{return await bn.safeGet(`/wham/usage`)', b'null'),
    'webview/assets/sidebar-project-group-signals-D2VtGUgM.js': (b'try{return(await xe.safeGet(`/wham/tasks/list`', b'[]'),
}


def prepare_module(name, data):
    # The CLI defaults to the rollout's original provider on resume. Route local
    # starts/resumes/forks explicitly; leave remote hosts and other RPCs alone.
    if name == 'webview/assets/thread-context-inputs-B6tQCr7t.js':
        if b'`thread/start`,e,void 0,{prewarm:true}' in data:
            binding = b'import {prepareProviderRequest as zxProviderRequest,finishProviderRequest as zxProviderResult} from "./provider-routing.mjs";\n'
            if binding not in data:
                raise ValueError('Missing provider routing binding')
            return data
        changes = [
            (b'async sendRequest(e,t,n){if(this.dispatchMessage==null)',
             b'async sendRequest(e,t,n){t=await zxProviderRequest(this.hostId,e,t,id=>this.sendRequest(`thread/read`,{threadId:id,includeTurns:false}));if(this.dispatchMessage==null)'),
            (b'async prewarmThreadStart(e,t){if(this.dispatchMessage==null)',
             b'async prewarmThreadStart(e,t){e=await zxProviderRequest(this.hostId,`thread/start`,e);if(this.dispatchMessage==null)'),
            (b'this.dispatchMessage(`mcp-request`,{request:r,hostId:this.hostId}),i}async prewarmThreadStart',
             b'this.dispatchMessage(`mcp-request`,{request:r,hostId:this.hostId}),i.then(result=>zxProviderResult(this.hostId,e,t,result),error=>{zxProviderResult(this.hostId,e,t);throw error})}async prewarmThreadStart'),
            (b'this.dispatchMessage(`thread-prewarm-start`,{request:n,hostId:this.hostId}),r}emitRequestStartedEvent',
             b'this.dispatchMessage(`thread-prewarm-start`,{request:n,hostId:this.hostId}),r.then(result=>zxProviderResult(this.hostId,`thread/start`,e,result),error=>{zxProviderResult(this.hostId,`thread/start`,e);throw error})}emitRequestStartedEvent'),
        ]
        for original, replacement in changes:
            if data.count(replacement) == 1:
                continue
            if data.count(original) != 1:
                raise ValueError('Unsupported provider request client')
            data = data.replace(original, replacement)
        binding = b'import {prepareProviderRequest as zxProviderRequest,finishProviderRequest as zxProviderResult} from "./provider-routing.mjs";\n'
        if binding not in data:
            data = binding + data
    if name == 'webview/assets/model-and-reasoning-dropdown-Dck20oeZ.js':
        original = b'children:[G,K,Z,Q]'
        replacement = b'children:[G,K,T.jsx(zxProviderMenu,{Submenu:D,disabled:U,onClose:()=>{R?.(false)}}),Z,Q]'
        if data.count(replacement) != 1:
            if data.count(original) != 1:
                raise ValueError('Unsupported provider dropdown')
            data = data.replace(original, replacement)
        binding = b'import {ProviderMenu as zxProviderMenu} from "./provider-menu.mjs";\n'
        if binding not in data:
            data = binding + data
    if name == '.vite/build/src-DBVh5FZA.js':
        # Chrome's native host has a separate resolver from desktop chat. Only
        # select the app's own package, never an arbitrary environment override.
        changes = [
            (b'function ZB(e){return LM(e.resourcesPath)??',
             b'function ZB(e){return QB(e.resourcesPath,[`openai-cli`,`bin`,`codex.exe`])??LM(e.resourcesPath)??'),
            # Leave enough time for the Windows performance counters to start.
            (b'iR(e)],{encoding:`utf8`,env:QC(process.env),timeout:BL,maxBuffer:HL',
             b'iR(e)],{encoding:`utf8`,env:QC(process.env),timeout:Math.max(BL,12000),maxBuffer:HL'),
        ]
        for original, replacement in changes:
            if data.count(replacement) == 1:
                continue
            if data.count(original) != 1:
                raise ValueError('Unsupported Windows desktop runtime')
            data = data.replace(original, replacement)
        return data
    if name not in CLOUD_QUERIES:
        return data
    query, fallback = CLOUD_QUERIES[name]
    binding = b'import {hasCloudAccount as zxCloudAccount} from "./thread-startup.mjs";\n'
    guarded = b'if(!await zxCloudAccount())return ' + fallback + b';' + query
    if binding in data and guarded in data:
        return data
    if data.count(query) != 1:
        raise ValueError('Unsupported cloud query in '+name)
    return binding + data.replace(query, guarded)


def rebuild(raw):
    _, size, _, length = struct.unpack_from('<4I', raw)
    header = json.loads(raw[16:16+length])
    start = 8 + size
    assets = header['files']['webview']['files']['assets']['files']
    header['files']['.vite']['files']['build']['files'].setdefault('workspace.cjs', {})
    assets.pop('zodex-settings.js', None)
    assets.pop('mobile-ui.mjs', None)
    changes = {}
    for name in MODULES:
        changes[name] = EMBEDDED.get(name, ROOT / 'app' / name).read_bytes()
        if name.startswith('.vite/build/'):
            header['files']['.vite']['files']['build']['files'].setdefault(name.split('/')[-1], {})
        if name.startswith('webview/assets/'):
            assets.setdefault(name.split('/')[-1], {})
    payload = bytearray()
    block = 4194304

    def visit(entries, prefix):
        for leaf, entry in entries.items():
            name = prefix + leaf
            if 'files' in entry:
                visit(entry['files'], name + '/')
            elif not entry.get('unpacked') and 'link' not in entry:
                if name not in changes:
                    offset = start + int(entry['offset'])
                if name in changes or name in CLOUD_QUERIES:
                    data = changes.pop(name) if name in changes else raw[offset:offset+entry['size']]
                    data = prepare_module(name, data)
                    entry['integrity'] = dict(algorithm='SHA256', hash=digest(data), blockSize=block,
                        blocks=[digest(data[pos:pos+block]) for pos in range(0,len(data),block)])
                else:
                    data = raw[offset:offset+entry['size']]
                entry.update(size=len(data), offset=str(len(payload)))
                payload.extend(data)

    visit(header['files'], '')
    if changes:
        raise ValueError('Missing module')
    encoded = json.dumps(header, separators=(',', ':'), ensure_ascii=False).encode()
    padded = encoded + bytes(-len(encoded) % 4)
    return struct.pack('<4I', 4, len(padded)+8, len(padded)+4, len(encoded)) + padded + payload


def branded_exe(data, staging):
    # Only the pinned, unsigned Electron shell has these resource IDs.
    if digest(data) != '9fa3c69cba3dacc3bf70e5a824014f2899dfb6778dbe14724a1b815dbd94e32d':
        raise ValueError('Unknown Electron shell')
    import ctypes as c
    exe = Path(staging)/'Codex.exe'
    exe.write_bytes(data)
    ico = (ROOT/'installer/app.ico').read_bytes()
    group = bytearray(ico[:6])
    icons = {}
    ids = {256:1,128:15,64:16,48:17,32:18,24:19,16:20}
    for pos in range(6, 6+16*struct.unpack_from('<H', ico, 4)[0], 16):
        size, offset = struct.unpack_from('<II', ico, pos+8)
        rid = ids[ico[pos] or 256]
        icons[rid] = ico[offset:offset+size]
        group.extend(ico[pos:pos+12] + struct.pack('<H',rid))
    if set(icons) != set(ids.values()):
        raise ValueError('Incomplete Windows icon')
    k = c.WinDLL('kernel32', use_last_error=True)
    k.BeginUpdateResourceW.restype = c.c_void_p
    handle = c.c_void_p(k.BeginUpdateResourceW(str(exe), False))
    if not handle: raise c.WinError(c.get_last_error())
    try:
        for rid, image in icons.items():
            if not k.UpdateResourceW(handle, 3, rid, 1033, image, len(image)):
                raise c.WinError(c.get_last_error())
        if not k.UpdateResourceW(handle, 14, 'IDR_MAINFRAME', 1033, bytes(group), len(group)):
            raise c.WinError(c.get_last_error())
    except BaseException:
        k.EndUpdateResourceW(handle, True)
        raise
    if not k.EndUpdateResourceW(handle, False): raise c.WinError(c.get_last_error())
    return exe.read_bytes()


def build(path, archive=None):
    with path.open('rb') as stream, tempfile.TemporaryDirectory() as staging:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1048576), b''):
            checksum.update(chunk)
        if checksum.hexdigest() != EXPECTED:
            raise ValueError('Incorrect base ZIP')
        stream.seek(0)
        resources = Path(staging) / 'resources'
        resources.mkdir()
        (resources / 'app.asar').touch()
        command = ['powershell.exe', '-NoProfile', '-File', str(ROOT/'installer/setup-cli.ps1'), '-Root', staging]
        if archive:
            command.extend(['-Archive', str(archive)])
        subprocess.run(command, check=True)
        with zipfile.ZipFile(stream) as source, zipfile.ZipFile(OUTPUT+'.zip','w',zipfile.ZIP_DEFLATED,compresslevel=6) as out:
            for item in source.infolist():
                name = item.filename.removeprefix(BASE)
                if name.lower() in ('resources/codex.exe','resources/codex-command-runner.exe','resources/codex-windows-sandbox-setup.exe'):
                    continue
                data = source.read(item)
                if name == 'resources/app.asar':
                    data = rebuild(data)
                    Path('Zodex-26.616.81150-cli180-sky2-app.asar').write_bytes(data)
                elif name == 'Codex.exe':
                    data = branded_exe(data, staging)
                elif name == 'resources/codex-tray.ico':
                    data = (ROOT/'installer/app.ico').read_bytes()
                elif name == 'resources/default_app/icon.png':
                    data = (ROOT/'installer/appicon.png').read_bytes()
                elif name == 'README.txt':
                    data = data.replace(b'2.0.0',b'2.3.4').replace(b'Zylo API',b'Zylo Settings')
                out.writestr(OUTPUT+'/'+name, data)
            for file in sorted((resources/'openai-cli').rglob('*')):
                if file.is_file():
                    out.write(file, OUTPUT+'/'+file.relative_to(staging).as_posix())
            for file in ['installer/setup-skydive.ps1','docs/SKYDIVE.md']:
                out.write(ROOT/file, OUTPUT+'/'+file)
            for name in SKY:
                out.writestr(OUTPUT+'/resources/sky/'+name, (ROOT/'sky'/name).read_bytes())


if __name__ == '__main__':
    build(Path(sys.argv[1]), *sys.argv[2:])
