# Host auto-update proof

Date: 2026-12-25 (UTC)

This file was added from a **separate clone** of `asingh1905/brownworld-artcraft` and pushed to `origin/main` after the live server had already been set up. It deliberately did not exist in the server's working checkout when this commit was created.

- Base commit already served by the host: `eb06f2e`
- Server path: `/home/ubuntu/brownworld-artcraft` (separate from this temporary clone)
- Next step: `artcraft-host-updater.service` / `artcraft-host-updater.timer` fetches `origin/main`, resets the host checkout to the new commit, runs `npm install --omit=dev`, restarts via `scripts/run_host.sh`, and checks `/api/health`.
- Proof to check after the timer/manual service run: this file exists in `/home/ubuntu/brownworld-artcraft/docs/AUTOUPDATE_PROOF.md` **only because the host pulled it**, `/api/health` reports this proof commit, and the service stayed healthy.
- If a future commit breaks `/api/health`, `scripts/self_update.sh` rolls back to the previous commit automatically and restarts; `.env` and `/home/ubuntu/artcraft-suite` are untouched by the reset.

This is a real pull-path proof for the host repo, paired with the upstream LightCraft 0.23.0 → 0.24.0 auto-update recorded in systemd journal.

## Observed result (after this proof commit was pushed)

- `artcraft-host-updater.service` journal:
  - `host update eb06f2e4b8394be1bc0abd3616ccae1efc393292 -> 2e7555092d8eef96e73ef0a7b04500fcdf992c19`
  - `host updated and healthy at 2e7555092d8eef96e73ef0a7b04500fcdf992c19`
  - systemd `Result=success`, `ExecMainStatus=0`
- Host server `/home/ubuntu/brownworld-artcraft`:
  - `git HEAD` = `2e7555092d8eef96e73ef0a7b04500fcdf992c19`
  - this proof file exists only after the pull
  - `/api/health` = `{ok:true, commit:"2e75550", apps:13, memoryMb:57, activeUploads:0, queuedUploads:0}` (memory 57–67 MB observed)
  - `/`, `/apps/deckcraft/` returned 200; `brownworld-artcraft.service` active
  - OAuth remained `oauthReady:true`; `.env` and `/home/ubuntu/artcraft-suite` untouched.
