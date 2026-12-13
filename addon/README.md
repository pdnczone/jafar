# SNI Hunter — NX Panel Addon (Milestone M6)

Planned standalone Go HTTP server targeting [NX Panel Addons](https://addons.nx-panel.org/developers).

## Planned Architecture (M6)
- **Single Go binary / container** deployed on the Iran host.
- **Imports shared Go core** (`probe/internal/...`, including `probe/internal/scoring`, `probe/internal/reality`, `probe/internal/tlsprobe`, `probe/internal/discover`) so scanning and scoring are 100% identical to the desktop app.
- **Embeds the same React frontend** built in web mode (`npm run build:web` -> `dist-web/`, which uses `src/lib/client/httpClient.ts` against `/api/v1/*` + SSE with zero Tauri runtime dependencies).
- **Own SQLite database** for SNIs, scans, results, and settings.
- **NX Panel Integration**: Communicates with NX Panel strictly via API token + webhook (e.g., applying a chosen SNI directly to an NX Panel REALITY template/inbound or alerting on SNI degradation).
