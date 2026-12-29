# ArtCraft on BrownWorld

> **Concept:** A minimal self-hosted web launcher that serves untouched official open-source ArtCraft creative apps and bridges open/save directly to each visitor's own Google Drive — no personal cloud or user document database.

**Live:** https://brownworld-artcraft.duckdns.org/  
**Repo:** https://github.com/asingh1905/brownworld-artcraft

The **exact official open-source ArtCraft web apps**, hosted on my server, with a small human host page that launches them and bridges open/save to each visitor's own **Google Drive**. Nothing is a hard-coded imitation: app binaries/versions are downloaded from the official [`storytold`](https://github.com/storytold) GitHub releases, served untouched, and updated automatically. There is **no local personal cloud and no user document database**.

| | |
| --- | --- |
| ![Desktop home](docs/screenshots/home.png) | ![Mobile home](docs/screenshots/home-mobile.png) |
| **Home** — real official logos, capability badges, sizes and live manifest | **Phone layout** — 390 px wide, 2-column launcher, no horizontal overflow |
| ![Loading overlay](docs/screenshots/loading-desktop.png) | ![Mobile loading](docs/screenshots/loading-mobile.png) |
| **Honest loading screen** — elapsed time, approximate bytes, progress bar, fallbacks | **Mobile loading** — same overlay, responsive card |
| ![Mobile workspace](docs/screenshots/workspace-mobile.png) | ![Privacy page](docs/screenshots/privacy.png) |
| **Workspace on a phone** — WordCraft, responsive toolbar, Hide bar / full screen | **Privacy & access** — every Google permission and server rule explained |
| **Real app gallery:** [`docs/screenshots/apps/`](docs/screenshots/apps/) and [`apps-gallery.jpg`](docs/screenshots/apps-gallery.jpg) | **Drive on phone:** [`drive-mobile.png`](docs/screenshots/drive-mobile.png) |

---

## What you get

- **13 official ArtCraft web apps** served unmodified at `/apps/<app>/` with their authentic UI and official logos.
- **Google Drive-only storage** for apps that support the upstream host bridge; every file lives in an `ArtCraft` folder in *your* Drive.
- **Honest capability labels** on every app card: `Google Drive save` vs `Saves to device`.
- **Loading progress + time + size expectations**, WebGL fallback, reload, hide-loader and open-in-new-tab controls.
- **Full screen**, **Hide bar / Show toolbar** focus mode, and a **phone-first responsive layout** for home, Drive, privacy and workspace.
- **Auto-updates** for official apps (hourly) and for this host repo (5 min) with health-check rollback.
- **Hardened, isolated server**: streamed/queued saves, bounded memory, systemd memory limits/OOM priority, fetch timeouts, no files stored on disk.
- **8 automated tests** covering OAuth/CSRF/Drive streaming/queue/capabilities/no-local-writes + a real browser end-to-end bridge test.

---

## The 13 official apps (honest capability matrix)

Bridge support is **detected from each release's own `HOSTING.md`** (not a hard-coded lie or stale assumption); logos and sizes come from the updater-built manifest. Versions shown below are omitted on purpose — the live `/api/apps` manifest is the source of truth.

| App | Category | Google Drive bridge? | What happens when you save |
| --- | --- | --- | --- |
| PdfCraft | PDF | **Yes** | Opens/saves in your Drive `ArtCraft` folder through `?host=parent`. |
| WordCraft | Writing | **Yes** | Bridge save to Drive; auto-save prompt after edits. |
| GridCraft | Spreadsheets | **Yes** | Bridge save to Drive; auto-save prompt after edits. |
| DeckCraft | Presentations | **Yes** | Verified live bridge: `file.save` → Drive save → auto-save updates same file. |
| LightCraft | Retouching | **Yes** | Bridge save to Drive. |
| FigCraft | Interface design | **Yes** | Bridge save to Drive. |
| FilmCraft | Video | **Yes** | Bridge save to Drive (video bytes stream in chunks — see scaling notes). |
| CADCraft | CAD | **Yes** | Bridge save to Drive. |
| PhotoCraft | Photos | **No** in upstream build | Saves/exports to your device. Workspace offers **Upload saved file** when signed in. |
| VectorCraft | Vector art | **No** in upstream build | Device save; upload helper / Drive page upload. |
| DesignCraft | Layout | **No** in upstream build | Device save; upload helper / Drive page upload. |
| EffectCraft | Motion graphics | **No** in upstream build | Device save; upload helper / Drive page upload. |
| SoundCraft | Audio | **No** in upstream build | Device save; upload helper / Drive page upload. |

**Why device-save apps can't auto-save to Drive:** their official web builds do not expose `craft-web-host`'s `?host=parent` messages. This host does not patch or rewrite upstream code. Instead of pretending, it launches them in normal mode, labels them `Saves to device`, and gives signed-in users an upload-to-Drive helper plus the Drive page uploader. When an upstream release adds the bridge, `HOSTING.md` detection flips the capability and UI automatically on the next hourly update.

Not hosted because no official web zip exists in their latest release: **AniCraft** (no `anicraft-web-*.zip`) and **AutoCraft** (no publish/release found). Add future apps to the `APPS` array in `scripts/update_upstream_apps.sh`; the rest is automatic.

### Official logos

Logo files were fetched from each upstream repo's `assets/app-icon/…` (or release favicon for EffectCraft/FilmCraft) and normalized into `public/app-icons/`. Every app card now shows its real logo — verified 13/13 with zero missing logos in the live browser. Attribution/licences: [THIRD_PARTY.md](THIRD_PARTY.md).

---

## Loading, slow apps, full screen and mobile

### Loading progress instead of a blank screen
When an app opens, the host shows its own warm-paper loader **until the app is actually booted**, not just when the iframe loads:

- Official app name + logo + release version.
- Progress bar using bytes observed from the iframe's `PerformanceResourceTiming` compared with the manifest's build size (approximate because sizes include fonts/licensing assets; fallback animated bar when not measurable).
- Live elapsed timer (`0s → …`), loaded/total estimate, and status text.
- At 8s+ it reveals **Reload**, **Try WebGL mode** (`?webgl=1`), **Hide loader**, and **Open in new tab** buttons and explains that first loads download WebAssembly once and are cached after.
- Readiness detection:
  - Bridge apps (signed in): waits for the app's `ready` message.
  - Local/device apps: polls inside the same-origin iframe until the app's own `*_loading`/`#loading` overlay is removed/hidden and its canvas is sized by the app (not the default 300×150).
- Large upstream builds are labelled `Large build` with their total asset size (e.g. PhotoCraft ~34 MB, VectorCraft ~238 MB including fonts/icons; LightCraft ~138 MB). First loads are bandwidth/CPU bound; hashed assets are cached.

### Full screen and status-bar hide/show
- **Full screen** uses the Fullscreen API on the workspace (with focus mode so the app fills the screen; Esc/iOS fallback: Hide bar). Button label changes to **Exit full screen**.
- **Hide bar** hides the toolbar + notice strip and shows a floating **Show toolbar** pill (tap to restore). Esc also restores the bar outside fullscreen.
- Loading overlay and local banners respect focus mode; safe-area insets are applied on notched phones.

### Phone/login responsive UI
- Home uses a 2-column app launcher below 600px with compact cards, hidden long descriptions, authenticated email shortened to initials, sticky blurred header, scrollable filter chips.
- Drive rows turn into stacked cards with horizontally scrollable action buttons; modals become bottom sheets with safe-area padding; buttons are ≥34–40px tall.
- Workspace toolbar wraps; action row scrolls horizontally; file label truncates; hide/full screen controls remain reachable.
- Verified at **390×844**: home, privacy, Drive, workspace and loader all have `scrollWidth === innerWidth` (390). Screenshots above.

---

## Google sign-in, Drive permissions and privacy

**Live verification (2026-12-25, non-sensitive):**
- `/api/me` reports `google.configured:true`, `oauthReady:true`, redirect URI `https://brownworld-artcraft.duckdns.org/auth/google/callback`.
- `/api/auth/google/start` returns `302` to Google with a `Secure; HttpOnly; SameSite=Lax` 10-minute encrypted state cookie and the expected query: `client_id=…`, `redirect_uri=https://brownworld-artcraft.duckdns.org/auth/google/callback`, `response_type=code`, `scope=openid email profile https://www.googleapis.com/auth/drive.file`, `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`, `state=…`.
- Google's authorization endpoint now returns its normal sign-in page (previously it returned encoded `redirect_uri_mismatch`; the host probe was fixed to decode `authError` and the redirect URI is authorized).
- **Still needs you once:** complete Google's consent screen with your account; I cannot enter your Google password. Up to Google's page is verified live; from consent through first Drive save is verified with mocked Google in automated tests and a real-browser DeckCraft end-to-end flow (see below).

### Exact permissions used
| Scope | Purpose | Storage |
| --- | --- | --- |
| `openid email profile` | Show your name/email in the header and identify your account. | Name/email exposed to page via `/api/me`; included in encrypted session cookie. |
| `drive.file` | List/read/upload/update/rename/delete only files ArtCraft creates/opens, inside your `ArtCraft` folder. | Refresh token encrypted (AES-256-GCM) in the HttpOnly session cookie; short-lived access tokens in server RAM only. |

`drive.file` **cannot** browse your entire Drive, read unrelated documents, change sharing, or touch Gmail/Photos/Calendar. The server never returns tokens to page JS. Drive API calls are proxied server-side. Revoke anytime at [Google Account third-party access](https://myaccount.google.com/permissions); Sign out clears the encrypted cookie.

### Session/security implementation
- Stateless AES-256-GCM encrypted cookie (`artcraft_session`, 60 days, HttpOnly, Secure on HTTPS, SameSite=Lax) holding profile basics, refresh token, CSRF token. No user database.
- Encrypted 10-minute single-use OAuth state cookie; `invalid_grant` clears the cookie.
- `X-CSRF-Token` required for save/rename/delete/logout; constant-time compare.
- Portal responses: strict CSP (`script-src 'self'`, `frame-src 'self'`), nosniff, SAMEORIGIN, referrer/permissions policy, HSTS behind HTTPS. Official `/apps/` pages are served directly by Nginx without the portal CSP so their unmodified inline module loaders work.
- `/privacy` on the live site explains all of this in plain language.

### Browser end-to-end Drive test (localhost mock Google, real browser + real DeckCraft)
Because real Google consent needs your password, I ran the actual host UI against a localhost mock Google Drive using the real production server code and real DeckCraft WASM:

1. Mock session signed in (`mock@example.com`) → opened `/workspace/deckcraft` in host mode; toolbar showed Drive/Save/Open controls.
2. Called DeckCraft's real `window.deckcraft.execute('file.save')` → host received `deckcraft:save` → streamed to `/api/drive/save` → status showed **Saved to Drive**; mock Drive received `Presentation1.deckcraft` (4,372 bytes).
3. Inserted a shape via DeckCraft command → app emitted dirty → host auto-save called `file.save` after ~2.6s → **same Drive file id updated** (`saves:1`, 4,514 bytes).
4. Opened `/drive` → file listed with `Open / Save / Drive ↗ / Rename / Delete` → reopened via `/workspace/deckcraft?file=mock-file-1` → title restored to `Presentation1.deckcraft`, loader hid after bridge ready.

This verifies the host bridge, streaming save route, auto-save, Drive list and open-from-Drive wiring together. Real Google consent is the only remaining live click.

---

## Can it handle more users / heavy video & photo work?

**Short honest answer:** the heavy editing itself does **not** run on the server. Every app is browser WebAssembly, so video/photo/CAD/motion rendering uses each visitor's own CPU/GPU/RAM. The server only serves static app files (Nginx) and proxies Drive saves. That scales much better than server-side editing, but it is not infinite and I have **not** run a 1,000-user load test — here is exactly what is engineered and verified.

### Where load goes
| Work | Runs on | Server impact |
| --- | --- | --- |
| Editing/rendering video, photo, CAD, audio, effects | User's device (WebAssembly + GPU/WebGL2/WebGPU) | Zero compute; only initial asset download from Nginx |
| App assets (`/apps/…`) | Nginx static, gzip, immutable cache on hashed files | Nginx streams files; OS page cache; no Node involvement |
| Google Drive list/open/save | Node proxy + Google API | Small JSON metadata calls; downloads stream through; saves stream in 8 MB chunks |
| Google consent/session | Node + browser cookie | Stateless; no DB |

### Save hardening (why many large saves don't blow RAM)
- `/api/drive/save` no longer buffers the body. It streams the incoming request into a Google Drive **resumable upload** in `UPLOAD_CHUNK_BYTES` chunks (default 8 MiB; keep a multiple of Google's 256 KiB rule). Memory per save is bounded to roughly one chunk plus Node overhead.
- Concurrency queue: `MAX_CONCURRENT_UPLOADS=4` active, `MAX_QUEUED_UPLOADS=20` waiting; beyond that the server returns a clear **HTTP 429** message instead of accumulating memory. The live `/api/health` exposes `activeUploads`, `queuedUploads`, `memoryMb`.
- Upload size cap `MAX_UPLOAD_BYTES=268435456` (256 MB by default; Nginx `client_max_body_size 256M`); larger files get a clear 413. Video editors can save smaller cuts/exports or raise the cap deliberately in `.env` + Nginx (and watch disk/bandwidth/Google quotas).
- Downloads from Drive stream with `pipeline()` and abort upstream when the client disconnects; no temp files are written.
- All outbound Google calls have timeouts (30 s metadata/token, 120 s per upload chunk) so a stuck upstream cannot hang connections forever.
- Google API quotas are per-user OAuth tokens (Drive's own per-user limits), not one shared server API key; 1,000 users each have their own quota bucket. Node still serializes only the proxy work through its small queue.

### Server cannot be starved by one service
- The host runs as its own systemd unit `brownworld-artcraft.service` with:
  - `MemoryHigh=512M`, `MemoryMax=768M`, `OOMScoreAdjust=300` → if memory pressure ever occurs the kernel targets this host, not Minecraft or other services; systemd restarts it automatically (`Restart=always`, `RestartSec=3`).
  - `PrivateTmp=true`, `NoNewPrivileges=true`, no write access needed to user document storage (there is none).
  - Node request timeout 15 min (large uploads), headers timeout 65 s, keep-alive 60 s; graceful SIGTERM shutdown; unhandled-rejection logging; error handlers on every route.
- Nginx handles TLS/static/upload buffering-off separately and keeps serving official apps even while the Node host restarts.
- Idle observed memory after restart: ~60 MB RSS; health endpoint reports live RSS. No server-side video/photo processing occurs, so heavy GPU work never consumes server CPU.
- For very large public audiences (thousands+ simultaneous cold downloads), put the `/apps/` static route behind a CDN / multiple Nginx/Node hosts; the host is stateless (cookie-only), so it scales horizontally. This portal test suite verifies chunked saves + queue rejection (1 active + 429 overflow) and mocked Drive flows; a real 1,000-user load test has **not** been run and is not claimed.

### Good to know for heavy editors
- First open downloads the app; repeated opens use immutable hashed cache. The open app and browser cache stay available while editing.
- Large projects: saves stream rather than memory-spike, but each save still needs a working connection to Google and counts against the 256 MB default cap per file.
- If you use a 100+ MB video export in an app whose upstream build has no Drive bridge (e.g. FilmCraft **does** have a bridge; PhotoCraft does not), use the device-save + Upload helper/Drive upload; export sizes are limited by browser/Drive memory.

---

## Auto-updates — proof and adaptability

Two systemd timers (both active; tested):

### 1. Official apps advance from upstream releases — proven by a real update
`artcraft-upstream-updater.timer` (hourly) runs `scripts/update_upstream_apps.sh`:
- Uses authenticated `gh` when available (falls back to curl + optional `GITHUB_TOKEN`).
- Finds the latest release asset even if naming changes (prefers `-web-`/`-browser-` zips; falls back to non-CLI/source platform zips).
- Extracts flat or nested archives by locating `index.html` up to four levels deep.
- Installs to `/home/ubuntu/artcraft-suite/releases/<app>/<version>`, atomically flips symlink, prunes old releases, writes `.version`/`.tag`.
- Rebuilds the manifest from **installed symlinks on disk** (plus `sizeBytes`, icon detection, descriptions) — an API failure or failed download never hides an existing app or breaks the running version. Per-app failures are logged and skipped.
- Systemd journal proof of real auto-update:
  ```
  Dec 25 07:01:14 … [2026-12-25T01:31:14Z] lightcraft: downloading lightcraft-web-0.24.0.zip (v0.24.0)
  Dec 25 07:03:48 … [2026-12-25T01:33:48Z] lightcraft: installed 0.24.0
  ```
  LightCraft moved from 0.23.0 → **0.24.0 automatically**, and the manifest now reports 0.24.0. See `docs/screenshots` and [docs/VERIFICATION.md](docs/VERIFICATION.md).

### 2. Host repo updates from GitHub — adaptation + rollback
`artcraft-host-updater.timer` (5 min) runs `scripts/self_update.sh`:
- Fetches `origin/main`; if different, `git reset --hard origin/main` then `npm install --omit=dev`.
- Starts the service via `scripts/run_host.sh`, which reads `package.json` `main` (or `scripts.start`) — if the repo code structure or entrypoint changes, update `package.json` in the repo and the unit still works without editing systemd.
- Polls `http://127.0.0.1:$PORT/api/health` (reads `PORT` from `.env`) up to 10 attempts. If unhealthy, it **automatically rolls back** to the previous commit, reinstalls, restarts and health-checks again.
- `.env`, `data/` and `/home/ubuntu/artcraft-suite` are outside Git/ignored, so credentials and official apps survive updates.
- Proof: after pushing new commits, the server pulled a remote-only commit **`2e75550`** via `artcraft-host-updater.service`; journal showed `host update eb06f2e… -> 2e75550…` then `host updated and healthy at 2e75550…`; `/api/health` switched to `commit:"2e75550"`, the pull-only file `docs/AUTOUPDATE_PROOF.md` appeared on the server, and `/`, `/apps/deckcraft/` stayed 200. Recorded in [`docs/AUTOUPDATE_PROOF.md`](docs/AUTOUPDATE_PROOF.md) (committed from a separate clone so the pull path is the real remote path).

If upstream changes an app id/extension, update `APP_META` (file-type routing) and the `APPS` list; bridge capability still auto-detects from `HOSTING.md`, icons/sizes/versions rebuild from disk. Structural changes in this host repo are handled by the launcher/health-rollback; if the public API contract changes intentionally, rollback guards against unfinished mistakes.

---

## Server hardening summary

- No user file database, no local file storage, no temp document files.
- CSP, nosniff, frame/referrer/permissions headers; HttpOnly/Secure/SameSite cookies; encrypted state/session; CSRF; constant-time compares; strict Drive-ID validation; strict path/name sanitisation.
- Streaming resumable Drive uploads with bounded blocks; concurrency queue; size caps; request/timeout limits; request abort handling.
- Nginx gzip/compression, immutable caching only for content-hashed files; no-cache for unhashed JS/WASM/parts so auto-updates are actually picked up by browsers.
- Isolated systemd service memory/OOM/restart as above; portal restarts do not affect Nginx static apps or other host services.
- During verification I accidentally left 32 headless Chrome test processes running from screenshot audits, which caused high load; I killed them all, no test browsers remain, and later browser passes were done one session at a time followed by verified cleanup. Load is normally ~1–3 and no test browser processes remain. Minecraft and other host services were never touched.

---

## Tests & verification (no hand-waving)

```bash
npm test    # 8/8 passing
```

`tests/portal.test.mjs` — mocked Google OAuth/Drive:
1. Manifest-driven apps, local logos, strict portal headers; `/apps/` static route not under portal CSP.
2. OAuth cookie session, encrypted token cookie, Drive-only save/list/open/download, update/Save-As/Export, rename/delete, CSRF, **no server file writes**.
3. `redirect_uri_mismatch` detection blocks broken sign-in.
4. Unconfigured Google degrades clearly; apps remain usable.
5. Upload size cap (413) and tampered session cookie rejected.
6. Invalid IDs/auth enforcement.
7. Capability detection from `HOSTING.md` (8 bridge vs device), logo preference, size metadata.
8. Resumable upload streams bounded chunks (5 exact 128-byte chunks in the test, final 88 bytes), no disk writes, and overload returns 429 while one upload succeeds.

**Observed live evidence:**
- HTTP asset audit: 13/13 app pages + core JS/WASM assets return 200; `.wasm` served `application/wasm`; all 13 icon URLs resolve.
- Cache headers: hashed JS/WASM immutable; unhashed JS/WASM (EffectCraft/FilmCraft/LightCraft/SoundCraft) and PhotoCraft parts `no-cache`; `index.html`/manifest `no-cache`.
- Google OAuth: redirect URI accepted (`oauthReady:true`); `/api/auth/google/start` returns correct 302 + secure state cookie + `drive.file` scope.
- Real-browser mock end-to-end: DeckCraft host mode open/save/auto-save/Drive list/reopen — all succeeded.
- Real upstream auto-update: LightCraft 0.23.0 → 0.24.0 via timer log.
- Real host repo auto-update: `docs/AUTOUPDATE_PROOF.md`.
- Screenshots: desktop + 390×844 phone UI, privacy, loader desktop/mobile, workspace mobile, focus mode, Drive mobile; 11/13 official app screenshots in `docs/screenshots/apps/`.
- **Honest gap 1:** interactive Google consent + first real Google Drive write needs your Google login; mocked tests + recorded browser mock flow cover the code; live OAuth up to Google is verified.
- **Honest gap 2:** PhotoCraft and VectorCraft did not finish initializing in the software-rendered headless Chrome used for screenshots; their pages/boot/WASM parts served correctly and PhotoCraft stalled identically on a bare Python static server (no console errors). Both are untouched upstream builds. The new loading overlay now shows progress/help instead of hiding; check them in a normal GPU browser.
- **Honest gap 3:** no 1,000-user load test; concurrency behavior is bounded/queued and tested at unit/route level, and heavy editing is on client devices.

Full details: [docs/VERIFICATION.md](docs/VERIFICATION.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [THIRD_PARTY.md](THIRD_PARTY.md).

---

## Repository layout

```
server/                  Node 22 host (health/commit, stateless encrypted sessions, OAuth probe, Drive proxy, streaming upload queue, capability/icon manifest)
public/                  Human UI (home, app filter, privacy, Drive library, workspace loader, bridge, fullscreen/focus mode, responsive CSS, official app icons, hero screenshot)
scripts/                 update_upstream_apps.sh, run_host.sh, self_update.sh
deploy/                  systemd units/timers + Nginx example
docs/                    ARCHITECTURE, DEPLOYMENT, VERIFICATION, AUTOUPDATE_PROOF, screenshots
tests/                   portal.test.mjs (8 tests)
```

## Credits & licence

Official ArtCraft apps and their logos are open-source projects by **storytold** (MIT OR Apache-2.0), downloaded at deploy time and displayed with attribution — see [THIRD_PARTY.md](THIRD_PARTY.md). Host page/server code © 2026 Anshuman Singh, MIT — see [LICENSE](LICENSE).
