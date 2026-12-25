# Verification record — ArtCraft host

Date: 2026-12-25 (IST) / 2026-12-25 UTC  
Live: https://brownworld-artcraft.duckdns.org/  
Repo: https://github.com/asingh1905/brownworld-artcraft

This file records what was actually observed, with the exact gaps called out. No passing result is claimed here unless it was run after the final relevant edit.

## Automated tests

`npm test` → **8/8 passing** (`tests/portal.test.mjs`, mocked Google only):

1. Manifest-driven apps, local official logos, strict portal headers; static `/apps/` route not under portal CSP.
2. OAuth cookie session, encrypted cookie (raw refresh token absent), Drive-only save/list/open/download, update/Save-As/Export, rename/delete, CSRF required, no local file writes.
3. Google setup probe detects `redirect_uri_mismatch` and blocks sign-in redirect.
4. Unconfigured Google degrades clearly; apps remain usable.
5. Upload size cap (413) and tampered session cookie rejection.
6. Invalid Drive file ids / auth requirements.
7. Capability detection from `HOSTING.md`, local logo preference, size metadata.
8. Resumable streaming: 600-byte payload uploaded as chunks `[128,128,128,128,88]` with exact `Content-Range` values; final bytes equal; no files written; one active save gets 200 while simultaneous second when queue full gets 429.

## Live HTTP & asset checks

- `/api/health` → 200 with `{ok, service:'artcraft-host', commit, apps:13, memoryMb, activeUploads, queuedUploads}`. Idle memory observed ~60 MB.
- `/api/apps` → 13 entries, each with `version`, `sizeBytes`, `supportsDriveBridge`, `iconUrl=/app-icons/<id>.png|svg`. All 13 icon URLs returned 200 (cards rendered with 0 missing logos).
- All 13 app pages under `/apps/<id>/` returned 200; core JS and WASM assets returned 200. `.wasm` served as `application/wasm`; gzip enabled.
- Cache policy headers observed:
  - hashed `deckcraft-web-…_bg.wasm` → `Cache-Control: public, max-age=31536000, immutable`
  - unhashed `effectcraft_web.js` → `no-cache`
  - PhotoCraft part `…part-aa` → `no-cache`, `application/octet-stream`
  - `photocraft/index.html` → `no-cache`
- `GET /api/me` → `{authenticated:false, google:{configured:true, oauthReady:true, redirectUri:'https://brownworld-artcraft.duckdns.org/auth/google/callback', reason:''}}`.
- `GET /api/auth/google/start` → `302` to `accounts.google.com/o/oauth2/v2/auth` with `redirect_uri=https://brownworld-artcraft.duckdns.org/auth/google/callback`, `scope=openid email profile https://www.googleapis.com/auth/drive.file`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`, plus `set-cookie: artcraft_oauth=v1…; Max-Age=600; HttpOnly; Secure; SameSite=Lax`.
- Direct Google authorization URL probe returned `302` to `https://accounts.google.com/v3/signin/identifier` (normal sign-in, no `redirect_uri_mismatch`).

## Real browser end-to-end bridge test (localhost mock Google + real DeckCraft WASM)

The actual portal UI, production server code and real DeckCraft were exercised through a localhost proxy with a mock Google Drive (no real Google account needed):

- Signed-in header showed `mock@example.com`; `/workspace/deckcraft` ran with `?host=parent&author=Mock User`; controls Drive files / Open from computer / Save / Full screen / Hide bar present.
- `window.deckcraft.execute('file.save', {})` produced a `deckcraft:save` message; the host streamed the save to `/api/drive/save`; status showed **Saved to Drive**; mock Drive held `Presentation1.deckcraft` (4,372 bytes).
- `execute('shape.insert', …)` made the app dirty; host auto-save invoked `file.save` after ~2.6 s and updated the **same** file (mock `saves:1`, 4,514 bytes).
- `/drive` listed the file with Open/Save/Drive ↗/Rename/Delete; clicking Open went to `/workspace/deckcraft?file=mock-file-1`; filename label restored to `Presentation1.deckcraft` and the loader hid after `ready`.

This validates host-mode bridge JS, streaming save route, auto-save, Drive library and open-from-Drive together. Real Google consent remains an interactive user step (below).

## Loading overlay and workspace controls (browser)

- DesignCraft at 1440×1000: at 1 s host overlay visible with `Downloading DesignCraft…`, `1s`, `26.8 KB of ~118.8 MB loaded`, fill 5% (forces min 5% while bytes load); overlay hid after ~6.3 s when app removed its loader/set canvas size.
- DesignCraft at 390×844: overlay visible same; mobile loader screenshot saved.
- WordCraft at 390×844: opened, loader hid when app booted; workspace `scrollWidth === innerWidth` (390); Hide bar toggled `focus-mode` true and Show toolbar restored it.
- Desktop workspace: Fullscreen button clicked → `document.fullscreenElement` true and `focus-mode` true; exiting fullscreen restored bar (`focus-mode` false, bar display flex). Hide bar → focus-mode true + floating Show toolbar visible; Show toolbar clicked → focus-mode false. Both tested live in browser at 390×844.

## Mobile layout (390×844)

- Home: 2-column app grid; `scrollWidth === innerWidth` (390).
- Privacy page: `scrollWidth === innerWidth` (390).
- Drive page: `scrollWidth === innerWidth` (390).
- Workspace WordCraft: `scrollWidth === innerWidth` (390); toolbar wraps; actions scroll; focus mode works.
- Screenshots in `docs/screenshots/`: `home.png`, `home-mobile.png`, `privacy.png`, `privacy-mobile.png`, `drive-mobile.png`, `loading-desktop.png`, `loading-mobile.png`, `workspace-mobile.png`, `focus-mobile.png`, `device-save-loaded.png`.

## Official app rendering audit (headless Chrome)

Screenshots of 11 apps that rendered their real UI are in `docs/screenshots/apps/`:
PdfCraft, WordCraft, GridCraft, DeckCraft, LightCraft, DesignCraft, FigCraft, EffectCraft, FilmCraft, SoundCraft, CADCraft.

**Not fully verified in headless:** PhotoCraft and VectorCraft.
- Their pages, boot modules and payloads all fetch 200. PhotoCraft's gzip parts verified byte-for-byte HTTP (20,971,520 + 13,874,604 bytes). VectorCraft release directory is ~238 MB including fonts/icons.
- In the software-rendered headless Chrome, both stalled initializing with no console errors. PhotoCraft stalls identically when served by a bare Python static server, so this is not a Nginx/host header issue. They are unmodified upstream releases and need a normal GPU browser check.
- Because of this, the host now clearly labels large builds, shows progress/time/fallbacks, and marks PhotoCraft/VectorCraft/DesignCraft/EffectCraft/SoundCraft as device-save apps (no upstream Drive bridge).

## Auto-update evidence

- Upstream timer journal (real):
  ```
  lightcraft: downloading lightcraft-web-0.24.0.zip (v0.24.0)
  lightcraft: installed 0.24.0
  ```
  `/home/ubuntu/artcraft-suite/static/apps/lightcraft/.version` = `0.24.0`; manifest reports LightCraft 0.24.0 (previously 0.23.0).
- Host repo updater (real remote-only commit proof): host started serving at commit `eb06f2e…`; proof commit `2e7555092d8eef96e73ef0a7b04500fcdf992c19` was created from a separate clone and pushed; `artcraft-host-updater.service` logged `host update eb06f2e… -> 2e75550…` and `host updated and healthy at 2e75550…`; server `git HEAD` = `2e75550…`; `docs/AUTOUPDATE_PROOF.md` (absent before) existed on server afterwards; `/api/health` returned `commit:"2e75550"`, `apps:13`, `memoryMb:57–67`, `activeUploads:0`, `queuedUploads:0`; root, `/apps/deckcraft/` stayed 200; service active. Recorded in [AUTOUPDATE_PROOF.md](AUTOUPDATE_PROOF.md).
- Service isolation observed via `systemctl show`: `MemoryHigh=536870912` (512 M), `MemoryMax=805306368` (768 M), `OOMScoreAdjust=300`, `Restart=always`, `ExecStart=/home/ubuntu/brownworld-artcraft/scripts/run_host.sh`.

## Google consent gap (honest)

I cannot enter your Google password, so I did not click through Google's consent screen or verify a write against your real Drive. Verified up to Google's sign-in page live; mocked OAuth and full browser mock-save flow verify the rest of the code path. After you click **Sign in with Google** once, save a file and confirm it appears in your Drive `ArtCraft` folder.

## Scaling / server load notes

- No 1,000-user load test was performed or claimed.
- Heavy video/photo/CAD processing happens in the user's browser (WebAssembly), not on the server. The server serves static files via Nginx and proxies saves/downloads.
- Saves stream in 8 MiB chunks (Google's resumable protocol); 4 active uploads + 20 queued then HTTP 429; memory per save is bounded; timeouts on Google calls; downloads abort upstream on client close.
- Service isolation: `MemoryHigh=512M`, `MemoryMax=768M`, `OOMScoreAdjust=300`, `Restart=always`, `RestartSec=3`. Idle RSS ~60 MB observed.
- Previous high CPU was caused by leftover headless Chrome test processes from screenshot audits (32 processes killed). Subsequent verification used one short browser session at a time with cleanup; no test Chrome processes remain.
