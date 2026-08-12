import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { SANDBOX_ROOT } from "../config.js";
import type { IntentCatalog } from "./intents.js";
import { fixtureKind } from "./transcript-eval.js";

type FixtureLane = "regression" | "progression";

export type EvalSummary = {
  id: string;
  lane: FixtureLane;
  path: string;
  kind: "transcript" | "legacy";
  summary?: string;
  intents?: string[];
  expectedIntent?: string;
  stub?: boolean;
  maxTurns?: number;
  maxTokens?: number;
};

async function listJsonFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

async function loadEvalSummaries(lane: FixtureLane): Promise<EvalSummary[]> {
  const dir = path.join(SANDBOX_ROOT, "scenarios", lane);
  const files = await listJsonFiles(dir);
  const out: EvalSummary[] = [];

  for (const file of files) {
    try {
      const raw = JSON.parse(await readFile(file, "utf8")) as {
        id?: string;
        summary?: string;
        expectedIntent?: string;
        intents?: string[];
        notes?: string;
        stub?: boolean;
        maxTurns?: number;
        maxTokens?: number;
      };
      const id = raw.id ?? path.basename(file, ".json");
      out.push({
        id,
        lane,
        path: path.relative(SANDBOX_ROOT, file),
        kind: fixtureKind(raw),
        summary: typeof raw.summary === "string" ? raw.summary : undefined,
        intents: Array.isArray(raw.intents) ? raw.intents : undefined,
        expectedIntent: raw.expectedIntent,
        stub:
          raw.stub === true ||
          (typeof raw.notes === "string" && /stub/i.test(raw.notes)),
        maxTurns: raw.maxTurns,
        maxTokens: raw.maxTokens,
      });
    } catch {
      out.push({
        id: path.basename(file, ".json"),
        lane,
        path: path.relative(SANDBOX_ROOT, file),
        kind: "legacy",
      });
    }
  }

  return out;
}

export async function readIntentCatalogResponse() {
  const abs = path.join(SANDBOX_ROOT, "intents", "catalog.json");
  try {
    const catalog = JSON.parse(await readFile(abs, "utf8")) as IntentCatalog;
    return Response.json({
      ok: true,
      path: "intents/catalog.json",
      version: catalog.version,
      intentCount: catalog.intents.length,
      intents: catalog.intents,
    });
  } catch {
    return Response.json(
      { ok: false, error: "Intent catalog not found." },
      { status: 404 },
    );
  }
}

export async function readEvalListResponse(lane: "regression" | "progression" | "all") {
  const regression =
    lane === "progression" ? [] : await loadEvalSummaries("regression");
  const progression =
    lane === "regression" ? [] : await loadEvalSummaries("progression");
  const evals = [...regression, ...progression];
  return Response.json({
    ok: true,
    lane,
    count: evals.length,
    evals,
  });
}

function sanitizeCaseId(value: string): string {
  const id = value
    .trim()
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return id || "transcript";
}

export async function readEvalCaseResponse(caseId: string) {
  const id = sanitizeCaseId(caseId);
  for (const lane of ["regression", "progression"] as const) {
    const abs = path.join(SANDBOX_ROOT, "scenarios", lane, `${id}.json`);
    try {
      const raw = JSON.parse(await readFile(abs, "utf8")) as Record<
        string,
        unknown
      >;
      return Response.json({
        ok: true,
        lane,
        path: path.relative(SANDBOX_ROOT, abs),
        kind: fixtureKind(raw),
        case: raw,
      });
    } catch {
      // try next lane
    }
  }
  return Response.json(
    { ok: false, error: `Eval case not found: ${id}` },
    { status: 404 },
  );
}
