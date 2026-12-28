"""Windows build, using JDK 21 and Android SDK platform / build-tools 35."""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, zipfile
from pathlib import Path
from xml.etree import ElementTree

root = Path(__file__).resolve().parent
os.chdir(root)
local = Path(os.environ['LOCALAPPDATA'])
sdk = Path(os.environ.get('ANDROID_HOME', local / 'ZodexAndroidSDK'))
tools = sdk / 'build-tools/35.0.0' if (sdk / 'build-tools/35.0.0').exists() else sdk / 'android-15'
platform = sdk / 'platforms/android-35/android.jar' if (sdk / 'platforms').exists() else sdk / 'android-35/android.jar'
build = root / 'build'
keydir = local / 'ZodexSigning'
key = keydir / 'android.p12'
parser = argparse.ArgumentParser(description=__doc__)
mode = parser.add_mutually_exclusive_group()
mode.add_argument('--init-signing', action='store_true', help='Initialize signing for a new distribution only')
mode.add_argument('--check', action='store_true', help='Validate release inputs without building or signing')
parser.add_argument('--tag', help='Require this Android release tag to match the manifest')
args = parser.parse_args()

manifest = ElementTree.parse('AndroidManifest.xml').getroot()
ns = '{http://schemas.android.com/apk/res/android}'
version = manifest.get(ns+'versionCode', '')
name = manifest.get(ns+'versionName', '')
package = manifest.get('package')
if package != 'io.github.fjlevrais.zodex' or not re.fullmatch('[1-9][0-9]{0,8}', version) or not name.strip():
    sys.exit('Invalid Android package, versionCode or versionName.')
if manifest.find('uses-sdk').get(ns+'minSdkVersion') != '28':
    sys.exit('Manifest minSdkVersion must match D8 --min-api 28.')
if args.tag is not None and args.tag != f'android-{version}':
    sys.exit(f'Expected release tag android-{version}.')
apk = build / f'Zodex-Android-{version}.apk'

def run(*args):
    subprocess.run(list(map(str,args)),check=True)

def render_chat():
    html=Path('chat.html').read_text(encoding='utf-8')
    if html.count('<!--icons-->') != 1:
        sys.exit('Expected one icon placeholder in chat.html.')
    icons=[]
    for icon,asset in dict(send='arrow-up-D8p6izYM',new='compose-DJxy0j47',settings='settings.cog-CgM7a4Fu',
                           folder='folder-rpqzYGXT',plus='plus-B7s7D1ZB',copy='copy-zXL24462',chat='chat-CTIRYpF7').items():
        file='app/webview/assets/'+asset+'.js'
        source=(Path('..')/file).read_bytes() if (Path('..')/file).exists() else subprocess.check_output(['git','show','HEAD:'+file])
        box=re.search(r'viewBox:`([0-9. ]+)`',source.decode())
        paths=re.findall(r'd:`(M[0-9A-Za-z., -]+)`',source.decode())
        if not box or not paths: raise ValueError(asset)
        icons.append(f'<symbol id="i-{icon}" viewBox="{box.group(1)}" fill="currentColor">'+''.join(f'<path fill-rule="evenodd" d="{p}"/>' for p in paths)+'</symbol>')
    return html.replace('<!--icons-->',''.join(icons))

html = render_chat()
if not Path('../assets/logo.png').is_file():
    sys.exit('Missing assets/logo.png.')
if args.check:
    print(f'{package} {name}: android-{version} / {apk.name}')
    sys.exit(0)
password = keydir/'android.dpapi'
if key.exists() != password.exists():
    sys.exit('Incomplete signing identity. Restore both android.p12 and android.dpapi.')
initialize = not key.exists() and args.init_signing
if not key.exists() and not initialize:
    sys.exit('Restore your signing key, or use --init-signing once for a NEW application.')
if not tools.exists() or not platform.exists():
    sys.exit('Install SDK platform 35 and build tools 35.0.0 and set ANDROID_HOME.')
if build.exists():
    shutil.rmtree(build)
for folder in ['classes','res/drawable-nodpi','dex']:
    (build/folder).mkdir(parents=True)
shutil.copyfile('../assets/logo.png',build/'res/drawable-nodpi/logo.png')
run(tools/'aapt2.exe','compile','--dir',build/'res','-o',build/'resources.zip')
run(tools/'aapt2.exe','link','-I',platform,'--manifest','AndroidManifest.xml','-o',build/'raw.apk',build/'resources.zip')
boot = os.pathsep.join(map(str, [tools/'core-lambda-stubs.jar',platform]))
run('javac','-encoding','UTF-8','-source','8','-target','8','-bootclasspath',boot,'-d',build/'classes',*sorted(Path('src').glob('*.java')))
# ZipInfo defaults to the ZIP epoch rather than the local filesystem mtime.
with zipfile.ZipFile(build/'app.jar','w') as jar:
    for file in sorted((build/'classes').rglob('*.class')):
        jar.writestr(zipfile.ZipInfo(file.relative_to(build/'classes').as_posix()),file.read_bytes())
run('java','-cp',tools/'lib/d8.jar','com.android.tools.r8.D8','--min-api','28','--lib',platform,'--output',build/'dex',build/'app.jar')
if list((build/'dex').glob('*.dex')) != [build/'dex/classes.dex']:
    sys.exit('Expected exactly one classes.dex.')
with zipfile.ZipFile(build/'raw.apk','a') as out:
    out.writestr(zipfile.ZipInfo('classes.dex'),(build/'dex/classes.dex').read_bytes(),zipfile.ZIP_DEFLATED)
    out.writestr(zipfile.ZipInfo('assets/chat.html'),html,zipfile.ZIP_DEFLATED)
run(tools/'zipalign.exe','-f','4',build/'raw.apk',build/'aligned.apk')
keydir.mkdir(exist_ok=True)
if initialize:
    run('powershell.exe','-NoProfile','-Command',"$ErrorActionPreference='Stop'\n$b=New-Object byte[] 32\n[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)\nConvertTo-SecureString ([Convert]::ToBase64String($b)) -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath \"$env:LOCALAPPDATA\\ZodexSigning\\android.dpapi\"")
os.environ['ZODEX_SIGN_PASS'] = subprocess.check_output(['powershell.exe','-NoProfile','-Command',
    '$ErrorActionPreference="Stop"\n$s=Get-Content "$env:LOCALAPPDATA\\ZodexSigning\\android.dpapi" | ConvertTo-SecureString\n[Net.NetworkCredential]::new("",$s).Password'],text=True).strip()
if initialize:
    run('keytool','-genkeypair','-keystore',key,'-storetype','PKCS12','-alias','zodex','-keyalg','RSA','-keysize','3072','-validity','12000','-dname','CN=Zodex Android','-storepass:env','ZODEX_SIGN_PASS')
signer = tools/'lib/apksigner.jar'
run('java','-jar',signer,'sign','--ks',key,'--ks-pass','env:ZODEX_SIGN_PASS','--out',apk,build/'aligned.apk')
del os.environ['ZODEX_SIGN_PASS']
run('java','-jar',signer,'verify','--verbose','--print-certs',apk)
run(tools/'zipalign.exe','-c','4',apk)
if not 0 < apk.stat().st_size <= 64*1024*1024:
    sys.exit('Signed APK exceeds the Android updater size limit.')
badging = subprocess.check_output([tools/'aapt2.exe','dump','badging',apk],encoding='utf-8')
if not badging.startswith(f"package: name='{package}' versionCode='{version}' versionName='{name}' "):
    sys.exit('Signed APK identity does not match the release manifest.')
digest = hashlib.sha256(apk.read_bytes()).hexdigest()
print(apk, digest)
# Optional REST quota fallback. Replace this asset only after publishing the versioned APK.
channel = build/'android-update.json'
channel.write_bytes(json.dumps(dict(code=int(version), size=apk.stat().st_size, digest='sha256:'+digest),
                               sort_keys=True, separators=(',', ':')).encode('ascii') + b'\n')
print(f'After publishing android-{version}, upload {channel} to the android-channel prerelease.')
