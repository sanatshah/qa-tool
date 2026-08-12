---
name: init
description: >-
  Installs dependencies and prepares the qa-tool app to run.
  Use when the user asks to init, set up, bootstrap, or install the project,
  or when npm install / first-run setup is needed before npm run dev.
---

# Init (qa-tool)

Prepare this repo so `npm run dev` works.

## Checklist

```
Init progress:
- [ ] Node.js version
- [ ] Root npm install
- [ ] Client npm install
- [ ] .env present
- [ ] CURSOR_API_KEY noted
```

## Steps

Run from the repo root (`qa-tool/`).

### 1. Node.js

Require **Node.js 22.13+**:

```bash
node -v
```

If below 22.13, stop and tell the user to upgrade before continuing.

### 2. Install dependencies

```bash
npm install
npm install --prefix client
```

### 3. Environment file

If `.env` is missing, copy the example (do not overwrite an existing `.env`):

```bash
test -f .env || cp .env.example .env
```

### 4. API key

The server loads `.env` from the repo root (existing shell env wins). It needs `CURSOR_API_KEY`.

- If `.env` already has a non-empty `CURSOR_API_KEY`, note that it is ready.
- Else if `CURSOR_API_KEY` is set in the shell, note that it is ready.
- Else tell the user to add it to `.env` (copied from `.env.example`):

```bash
CURSOR_API_KEY="your-key"
```

Key source: [Cursor Dashboard → API Keys](https://cursor.com/dashboard/api).

Without the key, Intents/Evals still work; PDF golden builds return 503.

### 5. Done

Report:

- Install succeeded (or paste the failure)
- Whether `.env` was created or already existed
- Whether `CURSOR_API_KEY` is available via `.env` or the shell environment
- How to run: `npm run dev`
  - SDK server: `http://127.0.0.1:3001`
  - UI: `http://localhost:5173`

Do **not** start the app unless the user asks. Init only prepares the workspace.
