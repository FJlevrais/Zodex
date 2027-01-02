# Changelog

## 2.3.4 — 2027-01-02

### Improved

- Moved Manual approve, Auto approve, Full Access and custom approval controls beside the composer’s + button.
- Kept the context circle directly left of the model picker on one line.
- Show the selected provider model’s name instead of the generic “Custom” label.
- Added a larger launch logo, softer orbit, subtle loading sweep and brief fade into the workspace. Reduced-motion preferences are respected, with no artificial startup delay.

### Fixed

- Read current context usage from additional camelCase and snake_case token formats. Incomplete saved usage can now be restored rather than blocking recovery. Lifetime billing totals are never displayed as current context usage.
- Recover full-file diff views when an earlier Git object is unavailable by validating the current file against every affected hunk. Changed or stale content is rejected instead of showing an incorrect full-file view.
- Allow the existing disk fallback to read files in folders without Git metadata.
- Include the corrected Windows installer long-path handling in the release source and build.
- Bundle the reviewed file-view rendering, attachment-preview and per-chat provider-control corrections accumulated since 2.3.3.

### Installation

- Windows x64 installer and manual ZIP include the application and matching OpenAI CLI 0.180.0 helpers.
- The app-only update remains compatible with the 2.3.x runtime. Installations older than 2.3.0 require the full installer or ZIP.
- Close Zodex before installing. Setup refuses active Zodex processes and does not terminate them. User settings and conversations remain outside the application folder.
- Context percentages require token usage and context capacity reported by the provider; missing values are not estimated.
- Windows packages are unsigned. Compare downloads with SHA256SUMS.txt.

## 2.3.3

Provider switching in the composer, custom-provider routing for existing chats, restored approval controls, and safer compaction with progress, cancellation and optional early checkpoints.
