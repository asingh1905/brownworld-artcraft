# Deployment

This is the setup used for **https://brownworld-artcraft.duckdns.org/** on Ubuntu (ARM64 Oracle instance behind Nginx + Let's Encrypt).

## 1. Prerequisites

```bash
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx curl unzip git
# Node.js 22+ and optionally GitHub CLI authenticated as your user (avoids unauthenticated API limits):
gh auth status
```

No Rust toolchain is needed for hosting: official apps are prebuilt WASM zips from upstream GitHub releases.

## 2. App store + host repo

```bash
# repos and static app store (defaults; override in .env / updater env)
mkdir -p /home/ubuntu/artcraft-suite/{zip,releases,static/apps}
git clone https://github.com/asingh1905/brownworld-artcraft.git /home/ubuntu/brownworld-artcraft
cd /home/ubuntu/brownworld-artcraft
npm install --omit=dev
```

Write `/home/ubuntu/brownworld-artcraft/.env` (mode `600`) from `.env.example`:

```env
HOST=127.0.0.1
PORT=4610
NODE_ENV=production
PUBLIC_URL=https://brownworld-artcraft.duckdns.org
ARTCRAFT_STATIC_DIR=/home/ubuntu/artcraft-suite/static
ARTCRAFT_SESSION_KEY_FILE=/home/ubuntu/brownworld-artcraft/data/session.key
SESSION_DAYS=60
MAX_UPLOAD_BYTES=268435456
TOKEN_ENCRYPTION_KEY=<64 hex chars>
GOOGLE_CLIENT_ID=<OAuth web client id>
GOOGLE_CLIENT_SECRET=<OAuth web client secret>
GOOGLE_REDIRECT_URI=https://brownworld-artcraft.duckdns.org/auth/google/callback
```

Generate the session encryption key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Download/install the official apps + manifest:

```bash
./scripts/update_upstream_apps.sh
curl -sS http://127.0.0.1:4610/api/health   # after service start below
```

## 3. Google OAuth (one-time)

In Google Cloud Console for the OAuth 2.0 **Web application** client:

1. Enable **Google Drive API** and **Google Identity**.
2. Add the Authorized redirect URI:
   `https://brownworld-artcraft.duckdns.org/auth/google/callback`
   (exact scheme + host + path; no trailing slash).
3. Save; restart only if you changed client id/secret. The host probes the redirect URL (decoding Google's `authError` parameter) and turns on **Sign in with Google** automatically once accepted. If it is rejected, the page shows the exact redirect URI to add and re-checks every ~12 s. The live deployment currently reports `oauthReady:true`.

Scope requested: `openid email profile https://www.googleapis.com/auth/drive.file`. ArtCraft then sees only files it creates/opens in the `ArtCraft` folder of the user's Drive. No local accounts or local document storage exist.

## 4. systemd services and timers

Templates live in `deploy/`:

- `brownworld-artcraft.service` — Node host on `127.0.0.1:4610`, loads `.env`, restarts on failure.
- `artcraft-upstream-updater.service` + `.timer` — hourly check of upstream ArtCraft web releases.
- `artcraft-host-updater.service` + `.timer` — every 5 min fast-forward pull of this repo + restart.

```bash
sudo cp deploy/brownworld-artcraft.service.example /etc/systemd/system/brownworld-artcraft.service
sudo cp deploy/artcraft-upstream-updater.service.example /etc/systemd/system/artcraft-upstream-updater.service
sudo cp deploy/artcraft-upstream-updater.timer.example /etc/systemd/system/artcraft-upstream-updater.timer
sudo cp deploy/artcraft-host-updater.service.example /etc/systemd/system/artcraft-host-updater.service
sudo cp deploy/artcraft-host-updater.timer.example /etc/systemd/system/artcraft-host-updater.timer
sudo systemctl daemon-reload
sudo systemctl enable --now brownworld-artcraft.service artcraft-upstream-updater.timer artcraft-host-updater.timer
```

The self-update timer uses `sudo -n systemctl restart ...`; grant the service user passwordless permission for that one command via `sudo visudo -f /etc/sudoers.d/artcraft-host-updater`:

```
ubuntu ALL=(root) NOPASSWD: /bin/systemctl restart brownworld-artcraft.service
```

(or run the updater differently if you do not want passwordless restart).

## 5. Nginx + HTTPS

Copy `deploy/nginx.conf.example` to `/etc/nginx/sites-available/brownworld-artcraft.conf`, replace the domain/cert paths if needed, enable it, test, reload, then issue the certificate (or reuse existing certbot config):

```bash
sudo ln -sf /etc/nginx/sites-available/brownworld-artcraft.conf /etc/nginx/sites-enabled/brownworld-artcraft.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d brownworld-artcraft.duckdns.org --redirect --non-interactive --agree-tos
```

Key Nginx points:

- `/apps/` is served directly from `/home/ubuntu/artcraft-suite/static` (`root`, `try_files`), with `application/wasm` (already in default `mime.types`), gzip for wasm/js/html/css/json, `Cache-Control: immutable` for hashed JS/WASM, `no-cache` for `index.html` and `manifest.json`. Do **not** apply the host CSP to `/apps/`; official apps are unmodified and load via an inline module script.
- `/api/` and `/auth/` and `/` proxy to `127.0.0.1:4610` with `client_max_body_size 256M`, `proxy_request_buffering off` (streams large app saves to Drive), `X-Forwarded-Proto https` (needed for Secure cookies).
- WebGPU/clipboard work over HTTPS; WebGL2 fallback works on HTTP too.

Verify:

```bash
curl -sS https://brownworld-artcraft.duckdns.org/api/health
curl -sS https://brownworld-artcraft.duckdns.org/api/apps | python3 -m json.tool | head
curl -sSI https://brownworld-artcraft.duckdns.org/apps/deckcraft/ | grep -iE 'HTTP/|cache-control|content-type'
```

## 6. How auto-updates work

- **Upstream apps** (`artcraft-upstream-updater.timer`, hourly): fetches latest official release for each of the 13 app repos, downloads `*-web-*.zip`, verifies `index.html`, installs a versioned directory, atomically flips the symlink, prunes old versions, regenerates `manifest.json` from installed directories. Failures for one app are logged and retried next run; installed apps remain listed.
- **Host repo** (`artcraft-host-updater.timer`, 5 min): if `origin/main` changed, `git pull --ff-only`, `npm install --omit=dev`, restart host service. Keep local config in `.env` (gitignored). Roll back with `git reset --hard <commit>` + restart or disable the timer.
- Logs: `journalctl -u artcraft-upstream-updater.service`, `journalctl -u artcraft-host-updater.service`, and `/home/ubuntu/artcraft-suite/update.log` for manual runs.

## 7. Backups / what is stored

There is **no local document database or file store** by design. User files live in each user's Google Drive. Only `.env` (OAuth client secret + session encryption key) is server state worth backing up safely; back it up offline/secretly, never in Git. If Google tokens are invalidated, users simply sign in again.

## 8. Troubleshooting

| Symptom | Check |
| --- | --- |
| Host shows "Google Drive needs one Google Cloud step" | Add exact redirect URI `https://brownworld-artcraft.duckdns.org/auth/google/callback` to the OAuth web client; page auto-detects within ~12s. Check `curl .../api/me` → `google.reason`. |
| App page 404 | `ls -l /home/ubuntu/artcraft-suite/static/apps` and run `./scripts/update_upstream_apps.sh`; check `journalctl -u artcraft-upstream-updater.service`. |
| WASM loads slowly / fails | Confirm Nginx serves `application/wasm` (MIME) and gzip; hard refresh clears cached index. |
| Save to Drive fails | Check 401 vs 413: 401 = sign in again; 413 = raise `MAX_UPLOAD_BYTES` + Nginx `client_max_body_size`; inspect `journalctl -u brownworld-artcraft.service`. |
| Sign-in works but save creates duplicate files | Expected after Save As/export; normal Save updates the current Drive file tracked by the host. Re-open the file from Drive to continue editing one copy. |
| Auto-save didn't trigger for a particular app | Open the app and press Ctrl/⌘+S / File→Save (the save is still written to Drive). Some upstream apps expose different save command names; host disables auto-save with a hint if `file.save`/`doc.save` isn't available. |
