"""One-time upgrade of compatible Windows installations without an installer."""
import argparse
import json
import os
import struct
import subprocess
from pathlib import Path
from package import CLOUD_QUERIES, EMBEDDED, MODULES, ROOT, SKY, digest, prepare_module, rebuild


def entries(data):
    _, size, _, length = struct.unpack_from('<4I', data)
    header = json.loads(data[16:16 + length])

    def read(name):
        entry = header
        for part in name.split('/'):
            entry = entry['files'][part]
        start = 8 + size + int(entry['offset'])
        return data[start:start + entry['size']]

    return read


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(os.environ['LOCALAPPDATA']) / 'Programs/Zodex')
    parser.add_argument('--apply', action='store_true', help='Replace app.asar after closing Zodex')
    args = parser.parse_args()
    resources = args.root / 'resources'
    target = resources / 'app.asar'
    original = target.read_bytes()
    previous = entries(original)
    if json.loads(previous('package.json'))['version'] != '26.616.81150' or b'Zodex' not in previous('.vite/build/bootstrap.js'):
        raise SystemExit('Not a compatible Zodex installation.')
    known_assets = {
        'actions.py': 'e0680aaf4d1e886043455d4cc9fb4df8eedf16696cb6b931c531976446363a1f',
        'plan.cjs': 'a9de22fd3ae2c64f727dea1a5678bef94063483557d0d7a60f64cfc9d1c160b2',
        'vision.cjs': ('64b407eed7b7e60b736dcdb31fb9210b2c3678d3adf4f0e0022aabc5ccaa8b84',
                       '5fe077285aa4b50df989426aad4e778d4eb3a27ea382c236b6d35111e5def2b0'),
    }
    assets = []
    for name in SKY:
        if ROOT / 'sky' / name in EMBEDDED.values():
            continue
        path = resources / 'sky' / name
        before, after = path.read_bytes(), (ROOT / 'sky' / name).read_bytes()
        if before != after:
            known = known_assets.get(name, ())
            if digest(before) not in ((known,) if isinstance(known, str) else known):
                raise SystemExit('Incompatible Skydive file: ' + name)
            assets.append((path, before, after))
    updated = rebuild(original)
    read = entries(updated)
    verified = set(MODULES).union(CLOUD_QUERIES)
    for name in verified:
        source = EMBEDDED.get(name, ROOT / 'app' / name).read_bytes() if name in MODULES else previous(name)
        if read(name) != prepare_module(name, source):
            raise SystemExit('Verification failed for ' + name)
    if original == updated and not assets:
        print('Already updated.')
        return
    print('Verified', len(verified), 'modules. SHA-256:', digest(updated))
    if not args.apply:
        print('Check only. Close Zodex and run with --apply to install.')
        return
    env = dict(os.environ, ZY_EXE=str((args.root / 'Codex.exe').resolve()))
    subprocess.run(['powershell.exe', '-NoProfile', '-Command',
                    'if (Get-Process Codex -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:ZY_EXE }) { throw "Close Zodex first" }'],
                   env=env, check=True)
    backup = resources / ('app.asar.' + digest(original)[:12] + '.bak')
    if not backup.exists():
        backup.write_bytes(original)
    if backup.read_bytes() != original or target.read_bytes() != original:
        raise SystemExit('Backup or installation changed. Aborting.')
    stage = resources / 'app.asar.next'
    stage.write_bytes(updated)
    if stage.read_bytes() != updated:
        raise SystemExit('Staged package failed verification.')
    replaced = []
    try:
        for path, before, after in assets:
            saved = path.with_name(path.name + '.' + digest(before)[:12] + '.bak')
            if not saved.exists():
                saved.write_bytes(before)
            pending = path.with_suffix(path.suffix + '.next')
            pending.write_bytes(after)
            if saved.read_bytes() != before or path.read_bytes() != before or pending.read_bytes() != after:
                raise SystemExit('Skydive asset verification failed: ' + path.name)
            pending.replace(path)
            replaced.append((path, before))
        stage.replace(target)
    except BaseException:
        for path, before in reversed(replaced):
            path.write_bytes(before)
        raise
    print('Updated. Start Zodex normally. Backup:', backup)


if __name__ == '__main__':
    main()
