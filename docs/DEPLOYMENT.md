# Deployment

Setup used for **https://brownworld-artcraft.duckdns.org/** on Ubuntu behind Nginx + Let's Encrypt. No local document DB or file store exists.

## 1. Prerequisites

```bash
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx curl unzip git
# Node.js 22+; optional: gh authenticated as the service user for GitHub API rate limits
gh auth status
```

No Rust toolchain is required to host; official apps are prebuilt WASM zips.

## 2. Store + host repo

```bash
mkdir -p /home/ubuntu/artcraft-suite/{zip,releases,static/apps}
git clone https://github.com/asingh1905/brownworld-artcraft.git /home/ubuntu/brownworld-artcraft
cd /home/ubuntu/brownworld-artcraft
npm install --omit=dev
```

`/home/ubuntu/brownworld-artcraft/.env` (mode 600), from `.env.example`:

```env
HOST=127.0.0.1
PORT=4610
NODE_ENV=production
PUBLIC_URL=https://brownworld-artcraft.duckdns.org
ARTCRAFT_STATIC_DIR=/home/ubuntu/artcraft-suite/static
ARTCRAFT_SESSION_KEY_FILE=/home/ubuntu/brownworld-artcraft/data/session.key
SESSION_DAYS=60
MAX_UPLOAD_BYTES=268435456
UPLOAD_CHUNK_BYTES=8388608        # keep a multiple of 262144 (Google 256 KiB resumable rule)
MAX_CONCURRENT_UPLOADS=4
MAX_QUEUED_UPLOADS=20
TOKEN_ENCRYPTION_KEY=<64 hex chars>
GOOGLE_CLIENT_ID=<OAuth web client id>
GOOGLE_CLIENT_SECRET=<OAuth web client secret>
GOOGLE_REDIRECT_URI=https://brownworld-artcraft.duckdns.org/auth/google/callback
```

Generate the key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Install apps:

```bash
./scripts/update_upstream_apps.sh   # downloads official web zips + builds manifest (sizes, icons)
```

## 3. Google OAuth (one-time)

Google Cloud Console → OAuth 2.0 Web client:

1. Enable Google Drive API + Google Identity.
2. Authorized redirect URI (exact):
   `https://brownworld-artcraft.duckdns.org/auth/google/callback`
3. Save.

The host probes Google (`redirect:manual`), decodes `authError` base64url text, shows the exact redirect URL in a setup note while rejected, and enables Sign in within ~12 s once accepted. Live state currently reports `oauthReady:true`; `/api/auth/google/start` returns a 302 to Google sign-in with a Secure/HttpOnly/SameSite=Lax state cookie and `drive.file` scope. Scope requested: `openid email profile https://www.googleapis.com/auth/drive.file`.

## 4. systemd (host + timers)

Templates are in `deploy/`:

- `brownworld-artcraft.service.example` → `ExecStart=/home/ubuntu/brownworld-artcraft/scripts/run_host.sh` (stable launcher reads `package.json` main/scripts.start), `MemoryHigh=512M`, `MemoryMax=768M`, `OOMScoreAdjust=300`, `Restart=always`, `PrivateTmp`, `NoNewPrivileges`.
- `artcraft-upstream-updater.service/.timer` → hourly `scripts/update_upstream_apps.sh`.
- `artcraft-host-updater.service/.timer` → every 5 min `scripts/self_update.sh` (fetch/reset main, npm install, restart, health check, automatic rollback).

```bash
sudo cp deploy/brownworld-artcraft.service.example /etc/systemd/system/brownworld-artcraft.service
sudo cp deploy/artcraft-upstream-updater.service.example /etc/systemd/system/artcraft-upstream-updater.service
sudo cp deploy/artcraft-upstream-updater.timer.example /etc/systemd/system/artcraft-upstream-updater.timer
sudo cp deploy/artcraft-host-updater.service.example /etc/systemd/system/artcraft-host-updater.service
sudo cp deploy/artcraft-host-updater.timer.example /etc/systemd/system/artcraft-host-updater.timer
sudo systemctl daemon-reload
sudo systemctl enable --now brownworld-artcraft.service artcraft-upstream-updater.timer artcraft-host-updater.timer
```

The self-updater restarts root service via `sudo -n systemctl restart brownworld-artcraft.service`; allow with:

```bash
echo 'ubuntu ALL=(root) NOPASSWD: /bin/systemctl restart brownworld-artcraft.service' | sudo tee /etc/sudoers.d/artcraft-host-updater
sudo chmod 440 /etc/sudoers.d/artcraft-host-updater
```

Verify: `curl -sS http://127.0.0.1:4610/api/health` → `{ok, commit, apps:13, memoryMb, activeUploads, queuedUploads}`.

## 5. Nginx + HTTPS

See `deploy/nginx.conf.example`. Key points:

- `/apps/` served directly from `/home/ubuntu/artcraft-suite/static` (`root`, `try_files`), default `application/wasm` MIME, gzip on wasm/js/css/json/svg, immutable cache only for content-hashed JS/WASM/bin (`-[0-9a-f]{16,}`), `no-cache` for unhashed JS/WASM, PhotoCraft parts, `index.html`, manifest. Do not apply portal CSP to `/apps/`.
- `/api/` proxies to 127.0.0.1:4610 with `client_max_body_size 256M`, `proxy_request_buffering off`, `proxy_buffering off`, 300 s read/send timeouts (important for streamed Drive uploads and downloads).
- `/auth/` and `/` proxy to the host with `X-Forwarded-Proto $scheme` (needed for Secure cookie detection). Issue TLS with certbot `--nginx --redirect`.

## 6. Auto-update behavior & proof

- **Upstream**: hourly; tolerant to renamed assets/nested archives; builds manifest from installed symlinks on disk; per-app failures do not stop the run or remove working apps. Real proof in journal: LightCraft 0.23.0 → 0.24.0 auto-downloaded/installed.
- **Host repo**: every 5 min; `self_update.sh` resets to `origin/main`, installs, restarts via `run_host.sh`, health-checks; fails → rolls back to previous commit. Proof in `docs/AUTOUPDATE_PROOF.md`.
- Manual runs: `sudo systemctl start artcraft-upstream-updater.service` / `artcraft-host-updater.service`; logs via `journalctl -u …`.
- Keep `.env` and `/home/ubuntu/artcraft-suite` outside Git — they persist across updates.

## 7. What is stored / backups

No local DB or document storage. User files live in their Google Drive; the server holds only `.env` (OAuth secret + session encryption key). Back that up securely offline; never commit it. Official app releases and `public/app-icons` are public open-source artifacts.

## 8. Scaling / heavy usage notes

- Editing/rendering is client-side WebAssembly; server only serves static apps + proxies Drive.
- Saves stream in chunks (bounded RAM), queue limit returns 429; upload size cap 256 MB; downloads abort upstream on disconnect.
- For thousands of simultaneous users, put `/apps/` behind a CDN/multiple Nginx or Node hosts (host is stateless cookie-only). No 1,000-user load test has been run.
- Host failure isolation: dedicated memory limits + OOMScoreAdjust so kernel OOM targets this unit; systemd restarts; other services (Nginx/Minecraft/etc.) are untouched.

## 9. Troubleshooting

| Symptom | Check |
| --- | --- |
| Setup note instead of Sign in | Add exact redirect URI to OAuth web client; `curl …/api/me` → `google.reason`; page auto-detects. |
| 404 on an app | `ls -l /home/ubuntu/artcraft-suite/static/apps`; run `./scripts/update_upstream_apps.sh`; `journalctl -u artcraft-upstream-updater.service`. |
| Slow first app load | Loader shows progress/time/size; first visit downloads WASM (cache clears on hashed assets only when version changes). Buttons: Reload, Try WebGL mode, Hide loader, New tab. |
| Save fails | 401 = sign in again; 413 = size cap; 429 = busy queue retry; 411 = missing Content-Length (API clients must send it); inspect `journalctl -u brownworld-artcraft.service`. |
| Device-save app cannot open Drive file | Upstream build has no `host=parent` bridge; save locally then use Upload saved file / Drive upload. |
| Auto-update failed | `journalctl -u artcraft-host-updater.service`; check `git status`, `.env`, `/api/health`; self-updater should roll back automatically if new commit unhealthy. |
