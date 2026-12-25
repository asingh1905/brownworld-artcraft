# Host auto-update proof

Date: 2026-12-25 (UTC)

This file was added from a **separate clone** of `asingh1905/brownworld-artcraft` and pushed to `origin/main` after the live server had already been set up. It deliberately did not exist in the server's working checkout when this commit was created.

- Base commit already served by the host: `eb06f2e`
- Server path: `/home/ubuntu/brownworld-artcraft` (separate from this temporary clone)
- Next step: `artcraft-host-updater.service` / `artcraft-host-updater.timer` fetches `origin/main`, resets the host checkout to the new commit, runs `npm install --omit=dev`, restarts via `scripts/run_host.sh`, and checks `/api/health`.
- Proof to check after the timer/manual service run: this file exists in `/home/ubuntu/brownworld-artcraft/docs/AUTOUPDATE_PROOF.md` **only because the host pulled it**, `/api/health` reports this proof commit, and the service stayed healthy.
- If a future commit breaks `/api/health`, `scripts/self_update.sh` rolls back to the previous commit automatically and restarts; `.env` and `/home/ubuntu/artcraft-suite` are untouched by the reset.

This is a real pull-path proof for the host repo, paired with the upstream LightCraft 0.23.0 → 0.24.0 auto-update recorded in systemd journal.
