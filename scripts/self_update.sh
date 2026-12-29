#!/usr/bin/env bash
# Pulls this host repo when GitHub main changes, restarts the host, verifies health + commit,
# and rolls back to the previous commit automatically if any step fails.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPO_DIR"

LOCK_FILE="${REPO_DIR}/.self_update.lock"
FAILED_FILE="${REPO_DIR}/.self_update.failed_commit"
exec 9>"$LOCK_FILE"
flock -n 9 || exit 0

export GIT_TERMINAL_PROMPT=0
log() { echo "[$(date -u +%FT%TZ)] $*"; }

git remote get-url origin >/dev/null 2>&1 || exit 0

before="$(git rev-parse HEAD)"
before_short="$(git rev-parse --short HEAD)"

if ! timeout 60 git fetch origin main --quiet; then
  log "git fetch failed; skipping this cycle"
  exit 0
fi

remote="$(git rev-parse origin/main)"
remote_short="$(git rev-parse --short origin/main)"

if [ "$before" = "$remote" ]; then
  exit 0
fi

if [ -f "$FAILED_FILE" ] && [ "$(cat "$FAILED_FILE" 2>/dev/null || true)" = "$remote" ]; then
  log "skipping previously failed commit $remote_short (delete $FAILED_FILE to retry)"
  exit 0
fi

log "host update $before_short -> $remote_short"

PORT_VALUE=$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | sed 's/[[:space:]]*#.*$//' | tr -d ' "' || true)
PORT_VALUE="${PORT_VALUE:-4610}"
if ! [[ "$PORT_VALUE" =~ ^[0-9]+$ ]]; then
  PORT_VALUE="4610"
fi

lock_changed=0
if ! git diff --quiet "$before" "$remote" -- package.json package-lock.json 2>/dev/null; then
  lock_changed=1
fi

install_deps() {
  if [ -f package-lock.json ]; then
    npm ci --omit=dev
  else
    npm install --omit=dev
  fi
}

restart_host() {
  if command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    if ! sudo -n systemctl restart brownworld-artcraft.service; then
      log "sudo systemctl restart brownworld-artcraft.service failed"
      return 1
    fi
    return 0
  fi
  systemctl restart brownworld-artcraft.service
}

healthy() {
  local expected_commit="$1"
  local body=""
  for _ in $(seq 1 15); do
    body="$(curl -fsS --max-time 3 "http://127.0.0.1:${PORT_VALUE}/api/health" 2>/dev/null || true)"
    if [ -n "$body" ] && EXPECTED_COMMIT="$expected_commit" python3 -c '
import json, os, sys
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(1)
exp = os.environ["EXPECTED_COMMIT"]
ok = data.get("ok") is True and str(data.get("commit", "")) in (exp, "unknown")
sys.exit(0 if ok else 1)
' <<<"$body"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

rolled_back=0
rollback() {
  if [ "$rolled_back" -eq 1 ]; then
    return
  fi
  rolled_back=1
  echo "$remote" > "$FAILED_FILE"
  log "update to $remote_short failed; rolling back to $before_short"
  git reset --hard "$before" --quiet || true
  if [ "$lock_changed" -eq 1 ]; then
    install_deps || log "rollback dependency install failed"
  fi
  restart_host || log "rollback restart failed"
  if healthy "$before_short"; then
    log "rollback healthy at $before_short"
  else
    log "rollback health check failed at $before_short"
  fi
}

on_err() {
  local code=$?
  rollback
  exit "$code"
}
trap on_err ERR

# Keep local config in .env (ignored) and official apps outside this repo.
git reset --hard "$remote" --quiet
if [ "$lock_changed" -eq 1 ]; then
  install_deps
fi
restart_host
if ! healthy "$remote_short"; then
  log "health check failed for $remote_short"
  rollback
  exit 1
fi

trap - ERR
rm -f "$FAILED_FILE"
log "host updated and healthy at $remote_short"
