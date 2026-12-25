#!/usr/bin/env bash
# Keeps the exact upstream ArtCraft web releases current. No app source is patched.
set -euo pipefail
ROOT="${ARTCRAFT_SUITE_ROOT:-/home/ubuntu/artcraft-suite}"
APPS=(pdfcraft wordcraft photocraft gridcraft deckcraft vectorcraft lightcraft designcraft figcraft effectcraft filmcraft soundcraft cadcraft)
mkdir -p "$ROOT" "$ROOT/zip" "$ROOT/releases" "$ROOT/static/apps"
exec 9>"$ROOT/.update.lock"
flock -n 9 || exit 0
log(){ echo "[$(date -u +%FT%TZ)] $*"; }

if command -v gh >/dev/null 2>&1 && gh api user >/dev/null 2>&1; then
  API_MODE=gh
else
  API_MODE=curl
fi
log "GitHub API mode: $API_MODE"

api_get(){
  local path="${1#https://api.github.com/}"
  if [ "$API_MODE" = gh ]; then
    gh api "$path" 2>/dev/null || true
  else
    curl -fsSL --max-time 40 -H 'Accept: application/vnd.github+json' ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "$1" 2>/dev/null || true
  fi
}

for app in "${APPS[@]}"; do
  dest_link="$ROOT/static/apps/$app"
  info=$(api_get "https://api.github.com/repos/storytold/$app/releases/latest")
  tag=$(printf '%s' "$info" | python3 -c "import sys,json; print(json.load(sys.stdin).get('tag_name',''))" 2>/dev/null || true)
  url=$(printf '%s' "$info" | python3 -c "import sys,json,re; d=json.load(sys.stdin); assets=[x for x in d.get('assets',[]) if x['name'].lower().endswith('.zip')]; web=[a for a in assets if re.search(r'(^|[-_.])web([-_.]|$)', a['name'].lower())]; pick=web or [a for a in assets if '$app' in a['name'].lower() and not re.search(r'cli|symbols|source|windows|macos|linux|freebsd', a['name'].lower())]; print((pick or assets)[0]['browser_download_url'] if (pick or assets) else '')" 2>/dev/null || true)
  if [ -z "$tag" ] || [ -z "$url" ]; then
    if [ -L "$dest_link" ]; then log "$app: release metadata unavailable — keeping installed $(cat "$(readlink -f "$dest_link")/.version" 2>/dev/null || echo '?')"; else log "$app: no web release available"; fi
    continue
  fi
  ver="${tag#v}"; name=$(basename "$url")
  dest="$ROOT/releases/$app/$ver"
  if [ -f "$dest/.version" ] && [ "$(cat "$dest/.version")" = "$ver" ] && [ -L "$dest_link" ]; then
    log "$app: up to date ($ver)"
    continue
  fi
  zip="$ROOT/zip/$name"
  if [ ! -f "$zip" ] || [ "$(stat -c%s "$zip" 2>/dev/null || echo 0)" -lt 200000 ]; then
    log "$app: downloading $name ($tag)"
    if ! curl -fL --retry 3 --retry-delay 2 --max-time 900 -o "$zip.part" "$url"; then
      log "$app: download failed, will retry next run"; rm -f "$zip.part"; continue
    fi
    mv "$zip.part" "$zip"
  fi
  mkdir -p "$ROOT/releases/$app"
  tmp=$(mktemp -d "$ROOT/releases/$app/.extract.XXXXXX")
  if ! unzip -q -o "$zip" -d "$tmp"; then log "$app: unzip failed"; rm -rf "$tmp"; continue; fi
  # Adapt to flat zips or nested folders: locate index.html anywhere up to 4 levels deep.
  index_path=$(find "$tmp" -maxdepth 4 -type f -name 'index.html' | head -1)
  [ -n "$index_path" ] || { log "$app: bad archive (no index.html)"; rm -rf "$tmp"; continue; }
  inner=$(dirname "$index_path")
  rm -rf "$dest"; mkdir -p "$dest"
  cp -a "$inner"/. "$dest"/
  printf '%s' "$ver" > "$dest/.version"
  printf '%s' "$tag" > "$dest/.tag"
  ln -sfn "$dest" "$dest_link.next" && mv -Tf "$dest_link.next" "$dest_link"
  find "$ROOT/releases/$app" -mindepth 1 -maxdepth 1 -type d ! -name "$ver" -exec rm -rf {} +
  rm -rf "$tmp"
  log "$app: installed $ver"
done

# Build the manifest from whatever is actually installed on disk, so a GitHub API hiccup can never hide an app.
python3 - "$ROOT" <<'PY'
import json, pathlib, re, html, subprocess, sys, datetime, os
root = pathlib.Path(sys.argv[1])
apps_dir = root / 'static' / 'apps'
manifest_path = apps_dir / 'manifest.json'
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
        if m: title = html.unescape(m.group(1)).strip() or title
        m = re.search(r'<link[^>]+rel=["\'](?:icon|shortcut icon)["\'][^>]+href=["\']\.?/?([^"\']+)', text, re.I)
        if m and (dest / m.group(1)).exists(): icon = m.group(1)
        elif not icon:
            ico_file = next((p for p in dest.rglob('*') if p.is_file() and (p.name.lower().startswith('favicon.') or p.suffix.lower() == '.ico')), None)
            if ico_file: icon = ico_file.relative_to(dest).as_posix()
    size_bytes = sum(p.stat().st_size for p in dest.rglob('*') if p.is_file())
    desc = old_desc.get(app, '')
    if not desc:
        try:
            r = subprocess.run(['gh', 'api', f'repos/storytold/{app}', '--jq', '.description'], capture_output=True, text=True, timeout=20)
            desc = r.stdout.strip() if r.returncode == 0 else ''
        except Exception:
            desc = ''
    apps.append({'id': app, 'name': title, 'version': version, 'tag': tag, 'description': desc, 'icon': icon, 'sizeBytes': size_bytes, 'url': f'/apps/{app}/'})
out = {'updatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'source': 'storytold ArtCraft web releases', 'apps': apps}
manifest_path.write_text(json.dumps(out, indent=2))
print('upstream manifest:', len(apps), 'apps')
PY
