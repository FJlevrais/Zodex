#requires -Version 5.1
[CmdletBinding()]
param([string]$Root = "$env:LOCALAPPDATA\Programs\Zodex", [string]$Archive)
$ErrorActionPreference = 'Stop'
$resources = Join-Path $Root 'resources'
$target = Join-Path $resources 'openai-cli'
if (!(Test-Path "$resources\app.asar")) { throw 'Zodex installation not found' }
if (Test-Path $target) { throw 'An official CLI package is already installed. Check its version before updating.' }
if (Get-Process Codex -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $Root 'Codex.exe') }) { throw 'Close Zodex first.' }
$stage = New-Item -ItemType Directory -Path (Join-Path $resources ([IO.Path]::GetRandomFileName()))
try {
    if (!$Archive) {
        $Archive = Join-Path $stage 'codex.tgz'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-win32-x64.tgz' -OutFile $Archive
    }
    $file = (Resolve-Path -LiteralPath $Archive).Path
    $stream = [IO.File]::OpenRead($file)
    $sha = [Security.Cryptography.SHA512]::Create()
    try {
        $digest = [Convert]::ToBase64String($sha.ComputeHash($stream))
        if ($digest -cne 'd2lvL89PG2IqUOoF66EeGOUP9swhXcXDrjcEUqf0oEwa6jUWbGGpi6pnZWugr4UsqsHNcPgMlA5JnHINRH6g0Q==') { throw 'CLI archive SHA-512 mismatch' }
        & tar.exe -xf $file -C $stage.FullName 'package/vendor/x86_64-pc-windows-msvc'
        if ($LASTEXITCODE) { throw 'CLI extraction failed' }
    } finally { $stream.Dispose(); $sha.Dispose() }
    $pkg = Join-Path $stage 'package\vendor\x86_64-pc-windows-msvc'
    foreach ($name in 'bin\codex.exe','bin\codex-code-mode-host.exe','codex-resources\codex-command-runner.exe','codex-resources\codex-windows-sandbox-setup.exe','codex-resources\voice\bin\codex-voice-host.exe') {
        $sig = Get-AuthenticodeSignature -LiteralPath (Join-Path $pkg $name)
        if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike 'CN="OpenAI OpCo, LLC",*') { throw "Invalid OpenAI signature: $name" }
    }
    [IO.Directory]::Move($pkg,$target)
    Write-Output "Verified and installed OpenAI CLI 0.180.0: $target"
} finally { Remove-Item -LiteralPath $stage.FullName -Recurse -Force }
