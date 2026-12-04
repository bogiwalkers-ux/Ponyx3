# PONYX3 V7 — Diagnostics and Build Observability

This V7 package continues from the supplied V6 source. It does not replace the existing project architecture or remove existing project data/features.

## Changes

- Added a dedicated **Logs** workspace tab, designed for mobile and desktop.
- Logs browser `error` events and unhandled Promise rejections.
- Captures application `console.error` and `console.warn` while preserving the original browser console output.
- Persists the latest 500 application log entries in local storage; clear action removes the stored application log history.
- Collects Preview/Sandpack console output and compiler failures from the active project revision.
- Collects Build Agent tool calls and their corresponding tool results from conversation history, including failed tool results, tool names, inputs, outputs, and timestamps.
- Displays available file paths, line numbers, and stack traces to help identify where a problem originated.
- Records ZIP import success/failure and AI Repair start/completion/failure events.
- Added error/warning/info filters and diagnostic counters.

## Verification status

- TypeScript/TSX syntax parsing: passed for changed TSX files.
- ZIP archive integrity: checked when packaging.
- Full `npm run lint`, `npm test`, and `npm run build`: **not run**. Dependency installation did not complete in this environment because package registry access timed out. Do not interpret this package as having passed a production build or runtime browser test.

## Log coverage notes

Logs are retained locally in this browser profile (up to 500 application events). Preview logs are shown for the active Build project's current revision. Browser errors can include source file and line when the browser provides them; not every minified or cross-origin error exposes a precise source location.
- Existing presentation-complexity script: **failed on pre-existing oversized files** (`ChatPanel.tsx` and `WorkspacePanel.tsx`), not on the new Logs panel. The bundle-budget check could not run because no `dist/assets` exists before a successful build.
