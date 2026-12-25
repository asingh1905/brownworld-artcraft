#!/usr/bin/env bash
# Pulls this host repo when GitHub main changes, restarts the host, verifies health,
# and rolls back to the previous commit automatically if the new version is unhealthy.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
git remote get-url origin >/dev/null 2>&1 || exit 0
before=$(git rev-parse HEAD)
git fetch origin main --quiet
remote=$(git rev-parse origin/main)
if [ "$before" = "$remote" ]; then
  exit 0
fi
echo "[$(date -u +%FT%TZ)] host update $before -> $remote"

# Keep local config in .env (ignored) and official apps outside this repo.
git reset --hard origin/main --quiet
npm install --omit=dev --silent

PORT_VALUE=$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | tr -d ' "' || true)
PORT_VALUE="${PORT_VALUE:-4610}"

restart_host() {
  if sudo -n systemctl restart brownworld-artcraft.service 2>/dev/null; then
    return 0
  fi
  systemctl restart brownworld-artcraft.service
}

healthy() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS --max-time 3 "http://127.0.0.1:${PORT_VALUE}/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if restart_host && healthy; then
  echo "[$(date -u +%FT%TZ)] host updated and healthy at $remote"
  exit 0
fi

echo "[$(date -u +%FT%TZ)] new commit $remote unhealthy; rolling back to $before"
git reset --hard "$before" --quiet
npm install --omit=dev --silent || true
restart_host || true
if healthy; then
  echo "[$(date -u +%FT%TZ)] rollback healthy at $before"
else
  echo "[$(date -u +%FT%TZ)] rollback health check failed"
fi
exit 1
