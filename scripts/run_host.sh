#!/usr/bin/env bash
# Stable entrypoint for systemd: adapts if package.json main or scripts.start changes.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ -f package.json ]; then
  entry=$(node -e "try{const p=require('./package.json'); process.stdout.write(p.main || '')}catch{}" 2>/dev/null || true)
  if [ -n "$entry" ] && [ -f "$entry" ]; then
    exec node --disable-warning=ExperimentalWarning "$entry"
  fi
  if node -e "const s=require('./package.json'); process.exit(s.scripts && s.scripts.start ? 0 : 1)" 2>/dev/null; then
    exec npm start --silent
  fi
fi
exec node --disable-warning=ExperimentalWarning server/index.js
