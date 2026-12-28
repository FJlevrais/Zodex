"""Windows build, using JDK 21 and Android SDK platform / build-tools 35."""
import hashlib, os, shutil, subprocess, sys, zipfile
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
version = ElementTree.parse('AndroidManifest.xml').getroot().attrib['{http://schemas.android.com/apk/res/android}versionCode']
apk = build / f'Zodex-Android-{version}.apk'

def run(*args):
    subprocess.run(list(map(str,args)),check=True)

if not key.exists() and '--init-signing' not in sys.argv:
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
run('javac','-encoding','UTF-8','-source','8','-target','8','-bootclasspath',boot,'-d',build/'classes',*Path('src').glob('*.java'))
run('jar','cf',build/'app.jar','-C',build/'classes','.')
run('java','-cp',tools/'lib/d8.jar','com.android.tools.r8.D8','--min-api','28','--lib',platform,'--output',build/'dex',build/'app.jar')
with zipfile.ZipFile(build/'raw.apk','a',zipfile.ZIP_DEFLATED) as out:
    out.write(build/'dex/classes.dex','classes.dex')
    out.write('desktop.html','assets/desktop.html')
run(tools/'zipalign.exe','-f','4',build/'raw.apk',build/'aligned.apk')
keydir.mkdir(exist_ok=True)
password = keydir/'android.dpapi'
if not key.exists() and not password.exists():
    run('powershell.exe','-NoProfile','-Command',"$ErrorActionPreference='Stop'\n$b=New-Object byte[] 32\n[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)\nConvertTo-SecureString ([Convert]::ToBase64String($b)) -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath \"$env:LOCALAPPDATA\\ZodexSigning\\android.dpapi\"")
os.environ['ZODEX_SIGN_PASS'] = subprocess.check_output(['powershell.exe','-NoProfile','-Command',
    '$ErrorActionPreference="Stop"\n$s=Get-Content "$env:LOCALAPPDATA\\ZodexSigning\\android.dpapi" | ConvertTo-SecureString\n[Net.NetworkCredential]::new("",$s).Password'],text=True).strip()
if not key.exists():
    run('keytool','-genkeypair','-keystore',key,'-storetype','PKCS12','-alias','zodex','-keyalg','RSA','-keysize','3072','-validity','12000','-dname','CN=Zodex Android','-storepass:env','ZODEX_SIGN_PASS')
signer = tools/'lib/apksigner.jar'
run('java','-jar',signer,'sign','--ks',key,'--ks-pass','env:ZODEX_SIGN_PASS','--out',apk,build/'aligned.apk')
del os.environ['ZODEX_SIGN_PASS']
run('java','-jar',signer,'verify','--verbose','--print-certs',apk)
run(tools/'zipalign.exe','-c','4',apk)
print(apk, hashlib.sha256(apk.read_bytes()).hexdigest())
