# PONYX3 — Black Neon Hybrid

PONYX3 is based on Open Vibe Coding. Vecode's design guidance and plugin source are retained and selected design-quality guidance is applied to the coding agent.

## Run locally

Requirements: Node.js 20+ and pnpm 9.

```bash
corepack pnpm install
corepack pnpm dev
```

## Configure AI

1. Open Settings → Model.
2. Keep **Google Gemini (default)** selected to use `gemini-3.5-flash-lite`.
3. Paste your Gemini API key into the API key field and save.
4. To use OpenRouter instead, manually choose **OpenRouter (manual)**, enter your OpenRouter API key, and set the model ID you want to use.

Keys are saved by the application in browser persistence. They are not embedded in source code or hosting environment variables (Netlify/bolt.new). Do not publish a browser app with a key you cannot afford to expose; for a public multi-user deployment, use a protected server-side proxy.

## Deployment

This is a Vite browser application. Build with:

```bash
corepack pnpm build
```

Deploy the generated `dist/` directory to a static host. The build and browser runtime have not been verified in this delivery because package installation was blocked by an unavailable npm registry connection.

## Important implementation status

See `PONYX3-HYBRID-STATUS.md` for what is implemented and what remains. In particular, the full four-tab PONYX3 navigation, separate Chat mode, full Tools hub, binary ZIP asset support, and visible per-action countdown still need implementation. Do not treat the included Vecode reference source as a fully wired plugin marketplace.

## PONYX3 navigation update
The app now separates Build and Chat into different saved conversations. Chat uses a no-project-tools mode, and user messages can be sent directly to Build using the button beneath each user bubble. Build also has a ZIP import control connected to the existing archive validation pipeline. Tools and Preview open the Build workspace.

The Tools destination is not yet the complete dedicated tools hub; see `PONYX3-HYBRID-STATUS.md` for the exact remaining limitations.
