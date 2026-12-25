# Architecture — ArtCraft host

## High-level

```
Browser (warm-paper host page, vanilla ES module)
  ├─ /                 launcher: live manifest, capability badges, sizes, official logos, filters
  ├─ /privacy          exact Google permissions, data handling, server/auto-update behavior
  ├─ /drive            Drive library (server-proxied Google API; no local storage)
  └─ /workspace/:app   toolbar + iframe + loading overlay + fullscreen/focus mode
        │  same-origin postMessage bridge (only for apps supporting ?host=parent)
        ▼
Official ArtCraft web apps (unmodified release zips)
  /apps/<app>/…        served directly by Nginx from auto-updated symlinked release dirs
        ▲
Nginx (HTTPS, gzip, WASM MIME, hashed immutable cache, no-cache for unhashed files/parts, 256 MB body)
  ├─ /apps/  static store      /home/ubuntu/artcraft-suite/static/apps → releases/<app>/<version>
  └─ /api, /auth, /            Node 22 host on 127.0.0.1:4610 (systemd isolated)
                                  ├─ stateless AES-256-GCM cookie session (refresh token + CSRF)
                                  ├─ Google OAuth probe + offline drive.file flow
                                  ├─ Drive API proxy: list/open/stream/rename/delete/save
                                  └─ NO user database, NO local file storage, NO temp documents
```

## Capability detection

`server/index.js` builds `/api/apps` live from `static/apps/manifest.json` and installed symlinks:

- `supportsDriveBridge` is detected by reading each installed release's `HOSTING.md`:
  - contains `host=parent` → `true`;
  - has an embedding/local-download section and no bridge mention → `false`;
  - missing doc falls back to the known 8-app bridge list.
  This means upstream releases that add/remove the bridge switch behavior automatically without editing the host.
- `iconUrl` prefers curated official logos in `public/app-icons/<id>.{png,svg,webp}`, otherwise the release's favicon/icon.
- `sizeBytes` comes from the updater manifest (sum of installed release files) and feeds card `Large build` badges and approximate loader progress.
- `extensions`/`category` metadata in `APP_META` route Drive files to apps and pick tones; unknown future apps still list with fallback metadata.

## Workspace loading lifecycle

- **Host mode** (signed in + bridge app): iframe `src=/apps/id/?host=parent&author=…`; loader waits for the app's `ready` message, then posts `{type:"app:host", version:"1", handoff:true, export:true}` and any pending `open`. The app's own save/dirty/failed/handoff messages drive status.
- **Local/device mode** (signed out, or app without bridge): iframe `src=/apps/id/`; loader hides only when `appBooted()` sees the iframe's own `*_loading`/`#loading` element removed/hidden and a canvas whose dimensions are no longer the 300×150 default, or a ready body without loader. This prevents the earlier bug where iframe `load` fired before the WASM app finished and exposed a bare loading screen.
- Progress UI: elapsed timer every 220 ms; approximate loaded bytes from iframe resource timing (capped at 92% until ready); status phases; after 8 s reveals Reload / Try WebGL (`?webgl=1`) / Hide loader / Open in new tab; stale hide timers guarded by `loadId`.
- `reloadFrame` clears to `about:blank`, ignores that load event, then restores the computed iframe URL.
- Fullscreen: Fullscreen API on the workspace + focus mode; Hide bar toggles `focus-mode`, showing a floating Show toolbar; Escape restores bar outside browser fullscreen.

## Host bridge protocol (for apps whose upstream build implements `craft-web-host`)

Messages use `<app>:<kind>` on the same origin:
- app → host `ready {version, appVersion?, file?}` → host replies `host {version:"1", handoff:true, export:true}`.
- host → app `open {name, bytes}` (transferred ArrayBuffer).
- app → host `save {name, bytes, id?, saveAs?, export?}` → host chooses Drive mode (`save` updates current Drive id; `saveAs` creates new and adopts; `export` creates copy); replies `saved {id}` when app supplied id; errors keep file dirty and show status.
- app → host `dirty {dirty}` → unsaved indicator + debounce 2.6 s auto-save calling `iframe.contentWindow[app].execute('file.save'|'doc.save', {})`; disabled with hint if unsupported.
- app → host `failed {error}`; `handoff {name, bytes}` routes to target app by extension, replies `handoff-done`, reopens workspace with pending bytes.
- Local files can be handed to bridge apps (`open`), and Drive files open via `?file=<driveId>` fetch + `open`.

Device-only apps (no bridge) get no pretend host behavior: toolbar hides Drive/Save controls, banner explains device saving, and signed-in users get an **Upload saved file** helper (same `/api/drive/save` route).

## Google OAuth & session (stateless)

- Probe: server GETs Google auth URL with `redirect_uri`, `redirect:manual`, parses `/signin/oauth/error` and base64url-decodes `authError` to distinguish `redirect_uri_mismatch` from valid sign-in pages; 30 s cache.
- Start: encrypted 10-minute state cookie; `access_type=offline`, `prompt=consent`, `openid email profile drive.file`.
- Callback: verifies state, exchanges code, fetches userinfo, writes encrypted session cookie `{sid, sub, email, name, refreshToken, csrf, createdAt}` (AES-256-GCM key from `TOKEN_ENCRYPTION_KEY` or dev key file mode 0600). Refresh token falls back to existing session on same user if Google omits one. Clears OAuth state cookie.
- Access tokens and folder id are cached only in Node RAM; never sent to the browser. `invalid_grant` → clear cookie + 401.
- No user DB; no local file storage.

## Google Drive proxy

- `ensureFolder` finds/creates Drive folder `ArtCraft`; list files in folder only, enriched with `appId`, `appBridge`, `iconUrl`, `webViewLink`, `ext`.
- `GET /api/drive/file/:id`: metadata then streaming media via `pipeline(Readable.fromWeb(...), res)`; client close aborts upstream via AbortController.
- `POST /api/drive/save` (Content-Length required, ≤ `MAX_UPLOAD_BYTES`):
  - **Resumable upload streaming**: POST/PATCH `uploadType=resumable` with metadata and total size → Location session URL; incoming Node request stream accumulated into `UPLOAD_CHUNK_BYTES` chunks (default 8 MiB; test override 128 B) and sent sequentially with `Content-Range: bytes start-end/total`; 308 intermediate; 200/201 final metadata. Memory bounded to ~one chunk/request. No disk writes.
  - Queue: `acquireUploadSlot` max 4 active (`MAX_CONCURRENT_UPLOADS`) + 20 waiters (`MAX_QUEUED_UPLOADS`), excess → 429; slot handoff without decrementing active; release in finally; drain request.
  - Google fetch timeouts: 30 s metadata/token/probe, 120 s per chunk; update `PATCH` cannot retry with consumed body (single attempt after proactive refresh).
- Rename (`PATCH` metadata), delete (`DELETE`), `Content-Disposition` inline/attachment with UTF-8 filename, `X-File-Name`.

## Updater & self-update

- `scripts/update_upstream_apps.sh`: flock; gh if authenticated else curl; asset selection prefers `-web-` zips and tolerates renamed/fallback zips; unzip; find `index.html` up to 4 levels deep; copy to `releases/<app>/<ver>`; write `.version`/`.tag`; atomic symlink flip; prune old versions; rebuild manifest from **installed symlinks** only (sizeBytes, titles, icons, descriptions; preserve old descriptions); per-app failures logged/skipped; no deletion of working releases.
- `scripts/self_update.sh`: fetch origin main; if changed reset --hard origin/main; npm install --omit=dev; restart via `scripts/run_host.sh`; poll `/api/health` using PORT from `.env`; automatic rollback to previous commit + reinstall + restart + recheck on failure.
- `scripts/run_host.sh`: reads `package.json` `main` or falls back to `scripts.start`, then `server/index.js` — adapts to repo entrypoint changes without editing systemd.
- Systemd: `brownworld-artcraft.service` (`Restart=always`, `MemoryHigh=512M`, `MemoryMax=768M`, `OOMScoreAdjust=300`, `PrivateTmp`, `NoNewPrivileges`, `TimeoutStopSec=12`); timers for upstream (hourly) and host (5 min).
- Node: request timeout 15 min, headers 65 s, keep-alive 60 s, graceful SIGTERM/SIGINT, `clientError` close, unhandledRejection logging, health exposes commit/apps/memory/upload counts.
