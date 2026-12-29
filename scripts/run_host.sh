#!/usr/bin/env bash
# Stable entrypoint for systemd: adapts if package.json main or scripts.start changes.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPO_DIR"

if [ -f package.json ]; then
  entry=$(node -e "
    const fs = require('node:fs');
    const path = require('node:path');
    try {
      const p = JSON.parse(fs.readFileSync('package.json', 'utf8'));
      const main = String(p.main || '').trim();
      if (!main) process.exit(0);
      const resolved = path.resolve(main);
      const root = path.resolve('.');
      if (resolved.startsWith(root + path.sep) && fs.statSync(resolved).isFile()) {
        process.stdout.write(resolved);
      }
    } catch {}
  " 2>/dev/null || true)
  if [ -n "$entry" ]; then
    exec node --disable-warning=ExperimentalWarning "$entry"
  fi
  if node -e "const p=require('./package.json'); process.exit(p.scripts && p.scripts.start ? 0 : 1)" 2>/dev/null; then
    exec npm start
  fi
fi

exec node --disable-warning=ExperimentalWarning "$REPO_DIR/server/index.js"
