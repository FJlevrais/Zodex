# Inspect and build v2.3.4

The packager updates the main icon resources of the hash-pinned unsigned Windows shell. The installer, tray and shortcuts use `installer/app.ico`. The app-only update changes the window icon; use the full installer to update external icons too.

Read [the wizard](../installer/ZodexSetupWizard.cs), [extraction and shortcut logic](../installer/ZodexSetupEngine.cs), [compiler script](../installer/build-setup.ps1) and [packaging script](../installer/package.py) before running the installer. The manual ZIP is the same payload without the wizard. Setup is unsigned. Do not disable Windows protections.

Close Zodex and its CLI tasks before installing. Setup refuses a running `Codex` or `Zodex` executable inside the chosen installation; it never stops processes. It extracts to a separate directory on the same volume, checks archive paths, entry lengths and required payload files, and checks running processes again before publishing files. Symbolic-link/junction installation paths are refused to preserve profile boundaries. Existing unrelated files are not removed.

Publication saves previous files before replacing them and rolls them back on ordinary extraction/write/move failures. If another lock or permission change prevents rollback, setup reports and retains a `.zodex-setup-…/previous` recovery directory: do not delete it until the old files are restored. This is not a power-loss-safe whole-directory transaction; keep Zodex closed until setup finishes and do not edit the target concurrently. `node --test tests/installer.test.cjs` compiles the real engine against tiny synthetic ZIPs in temporary folders, without installing the app or creating shortcuts.

### Installer long-path fix

The original v2.3.3 wizard could fail with Windows' 260-character file / 248-character directory limit: the temporary staging and backup paths made nested dependency names longer than the final install paths. Enabling the Windows long-path policy alone did not change the installer's legacy .NET Framework defaults. Version 2.3.4 includes the correction and bounded retries for transient cleanup locks.

The corrected engine initializes modern .NET path handling before file operations and uses extended-length Windows paths only at filesystem boundaries. Archive containment, profile protection, running-process comparisons and recovery messages keep ordinary canonical paths. It does not change the registry, require administrator access, or move staging onto another volume. Device-namespace destinations, reserved Windows device names and ambiguous trailing-dot/space components are refused.

Regression tests cover long dependency paths in staging, publication, backups, rollback and cleanup; a destination itself longer than 260 characters; traversal attempts; and junctions inside long paths. The compiler invocation deliberately needs no long-path manifest or companion `.exe.config` file: extended-length I/O does not depend on the machine-wide long-path policy. Rebuilding only the wizard with the release's existing ZIP leaves all application files unchanged. A rebuilt executable has a new SHA-256 checksum and must be identified separately from the original release asset.

Use the normal installation folder when possible. For an installation root itself over the process-launch path limit, “Launch now” uses existing Windows short-path aliases if available. If aliases are unavailable or Windows cannot start the application, the wizard reports the launch error without undoing the successful installation; choose a shorter folder. This does not imply every application component supports arbitrarily long installation roots.

To build 2.3.4 from the public 2.3.3 runtime, download `Zodex-Desktop-v2.3.3-win64.zip` (SHA-256 `2fe3b1119934747a8463e3f75dba597bf13ca3cfd275f53713aac237b1e350e8`) and run:

```powershell
node --test tests/installer.test.cjs
python installer/repackage-release.py .\Zodex-Desktop-v2.3.3-win64.zip
.\installer\build-setup.ps1 -Zip C:\path\to\Zodex-Desktop-v2.3.4-win64.zip
```

Download `SHA256SUMS.txt` and your chosen file from the versioned GitHub release. In PowerShell compare the corresponding hash before running anything. Stop if it differs.

```powershell
Get-FileHash .\Zodex-Setup-v2.3.4-win64.exe -Algorithm SHA256
Get-FileHash .\Zodex-Desktop-v2.3.4-win64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

To rebuild, check out the desired fork revision and download the [v2.0.0 manual ZIP](https://github.com/C00lkidReal/Zodex/releases/tag/v2.0.0) to the repository root. Use Windows, Python 3.10+ and the .NET Framework 4.x compiler. From the root:

```powershell
python installer/package.py .\Zodex-Desktop-v2.0.0-win64.zip
.\installer\build-setup.ps1 -Zip .\Zodex-Desktop-v2.3.4-win64.zip
```

The packager verifies the public base ZIP, replaces listed app modules, and adds the listed Skydive files. It does not need a local installation or user profile. The compiled installer is under `installer/dist`. Compiler timestamps and compression versions can change output hashes. This is not a source build of the precompiled runtime. Review [Skydive](../sky/) before enabling voice: it can use the microphone, send screen contents to your configured provider and interact with your desktop.

## Updates for this fork

The build replaces the base CLI and sandbox helpers with the official Windows x64 OpenAI CLI 0.180.0 package. PowerShell and tar.exe are required. `setup-cli.ps1` downloads the pinned npm archive and checks SHA-512 and OpenAI signatures. Optionally pass the local npm archive as a second argument to `package.py` for an offline build.

Run `node --test tests/*.test.cjs tests/*.test.mjs` with Node 26. Set `ZODEX_TEST_PYTHON` to a Python executable if the Windows `py` launcher is unavailable. For each compatible release bump the version in `workspace.cjs`, the Updates page, changelog, installer and packager. The packager also emits `Zodex-26.616.81150-cli180-sky2-app.asar`. Attach that exact asset to a stable `vMAJOR.MINOR.PATCH` release on `FJlevrais/Zodex`. GitHub must report a SHA-256 digest. The updater compares version numbers, downloads only that asset and checks both digest and size. Use a new asset name for incompatible runtime or external helper changes. Versions before 2.3.0 require the full installation.
