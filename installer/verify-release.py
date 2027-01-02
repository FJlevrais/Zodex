"""Verify the release ZIP, changed ASAR modules and file checksums."""
import hashlib, importlib.util, json, struct, subprocess, zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('packager',ROOT/'installer/package.py')
packager=importlib.util.module_from_spec(spec);spec.loader.exec_module(packager)
asar=ROOT/'Zodex-26.616.81150-cli180-sky2-app.asar'
raw=asar.read_bytes();_,size,_,length=struct.unpack_from('<4I',raw);header=json.loads(raw[16:16+length]);start=8+size
for name in packager.MODULES:
    node=header
    for part in name.split('/'):node=node['files'][part]
    content=raw[start+int(node['offset']):start+int(node['offset'])+node['size']]
    expected=packager.prepare_module(name,packager.EMBEDDED.get(name,ROOT/'app'/name).read_bytes())
    if content!=expected:raise ValueError('Packaged module differs from release source: '+name)
    if node['integrity']['hash']!=hashlib.sha256(content).hexdigest():raise ValueError('Module integrity mismatch: '+name)
    if name.endswith(('.js','.mjs','.cjs')):
        result=subprocess.run(['node','--check','--input-type=module'],input=content,capture_output=True)
        if result.returncode:raise ValueError('Module syntax failure: '+name+' '+result.stderr.decode(errors='replace'))
with zipfile.ZipFile(ROOT/'Zodex-Desktop-v2.3.4-win64.zip') as archive:
    if archive.testzip() is not None:raise ValueError('ZIP CRC failed')
    packed=archive.read('Zodex-Desktop-v2.3.4-win64/resources/app.asar')
    if packed!=raw:raise ValueError('Manual ZIP and app-only update differ')
files=[asar,ROOT/'Zodex-Desktop-v2.3.4-win64.zip',ROOT/'installer/dist/Zodex-Setup-v2.3.4-win64.exe']
checks=[]
for file in files:
    with file.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
    checks.append(digest+'  '+file.name)
(ROOT/'SHA256SUMS.txt').write_text('\n'.join(checks)+'\n',encoding='ascii')
print(json.dumps({'verifiedModules':len(packager.MODULES),'zipCRC':'passed','sourcesAndPayload':'identical','checksums':checks}))
