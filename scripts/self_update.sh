#!/usr/bin/env bash
# Pulls this host repo when GitHub main changes, then restarts the host service.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
git remote get-url origin >/dev/null 2>&1 || exit 0
before=$(git rev-parse HEAD)
git fetch origin main --quiet
remote=$(git rev-parse origin/main)
if [ "$before" != "$remote" ]; then
  git pull --ff-only origin main --quiet
  npm install --omit=dev --silent
  if sudo -n systemctl restart brownworld-artcraft.service 2>/dev/null; then :; else systemctl restart brownworld-artcraft.service; fi
  echo "[$(date -u +%FT%TZ)] host updated $before -> $remote"
fi
