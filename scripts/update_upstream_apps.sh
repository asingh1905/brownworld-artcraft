#!/usr/bin/env bash
# Keeps the exact upstream ArtCraft web releases current. No app source is patched.
set -euo pipefail
ROOT="${ARTCRAFT_SUITE_ROOT:-/home/ubuntu/artcraft-suite}"
APPS=(pdfcraft wordcraft photocraft gridcraft deckcraft vectorcraft lightcraft designcraft figcraft effectcraft filmcraft soundcraft cadcraft)
mkdir -p "$ROOT" "$ROOT/zip" "$ROOT/releases" "$ROOT/static/apps"
exec 9>"$ROOT/.update.lock"
flock -n 9 || exit 0
log(){ echo "[$(date -u +%FT%TZ)] $*"; }

TMP_DIRS=()
cleanup() {
  for d in "${TMP_DIRS[@]:-}"; do
    [ -n "$d" ] && rm -rf "$d" || true
  done
}
trap cleanup EXIT

if command -v gh >/dev/null 2>&1 && gh api user >/dev/null 2>&1; then
  API_MODE=gh
else
  API_MODE=curl
fi
log "GitHub API mode: $API_MODE"

api_get(){
  local url="$1"
  local path="${url#https://api.github.com/}"
  local out=""
  local err_file
  err_file="$(mktemp)"
  if [ "$API_MODE" = gh ]; then
    if ! out="$(gh api "$path" 2>"$err_file")"; then
      log "GitHub API (gh) failed for $path: $(tr '\n' ' ' <"$err_file" | head -c 240)"
      rm -f "$err_file"
      return 1
    fi
  else
    if ! out="$(curl -fsSL --retry 2 --max-time 40 -H 'Accept: application/vnd.github+json' ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "$url" 2>"$err_file")"; then
      log "GitHub API (curl) failed for $path: $(tr '\n' ' ' <"$err_file" | head -c 240)"
      rm -f "$err_file"
      return 1
    fi
  fi
  rm -f "$err_file"
  printf '%s' "$out"
}

precompress_dir() {
  local dir="$1"
  local count=0
  while IFS= read -r -d '' f; do
    if [ ! -f "${f}.gz" ] || [ "$f" -nt "${f}.gz" ]; then
      nice -n 15 ionice -c 3 gzip -9 -k -f "$f" 2>/dev/null || gzip -9 -k -f "$f" || true
      count=$((count + 1))
    fi
  done < <(find "$dir" -type f -size +100k \( -name '*.wasm' -o -name '*.js' -o -name '*.mjs' -o -name '*.css' -o -name '*.bin' -o -name '*.otf' -o -name '*.part-*' \) ! -name '*.gz' ! -name '*.br' -print0)
  if [ "$count" -gt 0 ]; then
    log "pre-compressed $count asset(s) in $dir"
  fi
}

for app in "${APPS[@]}"; do
  dest_link="$ROOT/static/apps/$app"
  if ! info="$(api_get "https://api.github.com/repos/storytold/$app/releases/latest")"; then
    if [ -L "$dest_link" ]; then
      log "$app: release metadata unavailable — keeping installed $(cat "$(readlink -f "$dest_link")/.version" 2>/dev/null || echo '?')"
    fi
    continue
  fi
  parsed="$(printf '%s' "$info" | python3 - "$app" <<'PY'
import json, re, sys
app = sys.argv[1].lower()
try:
    d = json.load(sys.stdin)
except Exception as e:
    print("ERR\tbad json", file=sys.stderr)
    sys.exit(0)
tag = str(d.get("tag_name") or "").strip()
assets = [x for x in (d.get("assets") or []) if str(x.get("name") or "").lower().endswith(".zip")]
web = [a for a in assets if re.search(r"(^|[-_.])web([-_.]|$)", str(a.get("name") or "").lower())]
pick = web or [
    a for a in assets
    if app in str(a.get("name") or "").lower()
    and not re.search(r"cli|symbols|source|windows|macos|linux|freebsd|android|ios|arm64|x86_64|darwin", str(a.get("name") or "").lower())
]
if not tag or not pick:
    sys.exit(0)
chosen = pick[0]
url = str(chosen.get("browser_download_url") or "")
digest = str(chosen.get("digest") or "")
if digest.startswith("sha256:"):
    digest = digest.split(":", 1)[1].strip().lower()
else:
    digest = ""
print(f"{tag}\t{url}\t{digest}")
PY
)"
  IFS=$'\t' read -r tag url expected_sha <<<"$parsed"
  if [ -z "${tag:-}" ] || [ -z "${url:-}" ]; then
    if [ -L "$dest_link" ]; then
      log "$app: no matching web zip in latest release — keeping installed $(cat "$(readlink -f "$dest_link")/.version" 2>/dev/null || echo '?')"
    else
      log "$app: no matching web release available"
    fi
    continue
  fi

  ver="${tag#v}"
  name="$(basename "$url")"
  dest="$ROOT/releases/$app/$ver"
  if [ -f "$dest/.version" ] && [ "$(cat "$dest/.version")" = "$ver" ] && [ -L "$dest_link" ]; then
    log "$app: up to date ($ver)"
    continue
  fi

  zip="$ROOT/zip/$name"
  if [ ! -f "$zip" ] || [ "$(stat -c%s "$zip" 2>/dev/null || echo 0)" -lt 200000 ]; then
    log "$app: downloading $name ($tag)"
    if ! curl -fL --retry 3 --retry-delay 2 --max-time 900 -o "$zip.part" "$url"; then
      log "$app: download failed, will retry next run"
      rm -f "$zip.part"
      continue
    fi
    mv "$zip.part" "$zip"
  fi

  if [ -n "${expected_sha:-}" ]; then
    actual_sha="$(sha256sum "$zip" | awk '{print tolower($1)}')"
    if [ "$actual_sha" != "$expected_sha" ]; then
      log "$app: SHA-256 mismatch for $name (removing bad archive)"
      rm -f "$zip"
      continue
    fi
  fi

  mkdir -p "$ROOT/releases/$app"
  tmp="$(mktemp -d "$ROOT/releases/$app/.extract.XXXXXX")"
  TMP_DIRS+=("$tmp")
  if ! unzip -q -o "$zip" -d "$tmp"; then
    log "$app: unzip failed (removing corrupt archive $name)"
    rm -f "$zip"
    rm -rf "$tmp"
    continue
  fi

  # Pick shallowest index.html within 4 levels.
  index_path="$(find "$tmp" -maxdepth 4 -type f -name 'index.html' -printf '%d\t%p\n' | sort -n | head -1 | cut -f2- || true)"
  if [ -z "$index_path" ]; then
    log "$app: bad archive (no index.html)"
    rm -rf "$tmp"
    continue
  fi

  inner="$(dirname "$index_path")"
  stage="$ROOT/releases/$app/.stage-${ver}-$$"
  TMP_DIRS+=("$stage")
  rm -rf "$stage"
  mkdir -p "$stage"
  cp -a "$inner"/. "$stage"/
  printf '%s' "$ver" > "$stage/.version"
  printf '%s' "$tag" > "$stage/.tag"
  precompress_dir "$stage"
  rm -rf "$dest"
  mv "$stage" "$dest"
  ln -sfn "$dest" "$dest_link.next" && mv -Tf "$dest_link.next" "$dest_link"
  rm -rf "$tmp"

  # Keep the most recent previous version for 24h for quick rollback; prune older versions.
  find "$ROOT/releases/$app" -mindepth 1 -maxdepth 1 -type d ! -name "$ver" ! -name '.*' -mtime +0 -exec rm -rf {} + 2>/dev/null || true
  # Prune cached zips for this app except the newly installed archive.
  find "$ROOT/zip" -maxdepth 1 -type f -iname "*${app}*.zip" ! -name "$name" -delete 2>/dev/null || true
  log "$app: installed $ver"
done

# Build manifest atomically from disk so a GitHub API hiccup can never hide an app.
API_MODE="$API_MODE" python3 - "$ROOT" <<'PY'
import datetime, html, json, os, pathlib, re, subprocess, sys, urllib.request

root = pathlib.Path(sys.argv[1])
apps_dir = root / 'static' / 'apps'
manifest_path = apps_dir / 'manifest.json'
api_mode = os.environ.get('API_MODE', 'curl')
gh_token = os.environ.get('GITHUB_TOKEN', '')

old_desc = {}
old_icon = {}
if manifest_path.exists():
    try:
        old = json.loads(manifest_path.read_text())
        for a in old.get('apps', []):
            old_desc[a.get('id')] = a.get('description', '')
            old_icon[a.get('id')] = a.get('icon', '')
    except Exception:
        pass

def fetch_desc(app_id):
    if api_mode == 'gh':
        try:
            r = subprocess.run(['gh', 'api', f'repos/storytold/{app_id}', '--jq', '.description'], capture_output=True, text=True, timeout=20)
            return r.stdout.strip() if r.returncode == 0 else ''
        except Exception:
            return ''
    try:
        req = urllib.request.Request(
            f'https://api.github.com/repos/storytold/{app_id}',
            headers={'Accept': 'application/vnd.github+json', **({'Authorization': f'Bearer {gh_token}'} if gh_token else {})},
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            return str(json.loads(resp.read().decode()).get('description') or '').strip()
    except Exception:
        return ''

apps = []
for link in sorted(apps_dir.iterdir()):
    if not link.is_symlink() or not link.is_dir():
        continue
    app = link.name
    dest = link.resolve()
    version = (dest / '.version').read_text().strip() if (dest / '.version').exists() else ''
    tag = (dest / '.tag').read_text().strip() if (dest / '.tag').exists() else ('v' + version if version else '')
    idx = dest / 'index.html'
    title = app[0].upper() + app[1:]
    icon = old_icon.get(app, '')
    if idx.exists():
        text = idx.read_text(errors='ignore')
        m = re.search(r'<title>(.*?)</title>', text, re.I | re.S)
        if m:
            title = html.unescape(m.group(1)).strip() or title
        m = re.search(r'<link[^>]+rel=["\'](?:icon|shortcut icon)["\'][^>]+href=["\']\.?/?([^"\']+)', text, re.I)
        if m and (dest / m.group(1)).exists():
            icon = m.group(1)
        elif not icon:
            ico_file = next((p for p in dest.rglob('*') if p.is_file() and (p.name.lower().startswith('favicon.') or p.suffix.lower() == '.ico')), None)
            if ico_file:
                icon = ico_file.relative_to(dest).as_posix()
    # Count original uncompressed assets (skip generated .gz/.br sidecars for accurate build size)
    size_bytes = sum(p.stat().st_size for p in dest.rglob('*') if p.is_file() and not p.name.endswith(('.gz', '.br')))
    desc = old_desc.get(app, '') or fetch_desc(app)
    apps.append({'id': app, 'name': title, 'version': version, 'tag': tag, 'description': desc, 'icon': icon, 'sizeBytes': size_bytes, 'url': f'/apps/{app}/'})

out = {'updatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'source': 'storytold ArtCraft web releases', 'apps': apps}
tmp_path = manifest_path.with_suffix('.json.tmp')
tmp_path.write_text(json.dumps(out, indent=2))
os.replace(tmp_path, manifest_path)
print('upstream manifest:', len(apps), 'apps')
PY
