import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import pdfParse from "pdf-parse";
import { Agent } from "@cursor/sdk";
import {
  parseTranscriptTurns,
  summarizeTranscriptTurns,
} from "../lib/transcript-parse.js";
import {
  CURSOR_API_KEY,
  DEFAULT_MODEL,
  SANDBOX_ROOT,
} from "../config.js";
import { createSession, type SessionRecord } from "../sessions.js";
import { createGoldenBuilderTools } from "./custom-tools.js";
import {
  bindSession,
  completeTurn,
  failTurn,
  mapSdkMessage,
  startTurn,
} from "./stream-bridge.js";

const WORKSPACE_PATHS = {
  catalog: "intents/catalog.json",
  regressionDir: "scenarios/regression",
  inboxDir: "transcripts/inbox",
} as const;

function sanitizeCaseId(value: string): string {
  const id = value
    .trim()
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return id || "transcript";
}

function deriveCaseId(body: {
  caseId?: string;
  transcriptId?: string;
  filename?: string;
}): string {
  if (body.caseId) return sanitizeCaseId(body.caseId);
  if (body.transcriptId) return sanitizeCaseId(body.transcriptId);
  if (body.filename) return sanitizeCaseId(path.basename(body.filename));
  return `transcript_${Date.now()}`;
}

function decodePdfBase64(raw: string): Buffer {
  const payload = raw.includes(",") ? (raw.split(",").pop() ?? raw) : raw;
  return Buffer.from(payload, "base64");
}

function buildGoldenMessage(input: {
  caseId: string;
  pdfName: string;
  transcriptId?: string;
  pageCount: number;
  format: string;
  turnCount: number;
  summary: ReturnType<typeof summarizeTranscriptTurns> | undefined;
  turns: ReturnType<typeof parseTranscriptTurns>["turns"];
  text: string;
  goldenRel: string;
  inboxRel: string;
}): string {
  return [
    "Transcript golden builder — author a signed-off regression intent-eval case from a redacted care transcript.",
    "",
    `caseId=${input.caseId}`,
    `transcriptFile=${input.pdfName}`,
    input.transcriptId ? `transcriptId=${input.transcriptId}` : null,
    `pageCount=${input.pageCount}`,
    `format=${input.format}`,
    `turnCount=${input.turnCount}`,
    "",
    "You are on a local agent session. Harness cwd is the sandbox workspace.",
    "The host already wrote the PDF into the inbox — do not re-decode base64.",
    "",
    "Workspace paths (from harness cwd):",
    `- Intent catalog: ${WORKSPACE_PATHS.catalog}`,
    `- Existing goldens: ${WORKSPACE_PATHS.regressionDir}/`,
    `- Write golden to: ${input.goldenRel}`,
    `- PDF already at: ${input.inboxRel}`,
    "",
    "Steps:",
    `1. Read ${WORKSPACE_PATHS.catalog} (load_intent_catalog) and any example under ${WORKSPACE_PATHS.regressionDir}/.`,
    "2. Map the conversation to a TranscriptEvalCase (camelCase JSON):",
    "   - id = caseId, lane=regression",
    "   - source.transcriptFile = PDF filename; source.transcriptId when provided",
    "   - summary from the call",
    "   - intents[] — reuse catalog ids when they fit; multi-intent OK",
    "   - setup mocks (order/port/constraint/account) from transcript context",
    "   - steps[] as natural-language care-rep actions in Cortex (NOT raw customer utterances)",
    "   - baseline[] per intent: resolution, mustInclude facts from agent turns, mustNotInclude, workaround",
    "   - passIf[] top-level checks",
    "   - maxTurns and maxTokens as numeric baseline budgets",
    "3. For any new or enriched intents, call upsert_intent_catalog with id/label/category/description",
    "   (and examples / defaultResolutions when clear from the transcript).",
    "4. Persist with write_transcript_eval (preferred) or write pretty-printed JSON to the golden path.",
    "   write_transcript_eval also stubs any missing intent ids into the catalog automatically.",
    "5. Reply with case id, intents[], catalog adds/updates, baseline metrics, and golden path.",
    "",
    "When format=structured: Speaker C = customer need; Speaker A = agent facts/resolutions to ground baseline.",
    "Example intent mapping for device/order/port calls:",
    "  check_order_status, request_store_pickup, port_in_number",
    "",
    "Prefer catalog ids; when the transcript needs a new stable snake_case intent, add it via upsert_intent_catalog (and note inventiveness in notes if uncertain).",
    "Do not run live Cortex, score_scenario, run_eval_case, run_regression_suite, ensure_test_runtime, or run_smoke — this flow only authors goldens on the local harness.",
    "Do not open a PR, push to remote, or provision a Cursor cloud agent (bc- id).",
    "",
    "--- transcript summary (host-extracted) ---",
    input.summary
      ? JSON.stringify(input.summary, null, 2)
      : "(unstructured — use full text below)",
    "",
    "--- transcript turns (host-extracted) ---",
    input.format === "structured"
      ? JSON.stringify(input.turns, null, 2)
      : "(none — unstructured PDF)",
    "",
    "--- transcript text (host-extracted) ---",
    input.text,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

async function runGoldenAgent(session: SessionRecord, message: string) {
  if (!CURSOR_API_KEY) {
    failTurn(
      session,
      "CURSOR_API_KEY is not set. Add it to .env or export it before starting the SDK server.",
    );
    return;
  }

  try {
    await using agent = await Agent.create({
      apiKey: CURSOR_API_KEY,
      model: DEFAULT_MODEL,
      local: {
        cwd: SANDBOX_ROOT,
        customTools: createGoldenBuilderTools(SANDBOX_ROOT),
      },
    });

    session.agentId = agent.agentId;
    session.sdkAgentId = agent.agentId;

    if (agent.agentId.startsWith("bc-")) {
      failTurn(
        session,
        "Golden builder unexpectedly bound a cloud agent (bc-). Use local runtime only.",
      );
      return;
    }

    bindSession(session);
    startTurn(session);

    const run = await agent.send(message);
    let assistantText = "";

    for await (const event of run.stream()) {
      mapSdkMessage(session, event);
      if (event.type === "assistant") {
        assistantText = event.message.content
          .filter(
            (block): block is { type: "text"; text: string } =>
              block.type === "text",
          )
          .map((block) => block.text)
          .join("");
      }
    }

    const result = await run.wait();
    if (result.status === "error") {
      failTurn(session, result.error?.message ?? "Agent turn failed.");
      return;
    }
    if (result.status === "cancelled") {
      failTurn(session, "Agent turn was cancelled.");
      return;
    }

    completeTurn(
      session,
      result.result?.trim() || assistantText || "Turn completed.",
    );
  } catch (error) {
    failTurn(
      session,
      error instanceof Error ? error.message : "Agent turn failed.",
    );
  }
}

export async function startGoldenBuild(body: {
  pdfBase64: string;
  filename?: string;
  transcriptId?: string;
  caseId?: string;
}): Promise<Response> {
  if (!CURSOR_API_KEY) {
    return Response.json(
      {
        ok: false,
        message:
          "CURSOR_API_KEY is not set. Add it to .env or export it before starting the SDK server.",
      },
      { status: 503 },
    );
  }

  const caseId = deriveCaseId(body);
  const pdfName = body.filename?.trim() || `${caseId}.pdf`;
  const inboxRel = path.join(WORKSPACE_PATHS.inboxDir, pdfName);
  const inboxAbs = path.join(SANDBOX_ROOT, inboxRel);
  const pdfBuffer = decodePdfBase64(body.pdfBase64);

  await mkdir(path.dirname(inboxAbs), { recursive: true });
  await writeFile(inboxAbs, pdfBuffer);

  let parsed: Awaited<ReturnType<typeof pdfParse>>;
  try {
    parsed = await pdfParse(pdfBuffer);
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? `Failed to parse PDF: ${error.message}`
            : "Failed to parse PDF.",
        caseId,
        transcriptPath: inboxRel,
      },
      { status: 400 },
    );
  }

  const text = parsed.text.trim();
  if (!text) {
    return Response.json(
      {
        ok: false,
        error:
          "No extractable text in PDF (image-only scans are out of scope).",
        caseId,
        transcriptPath: inboxRel,
        pageCount: parsed.numpages,
      },
      { status: 400 },
    );
  }

  const { turns, format } = parseTranscriptTurns(text);
  const summary =
    format === "structured" ? summarizeTranscriptTurns(turns) : undefined;
  const goldenRel = `${WORKSPACE_PATHS.regressionDir}/${caseId}.json`;

  const message = buildGoldenMessage({
    caseId,
    pdfName,
    transcriptId: body.transcriptId,
    pageCount: parsed.numpages,
    format,
    turnCount: turns.length,
    summary,
    turns,
    text,
    goldenRel,
    inboxRel,
  });

  const session = createSession("pending", "pending");
  void runGoldenAgent(session, message);

  return Response.json({
    ok: true,
    sessionId: session.id,
    caseId,
    transcriptPath: inboxRel,
    goldenPath: goldenRel,
    format,
    turnCount: turns.length,
    mode: "local-agent-sdk",
    sdkAgentId: session.sdkAgentId === "pending" ? null : session.sdkAgentId,
  });
}
