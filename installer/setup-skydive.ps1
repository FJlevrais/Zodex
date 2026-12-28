#requires -Version 5.1
[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$root = Join-Path $HOME '.zodex-sky'
$runtime = Join-Path $root 'runtime'
$python = Join-Path $runtime 'Scripts\python.exe'
$model = Join-Path $root 'speech-model'
$packages = @('comtypes==1.5.1', 'pillow==13.0.0', 'numpy==2.5.5', 'faster-whisper==1.2.1')
$revision = 'ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66'
$hashes = [ordered]@{
    'config.json'    = '56A6D8110D311F19C8F0471E562832C7527F146B567275BFCA59FCF7C184DA9A'
    'model.bin'      = 'D01C3014881C9C6F3133C182F3D2887EB6CA1C789A7538C5C007196857A0A6A9'
    'tokenizer.json' = 'FB7B63191E9BB045082C79FD742A3106A12C99513AB30DF4A0D47FA6CB6FD0AB'
    'vocabulary.txt' = '34CE3FE1C5041027B3F8D42912270993F986DBC4BB34CF27F951E34A1E453913'
}

function Confirm-Runtime {
    if (!(Test-Path -LiteralPath $python -PathType Leaf)) { throw "Missing $python" }
    # Only inspect metadata: importing UIA can generate COM wrappers on disk.
    $check = @'
import sys
from pathlib import Path
from importlib.metadata import version, PackageNotFoundError
if sys.version_info[:2] != (3, 12) or sys.prefix == sys.base_prefix or Path(sys.prefix) != Path(sys.argv[1]):
    sys.exit('Expected a Python 3.12 virtual environment at ' + sys.argv[1])
print('Python', sys.version.split()[0], sys.prefix)
for pin in sys.argv[2:]:
    name, expected = pin.split('==')
    try:
        actual = version(name)
    except PackageNotFoundError:
        actual = 'missing'
    if actual != expected:
        sys.exit(f'Expected {pin}, found {actual}')
    print(pin)
'@
    & $python -I -B -c $check $runtime @packages
    if ($LASTEXITCODE -ne 0) { throw "Runtime verification failed: $runtime" }
}

function Confirm-Hash($Path, $Expected) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Missing file: $Path" }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    if ($actual -ne $Expected) { throw "SHA256 mismatch: $Path (expected $Expected, got $actual)" }
    Write-Output "SHA256 OK: $Path"
}

# Validate existing components before creating anything.
$hasRuntime = Test-Path -LiteralPath $runtime
if ($hasRuntime -or $CheckOnly) { Confirm-Runtime }
$missing = @()
foreach ($name in $hashes.Keys) {
    $target = Join-Path $model $name
    if ($CheckOnly -or (Test-Path -LiteralPath $target)) {
        Confirm-Hash $target $hashes[$name]
    } else {
        $missing += $name
    }
}
if ($CheckOnly) { return }

if (!$hasRuntime) {
    $uv = (Get-Command uv -CommandType Application).Source
    [IO.Directory]::CreateDirectory($root) | Out-Null
    New-Item -ItemType Directory -Path $runtime | Out-Null
    & $uv venv --no-config --python 3.12 $runtime
    if ($LASTEXITCODE -ne 0) { throw 'uv venv failed' }
    & $uv pip install --no-config --python $python @packages
    if ($LASTEXITCODE -ne 0) { throw 'uv pip install failed' }
    Confirm-Runtime
}

foreach ($name in $missing) {
    [IO.Directory]::CreateDirectory($model) | Out-Null
    $temp = Join-Path $model ([IO.Path]::GetRandomFileName())
    $url = "https://huggingface.co/Systran/faster-whisper-base/resolve/$revision/$name"
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temp
        Confirm-Hash $temp $hashes[$name]
        # Same-volume move fails if the destination appeared during download.
        [IO.File]::Move($temp, (Join-Path $model $name))
    } finally {
        if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
    }
}
