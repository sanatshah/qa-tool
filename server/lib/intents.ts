import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/** Canonical intent id — snake_case, stable across fixtures + scorers */
export type IntentId = string;

export type IntentCategory =
  | "billing"
  | "plan"
  | "orders"
  | "porting"
  | "support"
  | "auth"
  | "other";

export type SupportedIntent = {
  id: IntentId;
  label: string;
  category: IntentCategory;
  description: string;
  /** Example care-rep / customer phrasings that map here */
  examples?: string[];
  /** Typical successful end states for this intent */
  defaultResolutions?: IntentResolution[];
};

export type IntentResolution =
  | "resolved_info"
  | "resolved_action"
  | "resolved_guidance"
  | "denied_with_workaround"
  | "escalated"
  | "unresolved";

export type IntentCatalog = {
  version: string;
  intents: SupportedIntent[];
};

export const INTENT_CATALOG_REL = path.join("intents", "catalog.json");

const intentResolutionSchema = z.enum([
  "resolved_info",
  "resolved_action",
  "resolved_guidance",
  "denied_with_workaround",
  "escalated",
  "unresolved",
]);

export const supportedIntentSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z][a-z0-9_]*$/, "Intent id must be snake_case"),
  label: z.string().min(1),
  category: z.enum([
    "billing",
    "plan",
    "orders",
    "porting",
    "support",
    "auth",
    "other",
  ]),
  description: z.string().min(1),
  examples: z.array(z.string().min(1)).optional(),
  defaultResolutions: z.array(intentResolutionSchema).optional(),
});

export const intentCatalogSchema = z.object({
  version: z.string().min(1),
  intents: z.array(supportedIntentSchema),
});

export function humanizeIntentId(id: string): string {
  return id
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Minimal catalog row when a golden references an intent not yet registered. */
export function stubIntentFromId(id: string): SupportedIntent {
  return {
    id,
    label: humanizeIntentId(id),
    category: "other",
    description: "Auto-added from transcript golden authoring.",
  };
}

function emptyCatalog(): IntentCatalog {
  return { version: "1.0.0", intents: [] };
}

export async function readIntentCatalog(
  workspaceDir: string,
): Promise<IntentCatalog> {
  const abs = path.join(workspaceDir, INTENT_CATALOG_REL);
  try {
    const raw = JSON.parse(await readFile(abs, "utf8")) as unknown;
    const parsed = intentCatalogSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    // Tolerate a partially authored file (e.g. empty intents array with drift).
    if (
      raw &&
      typeof raw === "object" &&
      Array.isArray((raw as IntentCatalog).intents)
    ) {
      const intents = (raw as IntentCatalog).intents
        .map((row) => supportedIntentSchema.safeParse(row))
        .filter((r) => r.success)
        .map((r) => r.data);
      return {
        version:
          typeof (raw as IntentCatalog).version === "string"
            ? (raw as IntentCatalog).version
            : "1.0.0",
        intents,
      };
    }
  } catch {
    // missing or unreadable — start fresh
  }
  return emptyCatalog();
}

export async function writeIntentCatalog(
  workspaceDir: string,
  catalog: IntentCatalog,
): Promise<string> {
  const abs = path.join(workspaceDir, INTENT_CATALOG_REL);
  await mkdir(path.dirname(abs), { recursive: true });
  const normalized: IntentCatalog = {
    version: catalog.version,
    intents: [...catalog.intents].sort((a, b) => a.id.localeCompare(b.id)),
  };
  await writeFile(abs, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return INTENT_CATALOG_REL;
}

function mergeIntent(
  existing: SupportedIntent | undefined,
  incoming: SupportedIntent,
): SupportedIntent {
  if (!existing) return incoming;
  return {
    id: existing.id,
    label: incoming.label || existing.label,
    category: incoming.category || existing.category,
    description: incoming.description || existing.description,
    examples:
      incoming.examples && incoming.examples.length > 0
        ? incoming.examples
        : existing.examples,
    defaultResolutions:
      incoming.defaultResolutions && incoming.defaultResolutions.length > 0
        ? incoming.defaultResolutions
        : existing.defaultResolutions,
  };
}

export type UpsertIntentCatalogResult = {
  path: string;
  version: string;
  added: string[];
  updated: string[];
  unchanged: string[];
  intentCount: number;
  intents: SupportedIntent[];
};

/** Merge full intent rows into the catalog (add or enrich by id). */
export async function upsertIntentCatalog(
  workspaceDir: string,
  intents: SupportedIntent[],
  options?: { version?: string },
): Promise<UpsertIntentCatalogResult> {
  const catalog = await readIntentCatalog(workspaceDir);
  const byId = new Map(catalog.intents.map((row) => [row.id, row]));
  const added: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];

  for (const incoming of intents) {
    const prev = byId.get(incoming.id);
    if (!prev) {
      byId.set(incoming.id, incoming);
      added.push(incoming.id);
      continue;
    }
    const next = mergeIntent(prev, incoming);
    const changed = JSON.stringify(prev) !== JSON.stringify(next);
    byId.set(incoming.id, next);
    if (changed) updated.push(incoming.id);
    else unchanged.push(incoming.id);
  }

  const nextCatalog: IntentCatalog = {
    version: options?.version ?? catalog.version,
    intents: [...byId.values()],
  };
  const rel = await writeIntentCatalog(workspaceDir, nextCatalog);
  return {
    path: rel,
    version: nextCatalog.version,
    added,
    updated,
    unchanged,
    intentCount: nextCatalog.intents.length,
    intents: nextCatalog.intents,
  };
}

/**
 * Ensure every intent id exists in the catalog. Missing ids get stub rows;
 * existing rich rows are left untouched.
 */
export async function ensureIntentsInCatalog(
  workspaceDir: string,
  intentIds: string[],
): Promise<UpsertIntentCatalogResult> {
  const unique = [
    ...new Set(
      intentIds
        .map((id) => id.trim().toLowerCase())
        .filter((id) => /^[a-z][a-z0-9_]*$/.test(id)),
    ),
  ];
  const catalog = await readIntentCatalog(workspaceDir);
  const existing = new Set(catalog.intents.map((row) => row.id));
  const stubs = unique
    .filter((id) => !existing.has(id))
    .map((id) => stubIntentFromId(id));
  if (stubs.length === 0) {
    return {
      path: INTENT_CATALOG_REL,
      version: catalog.version,
      added: [],
      updated: [],
      unchanged: unique,
      intentCount: catalog.intents.length,
      intents: catalog.intents,
    };
  }
  return upsertIntentCatalog(workspaceDir, stubs);
}
