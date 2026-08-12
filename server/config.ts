import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = path.dirname(fileURLToPath(import.meta.url));

/** qa-tool repo root. */
export const REPO_ROOT = path.resolve(serverDir, "..");

/** Local workspace for intents, eval goldens, and transcript inbox. */
export const SANDBOX_ROOT = path.join(REPO_ROOT, "workspace");

const envPath = path.join(REPO_ROOT, ".env");
if (existsSync(envPath)) {
  // Existing process env wins; .env only fills missing keys.
  process.loadEnvFile(envPath);
}

export const SERVER_PORT = Number(process.env.TEST_TOOL_SDK_PORT ?? 3001);

export const CURSOR_API_KEY = process.env.CURSOR_API_KEY?.trim();

export const DEFAULT_MODEL = {
  id: process.env.TEST_TOOL_SDK_MODEL ?? "grok-4.5",
  params: [
    { id: "effort", value: "high" },
    { id: "fast", value: "true" },
  ],
};
