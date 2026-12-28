"""One-time upgrade of compatible Windows installations without an installer."""
import argparse
import json
import os
import struct
import subprocess
from pathlib import Path
from package import CLOUD_QUERIES, EMBEDDED, MODULES, ROOT, SKY, digest, guard_cloud, rebuild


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
    for name in SKY:
        if ROOT / 'sky' / name in EMBEDDED.values():
            continue
        if (resources / 'sky' / name).read_bytes() != (ROOT / 'sky' / name).read_bytes():
            raise SystemExit('Incompatible Skydive files. Use the full distribution.')
    updated = rebuild(original)
    read = entries(updated)
    verified = set(MODULES).union(CLOUD_QUERIES)
    for name in verified:
        source = EMBEDDED.get(name, ROOT / 'app' / name).read_bytes() if name in MODULES else previous(name)
        if read(name) != guard_cloud(name, source):
            raise SystemExit('Verification failed for ' + name)
    if original == updated:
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
    stage.replace(target)
    print('Updated. Start Zodex normally. Backup:', backup)


if __name__ == '__main__':
    main()
