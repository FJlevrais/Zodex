<p align="center">
  <img src="docs/showcase/zodex.png" alt="Zodex" width="180">
</p>

<h1 align="center">Zodex</h1>

<p align="center">
  <a href="https://github.com/FJlevrais/Zodex/releases/download/v2.3.4/Zodex-Setup-v2.3.4-win64.exe"><img alt="Download Windows x64 installer 2.3.4" src="https://img.shields.io/badge/Windows_x64-Install_2.3.4-5565dd?style=for-the-badge"></a>
  <a href="https://github.com/FJlevrais/Zodex/releases/download/android-16-rc/Zodex-Android-16.apk"><img alt="Download Android 9+ signed APK 1.12.2 RC" src="https://img.shields.io/badge/Android_9%2B-1.12.2_RC-167968?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="https://github.com/FJlevrais/Zodex/releases/download/v2.3.4/Zodex-Desktop-v2.3.4-win64.zip">Manual ZIP</a> ·
  <a href="https://github.com/FJlevrais/Zodex/releases/download/v2.3.4/SHA256SUMS.txt">SHA-256 checksums</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#fork-changelog">Fork changelog</a> ·
  <a href="docs/VERIFY.md">Build from source</a>
</p>

![Zodex Desktop demo](docs/demo.gif)

## What this fork adds

The biggest difference from [original Zodex](https://github.com/C00lkidReal/Zodex) is how you can work away from the desktop. **Your PC runs the coding agent and keeps the provider key.** Each paired phone gets its own navigation, drafts, and permissions.

### 01 · Build from Android

Enable **PC builds** for a paired phone to give each new build chat a project folder. Expand **Tools used** to inspect commands and results, then open the site in the phone’s browser. Recent builds appear under **Mobile chats** in the Windows sidebar.

### 02 · Review a restore before changing files

Open **Workspace → Checkpoints** in an idle local chat. **Resume copy** branches the conversation without changing the saved checkpoint. If you included project files, **Preview restore** shows the affected paths and diff. A change after review requires a fresh preview.

### 03 · Follow the work without a chorus of alerts

Open **Workspace → Agents** to see parent chats, elapsed time, and reported tokens. Open a thread or stop an active turn from the dashboard. Child completions stay silent; questions and errors still alert you.

| Also in this fork | Where to find it |
| --- | --- |
| Daily input, cached input, and output tokens by model for the last 31 active days, including subagents | **Workspace → Usage** |
| Context used and tokens remaining, when reported by the provider | Hover over the ring by the model picker |
| Shared files, device permissions, and individual phone revocation | **Workspace → Sync** |
| Provider changes without restarting; active requests keep their original settings | **Settings → Zylo Settings** |
| A choice to keep working or stop and quit when the last window closes during a task | Windows close button |

## Quick start

1. **Install on Windows x64.** Run the [installer](https://github.com/FJlevrais/Zodex/releases/download/v2.3.4/Zodex-Setup-v2.3.4-win64.exe) or extract the [ZIP](https://github.com/FJlevrais/Zodex/releases/download/v2.3.4/Zodex-Desktop-v2.3.4-win64.zip) into a fresh folder and launch `Codex.exe`. The installer is unsigned. [Verify your download](docs/VERIFY.md).
2. **Connect a provider.** In **Settings → Zylo Settings**, enter your OpenAI-compatible base URL and API key, choose a model, and save. You can start working on Windows here.
3. **Pair Android (optional).** Install the [signed Android 1.12.2 RC](https://github.com/FJlevrais/Zodex/releases/download/android-16-rc/Zodex-Android-16.apk) on Android 9+. On Windows, open **Workspace → Sync**, choose a connection, then select **Create & share → Pair Android**. Scan the single-use code within two minutes.
4. **Start a build.** Select **Enable PC builds** beside your phone and keep Zodex open on the PC. Try asking: *Build a landing page for a stargazing club and show me the project preview.*

**On mobile data or another Wi-Fi network?** Choose **Internet · No phone VPN**. This uses Tailscale Funnel on the PC. For a local connection, select your private network address. The Android RC is an opt-in test build pending physical-device verification. [Pairing, permissions, and networking →](docs/ANDROID.md)

<details>
<summary><strong>Upgrade or roll back Windows</strong></summary>

From **2.2.1 or earlier**, close Zodex and use the full installer or a fresh ZIP extraction. The 2.3.4 build includes OpenAI CLI 0.180.0 and matching external helpers. Your profile lives outside the installation in `~/.zodex` and `%APPDATA%\Zodex`.

For compatible releases, choose **Update** beside your profile. Zodex checks the fork’s stable release, verifies the application archive against GitHub’s SHA-256 digest, and restarts. To undo an app-only update, close Zodex and replace `resources/app.asar` with `resources/app.asar.previous`.

</details>

<details>
<summary><strong>What does a file checkpoint include?</strong></summary>

Save editor buffers first. File snapshots require a Git repository root with a commit. They capture tracked and non-ignored untracked files in local `refs/zodex/checkpoints/` trees. Submodule contents are excluded. Restoring keeps files created later and makes a pre-restore backup.

</details>

## Fork changelog

| Release | Changes in FJlevrais/Zodex |
| --- | --- |
| [Windows 2.3.4](https://github.com/FJlevrais/Zodex/releases/tag/v2.3.4) | Approval controls beside +, context circle left of the model picker, actual model names, broader context-usage support, validated full-file recovery, smoother launch animation and installer long-path fixes. [Changelog](CHANGELOG.md) |
| [Windows 2.3.3](https://github.com/FJlevrais/Zodex/releases/tag/v2.3.3) | Provider switching in the composer, corrected custom-provider routing, restored approval controls, and safer compaction with progress and cancellation. |
| [Windows 2.3.2](https://github.com/FJlevrais/Zodex/releases/tag/v2.3.2) | New Zodex logo for windows, the installer, executable, shortcuts and tray. Use the full installer to update all icons. |
| [Android 1.12.2 RC](https://github.com/FJlevrais/Zodex/releases/tag/android-16-rc) | Updated the launcher icon to match Windows. |
| [Windows 2.3.1](https://github.com/FJlevrais/Zodex/releases/tag/v2.3.1) | Fixed a main-process error when Windows taskbar overlays are unavailable during a task or on shutdown. |
| [Windows 2.3.0](https://github.com/FJlevrais/Zodex/releases/tag/v2.3.0) | Bundled the verified OpenAI CLI and matching helpers, connected the profile shortcut to this fork’s updater, added Android Sync to **Zylo Settings → Others**, and improved Skydive input and screen capture. |
| [Android 1.12.1 RC](https://github.com/FJlevrais/Zodex/releases/tag/android-15-rc) | Recovers missed project previews from saved replies and remembers which previews have opened. |
| [Android 1.12.0 RC](https://github.com/FJlevrais/Zodex/releases/tag/android-14-rc) | Added themed browser controls, editable website addresses, and AI-requested previews. |
| [Windows 2.2.1](https://github.com/FJlevrais/Zodex/releases/tag/v2.2.1) | Shipped restore previews, active-task quit confirmation, and Android Sync alongside the Workspace dashboard. |

[All fork releases →](https://github.com/FJlevrais/Zodex/releases)

---

**Guides** · [Android](docs/ANDROID.md) · [Optional Skydive setup](docs/SKYDIVE.md) · [Build and verify](docs/VERIFY.md) · [Installer source](installer/)

Maintained by [FJlevrais](https://github.com/FJlevrais) as an unofficial fork of [C00lkidReal/Zodex](https://github.com/C00lkidReal/Zodex). Not affiliated with OpenAI. The [MIT license](LICENSE) covers original Zodex code only. Codex Desktop and third-party components retain their own terms. The desktop build requires a valid Codex Desktop license. [Legal notice](LEGAL.md)
