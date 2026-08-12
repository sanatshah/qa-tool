import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SDKCustomTool, SDKJsonValue } from "@cursor/sdk";
import {
  ensureIntentsInCatalog,
  INTENT_CATALOG_REL,
  readIntentCatalog,
  supportedIntentSchema,
  upsertIntentCatalog,
} from "../lib/intents.js";
import {
  transcriptEvalCaseSchema,
  type TranscriptEvalCase,
} from "../lib/transcript-eval.js";

export function createGoldenBuilderTools(
  workspaceDir: string,
): Record<string, SDKCustomTool> {
  return {
    load_intent_catalog: {
      description:
        "Load the supported intent catalog from intents/catalog.json. Use when mapping a redacted transcript to stable intent ids for a TranscriptEvalCase.",
      inputSchema: {
        type: "object",
        properties: {},
      },
      async execute() {
        const catalog = await readIntentCatalog(workspaceDir);
        return {
          ok: true,
          path: INTENT_CATALOG_REL,
          version: catalog.version,
          intentCount: catalog.intents.length,
          intents: catalog.intents,
        };
      },
    },

    upsert_intent_catalog: {
      description:
        "Upsert supported intents into intents/catalog.json. Use during transcript golden authoring when the conversation maps to a new intent or when enriching label/category/description/examples for an existing id.",
      inputSchema: {
        type: "object",
        properties: {
          intents: {
            type: "array",
            description: "Intent rows to add or enrich in the catalog.",
            items: { type: "object" },
          },
          version: {
            type: "string",
            description: "Optional catalog version string to write.",
          },
        },
        required: ["intents"],
      },
      async execute(args) {
        const intentsRaw = args.intents;
        if (!Array.isArray(intentsRaw) || intentsRaw.length === 0) {
          return { ok: false, error: "intents must be a non-empty array." };
        }
        const intents = intentsRaw.map((row) => supportedIntentSchema.parse(row));
        const version =
          typeof args.version === "string" ? args.version : undefined;
        const result = await upsertIntentCatalog(workspaceDir, intents, {
          version,
        });
        return { ok: true, ...result } as SDKJsonValue;
      },
    },

    write_transcript_eval: {
      description:
        "Validate and write a TranscriptEvalCase golden to scenarios/regression/. Call after mapping a redacted transcript to intents, setup, steps, and baseline.",
      inputSchema: {
        type: "object",
        properties: {
          evalCase: {
            type: "object",
            description: "Full TranscriptEvalCase object (camelCase).",
          },
          overwrite: {
            type: "boolean",
            description: "When true, replace an existing file with the same id.",
          },
        },
        required: ["evalCase"],
      },
      async execute(args) {
        const parsed = transcriptEvalCaseSchema.safeParse(args.evalCase);
        if (!parsed.success) {
          return {
            ok: false,
            error: "Invalid TranscriptEvalCase",
            issues: parsed.error.issues.map((issue: { path: (string | number)[]; message: string }) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          };
        }

        const golden: TranscriptEvalCase = {
          ...parsed.data,
          lane: "regression",
        };

        const dir = path.join(workspaceDir, "scenarios", "regression");
        await mkdir(dir, { recursive: true });
        const rel = path.join("scenarios", "regression", `${golden.id}.json`);
        const abs = path.join(workspaceDir, rel);
        const overwrite = args.overwrite === true;

        if (!overwrite) {
          try {
            await access(abs);
            return {
              ok: false,
              error: `Golden already exists at ${rel}; pass overwrite=true to replace.`,
              path: rel,
            };
          } catch {
            // file absent — proceed
          }
        }

        await writeFile(abs, `${JSON.stringify(golden, null, 2)}\n`, "utf8");
        const catalog = await ensureIntentsInCatalog(
          workspaceDir,
          golden.intents,
        );
        return {
          ok: true,
          path: rel,
          id: golden.id,
          intents: golden.intents,
          stepCount: golden.steps.length,
          baselineCount: golden.baseline.length,
          catalogPath: catalog.path,
          catalogAdded: catalog.added,
          catalogIntentCount: catalog.intentCount,
        } as SDKJsonValue;
      },
    },
  };
}

export function normalizeToolName(name: string): string {
  const marker = "__";
  const index = name.lastIndexOf(marker);
  return index === -1 ? name : name.slice(index + marker.length);
}
