# PONYX3 Hybrid Build Status

## Present in this source package

- Black-neon, dark, responsive React/Vite workspace.
- Build and separate Chat conversations, with Chat messages transferable to Build.
- Build prompt composer and ZIP import control.
- Settings-based provider/API-key configuration; Gemini is the fresh-install default and OpenRouter is manually selectable.
- AI agent tool loop, project file operations, CodeMirror editor, Sandpack/local preview, console diagnostics, logs, snapshots, project persistence, and ZIP export.
- ZIP archive reader includes binary-file encoding/decoding and tests for binary asset preservation.
- Per-model-turn and per-tool-execution AbortSignal deadline is set to five minutes.
- Tools destination includes working entry points for Files/Code Editor, Preview, Console, Logs, AI Repair, Import ZIP, and Export Project.

## Known limitations / not yet verified

- The Tools destination is a quick-links hub, not a fully independent advanced tool workspace for every utility.
- The five-minute action deadline is enforced through AbortSignal, but there is no visible per-action countdown; cancellation still depends on the provider/tool honoring the signal.
- ZIP import stores binary assets using an encoded project-file representation. Verify behavior with representative real image/font/media archives in a browser before relying on every asset type.
- Provider calls from the browser require providers/endpoints that permit browser CORS. Public multi-user deployments should use a protected server-side proxy.
- Production build, full unit tests, and real browser/Android runtime checks remain unverified in this delivery because dependency installation could not complete in the build environment.

## API-key storage

The API key is entered in PONYX3 Settings and persisted in browser storage. It is not embedded in the source or Netlify build settings by this package. Browser storage is not a secret vault: a user with access to the browser session can inspect their own key.
