# Skydive voice and Windows UI Automation

In **Skydive → Action speed**, choose Slow (0.5×), Normal (1×), Fast (2×) or Turbo (4×). The selection is remembered locally for typed and microphone requests. It scales cursor animation, typing and gaps between actions. Explicit waits and AI response time are independent of this setting.

For example: “Click the search field, replace its contents with blue flowers, then press Enter.” Keep the target visible on the display under the cursor. Direct clicks move the Windows pointer. If a clicked window loses focus, Skydive stops before sending further keyboard input.

Use Windows x64, PowerShell 5.1 or later and `uv` on PATH for a fresh install. Run from the repository root as the Windows user who will use Skydive:

```powershell
.\installer\setup-skydive.ps1
.\installer\setup-skydive.ps1 -CheckOnly
```

`-CheckOnly` works offline without `uv`. It checks the virtual environment, Python version, installed package metadata and four model SHA-256 hashes. It stops on the first error and writes no installation files. It does not test the microphone, load the model or interact with the desktop.

## Installation layout

- `~\.zodex-sky\runtime`: `uv` creates a Python 3.12 virtual environment only if the directory is absent. It installs `comtypes==1.5.1` for UI Automation, `pillow==13.0.0`, `numpy==2.5.5` and `faster-whisper==1.2.1` for local CPU transcription. Python patch versions and transitive dependencies can vary.
- `~\.zodex-sky\speech-model`: missing files come from [Systran/faster-whisper-base at ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66](https://huggingface.co/Systran/faster-whisper-base/tree/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66). The [setup script](../installer/setup-skydive.ps1) pins SHA-256 values for `config.json`, `model.bin`, `tokenizer.json` and `vocabulary.txt`. Downloads are verified before being moved into place.

Existing environments and model files are checked in place. If setup reports an incompatible or incomplete runtime, close Skydive and move the `runtime` directory aside as a backup before rerunning setup. For a hash mismatch, investigate and move aside only the affected file. Rerun `-CheckOnly` after setup.

Restart Zodex after installation. `SKY_PYTHON` and `SKY_MODEL` override the default interpreter and model directory in the app; the script always checks the default paths. Voice can use the microphone, and Skydive can send screen contents to your configured provider and interact with desktop controls through UI Automation.
