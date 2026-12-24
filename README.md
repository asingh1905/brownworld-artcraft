# ArtCraft on BrownWorld

**Live:** https://brownworld-artcraft.duckdns.org/

The **exact official ArtCraft web apps**, hosted on my server, with a small host page that saves files straight into each visitor's own **Google Drive** — not into a personal cloud of mine.

The apps are not cloned, reimplemented or hard-coded. The server downloads the latest official `*-web-*.zip` builds from the upstream [`storytold`](https://github.com/storytold) GitHub releases, serves them untouched, and updates them automatically. The host page itself is only a launcher and Google Drive bridge.

| | |
| --- | --- |
| ![ArtCraft home](docs/screenshots/home.png) | ![Google Drive sign-in view](docs/screenshots/drive.png) |
| **Home** — the 13 official apps, loaded from the live manifest | **Google Drive** — sign in with Google; files live in your own Drive |
| ![Official DeckCraft in the host workspace](docs/screenshots/deckcraft.png) | |
| **Official DeckCraft** — running in the same-origin host workspace (`?host=parent`) | **Gallery:** more real app screenshots are in [`docs/screenshots/apps/`](docs/screenshots/apps/) and [`apps-gallery.jpg`](docs/screenshots/apps-gallery.jpg) |

---

## The 13 official apps

All apps below are real upstream web releases (Rust → WebAssembly), served under `/apps/<app>/` and listed dynamically from `/api/apps` (generated from what is installed — versions are never hard-coded in the page):

**Creative / office**
- **PdfCraft** — PDF reader/editor
- **WordCraft** — word processor
- **GridCraft** — spreadsheet
- **DeckCraft** — presentations
- **PhotoCraft** — photo editor
- **VectorCraft** — vector art
- **LightCraft** — non-destructive photo editor
- **DesignCraft** — page & layout design
- **FigCraft** — interface design & prototyping
- **EffectCraft** — motion graphics & compositing
- **FilmCraft** — nonlinear video editor
- **SoundCraft** — digital audio workstation
- **CADCraft** — CAD & drafting

Each zip's `HOSTING.md` states the site is static and works under any path prefix (all URLs are relative). The official web apps also support a shared host bridge (`?host=parent`) from [`craft-web-host`](https://github.com/storytold/craft-libs/tree/main/crates/web-host), which this host page uses.

---

## How files work (Google Drive only)

- **Signed out:** every app runs in its normal browser mode — open and save files on your computer. Nothing touches this server's disk.
- **Signed in with Google:** the app runs framed with `?host=parent`. Its **Open / Save / Save As / Export** messages go to the host page, and the host uploads/downloads the bytes directly to a folder called **ArtCraft** in *your* Google Drive through the Google Drive API. The host also listens for unsaved-change (`dirty`) events and asks the app to save (`file.save`) so edits reach your Drive automatically where the app exposes the save command.
- **No personal cloud here:** there is **no user file database and no local file storage** on the server. The Node host is stateless apart from an encrypted HttpOnly session cookie that carries your Google refresh token + CSRF token; files live only in your Drive. The Node server proxies Drive API calls so tokens are never exposed to page scripts.
- **Scope:** `https://www.googleapis.com/auth/drive.file` — the host sees files created or opened by ArtCraft (stored under the `ArtCraft` folder), not your entire Drive. Change `driveScope` in `server/config.js` only if you understand the Google verification implications.

### Google sign-in / one-time setup for new deployments

On the live deployment, the OAuth client now accepts the redirect URI: `/api/me` reports `oauthReady:true`, and `/api/auth/google/start` redirects to Google's sign-in page with a Secure encrypted state cookie and `drive.file` scope. Click **Sign in with Google** to connect your Drive. (I could not complete the final Google consent screen myself because it needs your Google account/password; everything before that point is verified, and the full Drive save/open flow is covered by the mocked Google tests and real-app bridge test below.)

For a fresh deployment (or a different OAuth client), Google returns `redirect_uri_mismatch` until you add this exact URL in **Google Cloud Console → APIs & Services → Credentials → your OAuth 2.0 Client ID → Authorized redirect URIs**:

```
https://brownworld-artcraft.duckdns.org/auth/google/callback
```

The host probes Google automatically, decodes Google's `authError` response, shows the exact redirect URL in a setup note while it is rejected, and turns on the **Sign in with Google** button within ~12 seconds once accepted — no redeploy needed. Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `.env` (see [`.env.example`](.env.example)) when using another client. Until configured, all 13 apps still work standalone.

---

## Auto-updates (real apps + host repo)

Two systemd timers keep the deployment current without hard-coded versions:

1. **Official apps — `scripts/update_upstream_apps.sh` (hourly)**
   - Queries the latest GitHub release for each upstream app (uses authenticated `gh` when available, otherwise curl with optional `GITHUB_TOKEN`).
   - Downloads the official `*-web-<version>.zip`, checks it contains `index.html`, extracts it to `/home/ubuntu/artcraft-suite/releases/<app>/<version>`, atomically flips `/home/ubuntu/artcraft-suite/static/apps/<app>` to the new release, and removes older releases.
   - Rebuilds `static/apps/manifest.json` from what is **actually installed on disk**, so a temporary GitHub API hiccup never hides an installed app.
   - Source code inside the apps is never patched; it is the upstream release as published.
2. **This host repo — `scripts/self_update.sh` (every 5 minutes)**
   - `git fetch origin main`; if `main` moved, fast-forward pull, `npm install --omit=dev`, and restart `brownworld-artcraft.service`.
   - Rollback: `git reset --hard <good-commit>` and restart, or disable `artcraft-host-updater.timer`.

Templates for all services/timers are in [`deploy/`](deploy/). Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Architecture at a glance

```text
Browser
  ├─ Host page  /                     (vanilla ES module, warm paper UI)
  │    • manifest-driven app grid    ← /api/apps (live from disk manifest)
  │    • workspace /workspace/:app   → same-origin iframe /apps/:app/?host=parent
  │    • postMessage bridge           ready ↔ host, open → app, save → Drive, dirty, saved, handoff
  │    • Drive library /drive         → /api/drive/* (server-side Google API proxy)
  │
  ├─ Official ArtCraft WASM apps  /apps/<app>/…   (static, served directly by Nginx; untouched releases)
  │
  └─ Nginx (HTTPS)
       ├─ /apps/      → /home/ubuntu/artcraft-suite/static/apps (symlinks to release dirs)
       └─ /api,/auth,/ → Node host 127.0.0.1:4610
                            ├─ stateless AES-256-GCM encrypted session cookie (Google refresh token + CSRF)
                            ├─ OAuth 2.0 + Google Drive REST v3 (drive.file)
                            └─ no local file storage / no user database
```

- **No build step** on the host page (one CSS + one JS module); Lucide icons aren't needed.
- **Bridge contract** (verified against real DeckCraft): ready → host (`version:"1"`, `handoff`, `export`) → open → save (`name`, `bytes`, `saveAs`, `export`, `id?`) → saved (`id`) / dirty / failed / handoff. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Security:** portal responses use strict CSP (`script-src 'self'`, `frame-src 'self'`), nosniff, frame restrictions, HSTS; cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production; mutations require the per-session CSRF header; OAuth state is stored in an encrypted short-lived cookie; Drive file IDs are validated; tokens never reach browser JavaScript. Official static apps live in a separate Nginx location without the portal CSP (they are unmodified upstream pages with their own inline module loader).
- **Uploads:** stream from the official app → host → Google Drive through the server; capped at 256 MB (`.env` `MAX_UPLOAD_BYTES` + Nginx `client_max_body_size`), never written to disk.

---

## Run it yourself

Requirements: Node.js 22+, Nginx, Git, `gh` (optional but recommended for API rate limits), and `unzip`/`curl`. The official apps are prebuilt WASM bundles — no Rust toolchain needed unless you want to build upstream apps from source.

```bash
git clone https://github.com/asingh1905/brownworld-artcraft.git
cd brownworld-artcraft
npm install --omit=dev
cp .env.example .env
# edit .env: PUBLIC_URL, ARTCRAFT_STATIC_DIR, TOKEN_ENCRYPTION_KEY (generate with: openssl rand -hex 32)
# optional Google: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
./scripts/update_upstream_apps.sh        # downloads the latest official web releases + manifest
npm start                                 # host on http://127.0.0.1:4610 (serves /apps too in dev)
```

Add the Google redirect URI to your OAuth client and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` to enable Drive saving. Without them, every official app still launches and works with local browser files.

Production setup (systemd, Nginx, TLS, auto-update timers, notes on caching/gzip/WASM MIME) is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Templates: [`deploy/`](deploy/).

---

## Tests and verification

```bash
npm test
```

**6/6 portal tests passing** (`tests/portal.test.mjs`, mocked Google OAuth/Drive):

- manifest-driven app listing + strict portal headers (and official app route not under portal CSP)
- OAuth cookie session (encrypted, no raw token), Drive-only save/list/open/download, overwrite/Save-As/Export, rename, delete, CSRF required, **no files written to server disk**
- setup probe detects `redirect_uri_mismatch` and blocks broken sign-in
- unconfigured Google shows honest fallback
- upload size cap (413) and tampered session cookie rejection
- invalid Drive IDs and auth requirements

Manual/live verification on the deployment:

- All 13 official app pages return 200, their hashed JS/WASM assets return 200 with `application/wasm` for `.wasm`, through Nginx (verified with an HTTP asset audit across the live manifest).
- **11 of 13 apps rendered their real UI in headless Chrome** and were screenshotted: PdfCraft, WordCraft, GridCraft, DeckCraft, LightCraft, DesignCraft, FigCraft, EffectCraft, FilmCraft, SoundCraft and CADCraft (see `docs/screenshots/apps/`). Unhashed JS (EffectCraft/FilmCraft/LightCraft/SoundCraft) revalidates on every load so updates are picked up; FigCraft's hashed `.wasm.bin` is immutable and its boot glue revalidates.
- **PhotoCraft and VectorCraft:** their pages, boot modules and payloads all download correctly (PhotoCraft's gzip parts verified byte-for-byte via HTTP; VectorCraft's 229 MB site including fonts/icons served), but neither finished initializing inside the software-rendered headless Chrome test environment (no console errors; PhotoCraft stalls the same way on a bare Python static server, so it is not a hosting/header issue). Both are unmodified upstream releases; they need verification in a normal GPU WebGPU/WebGL2 browser. Their releases follow the same documented MIME/gzip/caching requirements enforced by Nginx.
- Official **DeckCraft** loaded in headless Chrome (WebGL2 fallback) and the real `craft-web-host` bridge was exercised: `deckcraft:ready` → host handshake → `open` → `file.save` command → `deckcraft:save` message (4,431 bytes, `saveAs:true`), confirming the host can drive real app saves for Drive auto-save.
- Host page rendered with zero console errors. Earlier in the session Google returned an encoded `redirect_uri_mismatch`; after fixing the probe to decode `authError` and once the redirect URI was accepted by Google Cloud, `/api/me` now reports `oauthReady:true`, the home page no longer shows the setup note, and `/api/auth/google/start` returns a 302 to Google sign-in with `HttpOnly; Secure; SameSite=Lax` state cookie and `drive.file` scope. Mocked tests verify detection of the mismatch state (`reason:"redirect_uri_mismatch"`, blocked start).
- Live cache policy verified by headers: content-hashed JS/WASM = immutable; unhashed JS/WASM such as EffectCraft/FilmCraft/LightCraft/SoundCraft and PhotoCraft parts = `no-cache` (so upstream updates are never hidden by stale browser cache).

---

## Honest limitations

- **Live Google Drive sign-in needs your interactive Google consent once:** the redirect URI is accepted and the button works, but I can't authenticate to your Google account from here. After signing in, the first save creates/updates a file in the `ArtCraft` folder in your Drive; the mocked Drive tests + real DeckCraft bridge verify the code path. If a write ever fails, check the error toast and `journalctl -u brownworld-artcraft.service`.
- **PhotoCraft and VectorCraft headless verification gap:** both are served exactly as upstream published and their assets load, but the headless software renderer used for screenshots stalled while initializing them. No source or headers were changed; do a real-browser check after GPU/WebGPU is available if those two are critical.
- `drive.file` scope only lets the host see files ArtCraft creates/opens (inside its `ArtCraft` folder). It does not browse your whole Drive unless the scope is broadened and the OAuth app is verified by Google.
- Autosave depends on each app implementing the shared `file.save` command and `save` bridge messages (all current web builds use `craft-web-host`; `file.save` verified on DeckCraft, other apps follow the same contract and fall back to Ctrl/⌘+S / File→Save). No document bytes are stored server-side; a save requires an internet connection and signed-in Google Drive.
- Only apps with official web release builds are included. **AniCraft** has no web asset in its latest release and **AutoCraft** has no published release, so they are not hosted.
- No local accounts, local cloud, or local file storage — by design, files belong to your Google Drive. Official app UI/UX and features are upstream's own (not modified).
- This is a personal/community host, not a verified enterprise service; no SLA. Google OAuth client verification may be required if you open the app to many external users.

---

## Repository layout

```
server/          Node 22 host: OAuth, encrypted sessions, Google Drive API proxy, manifest loader
public/          Human host page (HTML/CSS/one ES module) — launcher + host bridge + Drive library
scripts/         update_upstream_apps.sh (official apps), self_update.sh (repo auto-pull)
deploy/          systemd services/timers + Nginx example
docs/            ARCHITECTURE.md, DEPLOYMENT.md, screenshots
tests/           portal.test.mjs (6 tests, mocked Google)
THIRD_PARTY.md   upstream apps and licenses
```

## Credits & license

Official ArtCraft apps are open-source projects by **storytold** (MIT OR Apache-2.0) and are downloaded at deploy time; see [THIRD_PARTY.md](THIRD_PARTY.md). Host page and server code © 2026 Anshuman Singh, MIT — see [LICENSE](LICENSE).
