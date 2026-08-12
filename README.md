# qa-tool

Golden-authoring UI for Cortex care transcripts. Backend uses [`@cursor/sdk`](https://cursor.com/docs/api/sdk/typescript) local agents.

## Architecture

| Layer | Stack |
| --- | --- |
| UI | React + Vite (`client/`) |
| Backend | Node server on port **3001** using `@cursor/sdk` local agents |
| Agent tools | SDK `local.customTools` (load/upsert catalog, write golden) |
| Data | Local `workspace/` (intents, scenarios, transcript inbox) |

## Prerequisites

1. **Node.js 22.13+**
2. **`CURSOR_API_KEY`** — user or service-account key from [Cursor Dashboard → API Keys](https://cursor.com/dashboard/api). Put it in `.env` at the repo root (see `.env.example`), or export it in your shell.

## Install

From the repo root:

```bash
npm install
npm install --prefix client
```

## Run

```bash
npm run dev
```

- SDK server: `http://127.0.0.1:3001`
- Vite UI: `http://localhost:5173` (proxies `/v1/*` to the SDK server)

Override the server port with `TEST_TOOL_SDK_PORT`.

## Tabs

- **Create new test** — drop a redacted transcript PDF, stream the local SDK agent, inspect written artifacts
- **Intents** — `GET /v1/channels/transcripts/intents` → `workspace/intents/catalog.json`
- **Evals** — list and load goldens from `workspace/scenarios/`

## Workspace layout

All intents and eval JSON live in this repo under `workspace/`:

```
workspace/
  intents/catalog.json
  scenarios/regression/*.json
  scenarios/progression/*.json
  transcripts/inbox/          # uploaded PDFs (gitignored)
```

The golden builder reads and writes only these paths.

## Build

```bash
npm run build
```

Output: `client/dist/`

## Notes

- Golden builder runs a **local** SDK agent (`agent-*` id). Cloud agents (`bc-*`) are rejected.
- Without `CURSOR_API_KEY`, read-only tabs (Intents, Evals) still work; PDF upload returns 503.
