# Inspect and build v2.3.3

The packager updates the main icon resources of the hash-pinned unsigned Windows shell. The installer, tray and shortcuts use `installer/app.ico`. The app-only update changes the window icon; use the full installer to update external icons too.

Read [the wizard](../installer/ZodexSetupWizard.cs), [extraction and shortcut logic](../installer/ZodexSetupEngine.cs), [compiler script](../installer/build-setup.ps1) and [packaging script](../installer/package.py) before running the installer. The manual ZIP is the same payload without the wizard. Setup is unsigned. Do not disable Windows protections.

Close Zodex and its CLI tasks before installing. Setup refuses a running `Codex` or `Zodex` executable inside the chosen installation; it never stops processes. It extracts to a separate directory on the same volume, checks archive paths, entry lengths and required payload files, and checks running processes again before publishing files. Symbolic-link/junction installation paths are refused to preserve profile boundaries. Existing unrelated files are not removed.

Publication saves previous files before replacing them and rolls them back on ordinary extraction/write/move failures. If another lock or permission change prevents rollback, setup reports and retains a `.zodex-setup-…/previous` recovery directory: do not delete it until the old files are restored. This is not a power-loss-safe whole-directory transaction; keep Zodex closed until setup finishes and do not edit the target concurrently. `node --test tests/installer.test.cjs` compiles the real engine against tiny synthetic ZIPs in temporary folders, without installing the app or creating shortcuts.

Download `SHA256SUMS.txt` and your chosen file from the versioned GitHub release. In PowerShell compare the corresponding hash before running anything. Stop if it differs.

```powershell
Get-FileHash .\Zodex-Setup-v2.3.3-win64.exe -Algorithm SHA256
Get-FileHash .\Zodex-Desktop-v2.3.3-win64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

To rebuild, check out the desired fork revision and download the [v2.0.0 manual ZIP](https://github.com/C00lkidReal/Zodex/releases/tag/v2.0.0) to the repository root. Use Windows, Python 3.10+ and the .NET Framework 4.x compiler. From the root:

```powershell
python installer/package.py .\Zodex-Desktop-v2.0.0-win64.zip
.\installer\build-setup.ps1 -Zip .\Zodex-Desktop-v2.3.3-win64.zip
```

The packager verifies the public base ZIP, replaces listed app modules, and adds the listed Skydive files. It does not need a local installation or user profile. The compiled installer is under `installer/dist`. Compiler timestamps and compression versions can change output hashes. This is not a source build of the precompiled runtime. Review [Skydive](../sky/) before enabling voice: it can use the microphone, send screen contents to your configured provider and interact with your desktop.

## Updates for this fork

The build replaces the base CLI and sandbox helpers with the official Windows x64 OpenAI CLI 0.180.0 package. PowerShell and tar.exe are required. `setup-cli.ps1` downloads the pinned npm archive and checks SHA-512 and OpenAI signatures. Optionally pass the local npm archive as a second argument to `package.py` for an offline build.

Run `node --test tests/*.test.cjs` with Node 26. For each compatible release bump the version in `workspace.cjs`, the Updates page, changelog, installer and packager. The packager also emits `Zodex-26.616.81150-cli180-sky2-app.asar`. Attach that exact asset to a stable `vMAJOR.MINOR.PATCH` release on `FJlevrais/Zodex`. GitHub must report a SHA-256 digest. The updater compares version numbers, downloads only that asset and checks both digest and size. Use a new asset name for incompatible runtime or external helper changes. Versions before 2.3.0 require the full installation.
