# Architecture

## Request and file flows

### Host page (`/`)
- `GET /api/me` returns `{authenticated, user, csrfToken, google}`; `google` comes from a cached server-side OAuth probe (`configured`, `oauthReady`, `reason`, `redirectUri`).
- `GET /api/apps` builds the app list live from `<ARTCRAFT_STATIC_DIR>/apps/manifest.json` and installed symlinks (`/apps/<app>/`), never from hard-coded version lists. Extensions/categories in `server/index.js` only route Drive files to the right app and pick human labels.
- Signed-out: app links open `/workspace/<app>` with a normal iframe `/apps/<app>/` — the app's own local-file UI works as usual; the host stores nothing.
- Signed-in: iframe uses `/apps/<app>/?host=parent&author=<name>`, same-origin, and the host listens for bridge messages.

### Workspace bridge (`public/js/app.js`)
Messages are plain objects with `type = "<app>:<kind>"` (shared `craft-web-host` contract):

| Direction | Kind | Host behaviour |
| --- | --- | --- |
| app → host | `ready` `{version, appVersion?, file?}` | Reply `{type: app+":host", version:"1", handoff:true, export:true}`; send any queued `open` (from Drive query or local file). |
| host → app | `open` `{name, bytes}` (transferred) | Opening a file from Drive or the local picker. |
| app → host | `save` `{name, bytes, id?, saveAs?, export?}` | Upload bytes to user's Drive: `saveAs:false, export:false` updates current Drive file; `saveAs:true` creates new and makes it current; `export:true` creates a copy and keeps current. Reply `{saved, id}` when app supplied `id`. |
| app → host | `dirty` `{dirty}` | Show unsaved state; debounce ~2.6s then call `iframe.contentWindow[app].execute("file.save", {})` to auto-save (falls back to `doc.save`); disable autosave with a helpful toast if the app has no save command. |
| app → host | `failed` `{error}` | Show error state/toast. |
| app → host | `handoff` `{name, bytes}` | Route to the app owning that extension, reply `handoff-done`, reopen there. |

- The host tracks the current Drive file id per open document; Save As changes it, Export does not overwrite it.
- `beforeunload` warns if `dirty` in Drive mode; navigating away asks for confirmation for unsaved changes.
- Opening another file from Drive or the local picker is queued until `ready`.

### Google OAuth + stateless session
- `GET /api/auth/google/start` first probes whether Google accepts `GOOGLE_REDIRECT_URI`. If ready, sets an encrypted 10-minute state cookie and redirects to Google (`openid email profile drive.file`, `access_type=offline`, `prompt=consent`).
- `GET /auth/google/callback` verifies the state cookie, exchanges the code, reads the profile, builds a session `{sid, sub, email, name, refreshToken, csrf, createdAt}` and stores it in an **AES-256-GCM encrypted HttpOnly cookie** (`v1.iv.tag.ciphertext`, key from `TOKEN_ENCRYPTION_KEY`). No database.
- Access tokens and Drive folder IDs are cached in process memory keyed by Google subject; if missing they are refreshed with the session refresh token. `invalid_grant` clears the session cookie → 401.
- The CSRF token lives in the encrypted session and must be sent as `X-CSRF-Token` on save/rename/delete/logout.

### Drive API proxy (Node server only)
All Drive requests run server-side, so tokens never enter page JS:
- `ensureFolder`: find/create a Drive folder named `ArtCraft` (mimeType folder). Cache id per session subject.
- `GET /api/drive/files`: list non-folder files in that folder, enrich with `appId`, `appName`, `iconUrl`, `webViewLink`.
- `GET /api/drive/file/:id`: metadata + alt=media; stream response with `Content-Type`, `Content-Disposition` (`inline` or attachment with `?download=1`), `X-File-Name` (URL-encoded).
- `POST /api/drive/save`: raw body (no multipart), headers `X-File-Name` (URL-encoded), `X-File-Mime`, `X-Save-Mode` (`save|saveAs|export`), optional `X-Drive-Id`, `X-CSRF-Token`. Creates Drive metadata, then uploads bytes (`uploadType=media`), or PATCHes the existing Drive file id for `save`.
- `PATCH /api/drive/file/:id` rename; `DELETE /api/drive/file/:id` delete.
- Uploads stay in memory and go straight to Google — nothing is written to server disk (except a key file only if `TOKEN_ENCRYPTION_KEY` is omitted in dev).

### Static hosting of official apps
- Updater downloads release zips into `/home/ubuntu/artcraft-suite/releases/<app>/<version>/` and flips a symlink `/home/ubuntu/artcraft-suite/static/apps/<app>` → new release dir.
- Nginx owns `/apps/` (`root /home/ubuntu/artcraft-suite/static`, `try_files $uri $uri/ =404`), sends global `application/wasm` for `.wasm`, gzips wasm/js/html/css, sets immutable caching on hashed JS/WASM, no-cache on `index.html`/`manifest.json`, and adds nosniff. Portal CSP is not applied to `/apps/` (official apps need their inline module loader and are unmodified upstream bundles).
- The manifest is generated from installed symlinks on disk, so versions are never hard-coded and an upstream API outage cannot erase installed apps from the list.

### Auto-update timers
- `artcraft-upstream-updater.timer` → hourly `scripts/update_upstream_apps.sh` (flock-protected, failure-tolerant per app, gh-auth when available).
- `artcraft-host-updater.timer` → every 5 min `scripts/self_update.sh`: fetches origin main, fast-forward pulls if changed, installs production deps, restarts host service.
