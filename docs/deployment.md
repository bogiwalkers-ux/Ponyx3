# PONYX3 Deployment Guide

## Netlify (static web app)

The repository includes a Netlify configuration:

- Build command: `npm ci --no-audit --no-fund && npm run build`
- Publish directory: `dist`
- Node.js: `22.16.0`
- SPA fallback: `public/_redirects`

To deploy, import `bogiwalkers-ux/Ponyx3` from Git in Netlify and use the detected `netlify.toml` settings. For a manual deploy, run the commands below and upload the generated `dist/` directory.

```bash
npm ci --no-audit --no-fund
npm run build
```

The static Netlify build and SPA fallback are configured in the repository. A public Netlify deployment has not been verified by this guide.

## GitHub Pages

The Vite configuration supports a custom base path through `VITE_BASE_PATH`. However, this branch does not currently include a GitHub Pages deployment workflow. Do not treat GitHub Pages as an automated, configured deployment target.

For a manual project-site build, set `VITE_BASE_PATH` to the repository path (for example, `/Ponyx3/`) before running the production build, then publish the contents of `dist/`.

## Vercel

No Vercel project is currently linked to this repository. A Vercel deployment has not been configured or verified.

## AI provider keys and production networking

PONYX3 uses Bring Your Own Key. Provider keys entered in Settings are stored in the browser's local application storage. They are not supplied by Netlify build environment variables. Anyone with access to that browser profile may be able to access its stored credentials; this is not a server-side secret vault.

Direct browser calls to Gemini, OpenAI, Anthropic, and compatible providers depend on each provider allowing requests from the deployed origin (CORS).

**Vercel AI Gateway limitation:** the `/api/vercel-gateway` reverse proxy is configured only in Vite's development server. It is not included in the static Netlify output. The current same-origin Gateway URL therefore requires a separately deployed server-side proxy/function in production. Do not assume Vercel AI Gateway works on a static deployment until that backend route and streaming behavior have been implemented and tested. The required per-action model/tool timeout is five minutes, so a short-duration proxy is not an acceptable substitute.

For a public multi-user service, implement a server-side credential and authorization design rather than treating browser storage as shared secret storage.

## Native mobile builds

The responsive web app is covered by the browser smoke test at mobile and desktop viewport sizes. Native Tauri Android and iOS projects are not currently generated in `src-tauri/gen`, and this repository does not have Android/iOS build workflows. The `tauri:android:build` and `tauri:ios:build` package scripts alone do not mean those native apps are ready to build or distribute. Run and validate `tauri android init` / `tauri ios init` on a configured development machine before treating native mobile packaging as supported.

## Desktop releases

The repository has a Tauri release workflow for macOS (Apple Silicon and Intel), Linux, and Windows. Some platforms require signing secrets. See [configuration.md](./configuration.md).

## Local validation

```bash
npm ci --no-audit --no-fund
npm run lint
npm test
npm run build
npm run smoke:dist
```

The GitHub Actions validation workflow also runs TypeScript checks, unit tests, production build, bundle budget checks, distribution smoke tests, and browser smoke tests.
