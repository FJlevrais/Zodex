"""Build 2.3.4 using the checksum-pinned public 2.3.3 runtime payload."""
import hashlib, importlib.util, sys, zipfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('packager',ROOT/'installer/package.py')
packager=importlib.util.module_from_spec(spec);spec.loader.exec_module(packager)
base=Path(sys.argv[1])
if hashlib.file_digest(base.open('rb'),'sha256').hexdigest()!='2fe3b1119934747a8463e3f75dba597bf13ca3cfd275f53713aac237b1e350e8':
    raise ValueError('Incorrect v2.3.3 base ZIP')
target=ROOT/'Zodex-Desktop-v2.3.4-win64.zip'
with zipfile.ZipFile(base) as source,zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as out:
    for item in source.infolist():
        name=item.filename
        data=source.read(item)
        if name.endswith('/resources/app.asar'):
            data=packager.rebuild(data)
            (ROOT/'Zodex-26.616.81150-cli180-sky2-app.asar').write_bytes(data)
        elif name.endswith('/README.txt'):
            data=data.replace(b'2.3.3',b'2.3.4')
        out.writestr(name.replace('Zodex-Desktop-v2.3.3-win64/','Zodex-Desktop-v2.3.4-win64/',1),data)
print(target)
