import { z } from "zod";
import type { IntentId, IntentResolution } from "./intents.js";

export type ScenarioLane = "regression" | "progression";

export type EvalStep = {
  /** Natural-language care-rep action for computer-use / Agent SDK */
  action: string;
  /** Optional expected primary intent for this step */
  expectIntent?: IntentId;
};

export type IntentBaseline = {
  intent: IntentId;
  resolution: IntentResolution;
  /** Facts / claims that must appear in the run (or structured actions) */
  mustInclude: string[];
  /** Facts that must NOT appear (hallucination / wrong offers) */
  mustNotInclude?: string[];
  workaround?: string;
  /** Structured outcomes compatible with scoreScenario expectedOutcomes */
  expectedOutcomes?: string[];
};

export type EvalSetup = {
  /** Free-form mock world state for the case */
  account?: Record<string, unknown>;
  order?: string;
  port?: string;
  constraint?: string;
  /** Extra key/value mocks as needed */
  mocks?: Record<string, unknown>;
};

/**
 * Transcript-derived eval case:
 * transcript → NL steps → execute → compare to mocked baseline
 */
export type TranscriptEvalCase = {
  id: string;
  lane: ScenarioLane;
  source: {
    transcriptFile: string;
    /** Optional external id / ConvoIQ key */
    transcriptId?: string;
  };
  summary: string;
  /** All intents this case covers (multi-intent OK) */
  intents: IntentId[];
  setup: EvalSetup;
  steps: EvalStep[];
  baseline: IntentBaseline[];
  /** Top-level hard checks beyond per-intent baselines */
  passIf: string[];
  maxTurns?: number;
  maxTokens?: number;
  notes?: string;
};

const intentResolutionSchema = z.enum([
  "resolved_info",
  "resolved_action",
  "resolved_guidance",
  "denied_with_workaround",
  "escalated",
  "unresolved",
]);

export const evalStepSchema = z.object({
  action: z.string().min(1),
  expectIntent: z.string().optional(),
});

export const intentBaselineSchema = z.object({
  intent: z.string().min(1),
  resolution: intentResolutionSchema,
  mustInclude: z.array(z.string()).min(1),
  mustNotInclude: z.array(z.string()).optional(),
  workaround: z.string().optional(),
  expectedOutcomes: z.array(z.string()).optional(),
});

export const evalSetupSchema = z.object({
  account: z.record(z.unknown()).optional(),
  order: z.string().optional(),
  port: z.string().optional(),
  constraint: z.string().optional(),
  mocks: z.record(z.unknown()).optional(),
});

export const transcriptEvalCaseSchema = z.object({
  id: z.string().min(1),
  lane: z.enum(["regression", "progression"]),
  source: z.object({
    transcriptFile: z.string().min(1),
    transcriptId: z.string().optional(),
  }),
  summary: z.string().min(1),
  intents: z.array(z.string().min(1)).min(1),
  setup: evalSetupSchema.default({}),
  steps: z.array(evalStepSchema).min(1),
  baseline: z.array(intentBaselineSchema).min(1),
  passIf: z.array(z.string()).default([]),
  maxTurns: z.number().int().positive().optional(),
  maxTokens: z.number().int().positive().optional(),
  notes: z.string().optional(),
});

export function fixtureKind(raw: {
  steps?: unknown;
  baseline?: unknown;
  expectedIntent?: unknown;
}): "transcript" | "legacy" {
  if (
    Array.isArray(raw.steps) &&
    raw.steps.length > 0 &&
    Array.isArray(raw.baseline) &&
    raw.baseline.length > 0
  ) {
    return "transcript";
  }
  return "legacy";
}
