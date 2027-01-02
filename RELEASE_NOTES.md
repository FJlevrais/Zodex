Zodex 2.3.4 improves the composer, context meter, file views and launch animation.

### What changed

- Approval controls now sit beside **+**. The context circle stays directly **left of the model picker**, on the same line.
- The model picker shows the selected model’s name instead of “Custom”, with searchable provider models and per-chat thinking controls.
- Context usage supports more provider token formats and restores incomplete saved usage. The meter uses current-request usage, never lifetime billing totals. Providers must report usage and context capacity for a percentage to appear.
- Full-file diff views can recover from missing Git objects after validating every affected hunk against the current file. Stale files are rejected, and disk fallback also works in folders without Git metadata.
- Launching has a larger logo, smoother orbit, subtle loading sweep and short fade into the workspace. Reduced-motion preferences are respected, without an artificial startup delay.
- Includes the corrected Windows installer handling for long dependency paths, plus file-view, attachment-preview and provider-routing corrections accumulated since 2.3.3.

### Downloads

- **Zodex-Setup-v2.3.4-win64.exe** — full Windows x64 installer.
- **Zodex-Desktop-v2.3.4-win64.zip** — the same runtime for manual extraction.
- **Zodex-26.616.81150-cli180-sky2-app.asar** — compatible application-only update for the 2.3.x runtime.
- **SHA256SUMS.txt** — checksums for all three downloads.

Close Zodex before installing; setup refuses running instances and never terminates them. Your settings and conversations remain outside the application folder. Versions before 2.3.0 need the full installer or ZIP. Windows packages are unsigned.

The Windows runtime and OpenAI CLI 0.180.0 helpers come from the checksum-verified public 2.3.3 package. No personal profile or local installation data is bundled. Android is unchanged.

### Validation

145 tests passed, including installer rollback and long-path checks, provider routing, context normalization, full-file recovery and startup transitions. Twelve opt-in official-CLI integration tests were skipped. All 47 packaged modules match the release sources; ZIP CRC checks passed, and the installer’s embedded ZIP matches the manual download.

See [CHANGELOG.md](https://github.com/FJlevrais/Zodex/blob/v2.3.4/CHANGELOG.md) for the changelog.
