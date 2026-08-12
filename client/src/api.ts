export type GoldenAck = {
  ok?: boolean;
  sessionId: string;
  caseId: string;
  transcriptPath?: string;
  goldenPath?: string;
  format?: string;
  turnCount?: number;
  branchName?: string;
  repoUrl?: string;
  error?: string;
  message?: string;
};

export type PipelineArtifact = {
  path: string;
  kind: "pdf" | "golden" | "other";
  label: string;
  content?: string;
  meta?: string;
};

export type StreamUpdate = {
  status: string;
  assistantText: string;
  reasoningText: string;
  toolActivity: string | null;
  sdkAgentId: string | null;
  artifacts: PipelineArtifact[];
};

export type StreamResult = {
  assistantText: string;
  failed?: boolean;
  errorMessage?: string;
  sdkAgentId?: string | null;
  artifacts: PipelineArtifact[];
};

export type IntentRecord = {
  id: string;
  label: string;
  category: string;
  description: string;
  examples?: string[];
  defaultResolutions?: string[];
};

export type IntentCatalogResponse = {
  ok: boolean;
  version?: string;
  intentCount?: number;
  intents: IntentRecord[];
  error?: string;
};

export type EvalSummary = {
  id: string;
  lane: "regression" | "progression";
  path: string;
  kind: "transcript" | "legacy";
  summary?: string;
  intents?: string[];
  expectedIntent?: string;
  stub?: boolean;
  maxTurns?: number;
  maxTokens?: number;
};

export type EvalListResponse = {
  ok: boolean;
  count: number;
  evals: EvalSummary[];
  error?: string;
};

export type EvalCaseResponse = {
  ok: boolean;
  lane?: "regression" | "progression";
  path?: string;
  kind?: "transcript" | "legacy";
  case?: Record<string, unknown>;
  error?: string;
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Failed to read file."));
        return;
      }
      const base64 = result.includes(",")
        ? (result.split(",").pop() ?? result)
        : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

async function readJson<T>(resp: Response): Promise<T> {
  return (await resp.json()) as T;
}

export async function fetchIntents(): Promise<IntentCatalogResponse> {
  const resp = await fetch("/v1/channels/transcripts/intents");
  const data = await readJson<IntentCatalogResponse>(resp);
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error ?? `Failed to load intents (${resp.status}).`);
  }
  return data;
}

export async function fetchEvals(
  lane: "all" | "regression" | "progression" = "all",
): Promise<EvalListResponse> {
  const params = new URLSearchParams({ lane });
  const resp = await fetch(`/v1/channels/transcripts/evals?${params}`);
  const data = await readJson<EvalListResponse>(resp);
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error ?? `Failed to load evals (${resp.status}).`);
  }
  return data;
}

export async function fetchEvalCase(id: string): Promise<EvalCaseResponse> {
  const params = new URLSearchParams({ id });
  const resp = await fetch(`/v1/channels/transcripts/evals/case?${params}`);
  const data = await readJson<EvalCaseResponse>(resp);
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error ?? `Failed to load eval (${resp.status}).`);
  }
  return data;
}

export async function postGolden(file: File): Promise<GoldenAck> {
  const pdfBase64 = await readFileAsBase64(file);
  const resp = await fetch("/v1/channels/transcripts/goldens", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pdfBase64,
      filename: file.name,
    }),
  });

  const data = await readJson<GoldenAck & { message?: string }>(resp);
  if (!resp.ok || data.ok === false) {
    throw new Error(
      data.message ?? data.error ?? `Request failed (${resp.status}).`,
    );
  }
  if (!data.sessionId) {
    throw new Error("No sessionId returned from server.");
  }
  return data;
}

type SessionEvent = {
  type: string;
  index?: number;
  data?: {
    delta?: string;
    text?: string;
    finishReason?: string;
    parentCallId?: string;
    result?: string;
    message?: string;
    sdkAgentId?: string;
    toolName?: string;
    calls?: Array<{ toolName?: string }>;
  };
};

function artifactFromToolResult(
  toolName: string | undefined,
  resultText: string | undefined,
): PipelineArtifact | null {
  if (!resultText) {
    return null;
  }

  try {
    const parsed = JSON.parse(resultText) as {
      ok?: boolean;
      path?: string;
      id?: string;
      intents?: string[];
      stepCount?: number;
      baselineCount?: number;
    };
    if (!parsed.path || parsed.ok === false) {
      return null;
    }

    const isGolden =
      toolName === "write_transcript_eval" ||
      parsed.path.includes("scenarios/");
    const bits = [
      parsed.id ? `id ${parsed.id}` : null,
      parsed.intents?.length ? `${parsed.intents.length} intents` : null,
      typeof parsed.stepCount === "number" ? `${parsed.stepCount} steps` : null,
      typeof parsed.baselineCount === "number"
        ? `${parsed.baselineCount} baseline`
        : null,
    ].filter(Boolean);

    return {
      path: parsed.path,
      kind: isGolden ? "golden" : "other",
      label: isGolden ? "Regression golden" : "Workspace file",
      meta: bits.length ? bits.join(" · ") : undefined,
    };
  } catch {
    return null;
  }
}

function upsertArtifact(
  artifacts: PipelineArtifact[],
  next: PipelineArtifact,
): PipelineArtifact[] {
  const index = artifacts.findIndex((item) => item.path === next.path);
  if (index === -1) {
    return [...artifacts, next];
  }
  const merged = { ...artifacts[index], ...next };
  return artifacts.map((item, i) => (i === index ? merged : item));
}

export async function streamSession(
  sessionId: string,
  onUpdate: (update: StreamUpdate) => void,
  signal?: AbortSignal,
): Promise<StreamResult> {
  const resp = await fetch(
    `/v1/session/${encodeURIComponent(sessionId)}/stream?startIndex=0`,
    { signal },
  );

  if (!resp.ok || !resp.body) {
    throw new Error(`Stream failed (${resp.status}).`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let assistantText = "";
  let reasoningText = "";
  let toolActivity: string | null = null;
  let sdkAgentId: string | null = null;
  let status = "Starting local agent…";
  let artifacts: PipelineArtifact[] = [];

  const emit = () => {
    onUpdate({
      status,
      assistantText,
      reasoningText,
      toolActivity,
      sdkAgentId,
      artifacts,
    });
  };

  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }

    buffer += decoder.decode(chunk.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (line.trim() === "") {
        continue;
      }

      let event: SessionEvent;
      try {
        event = JSON.parse(line) as SessionEvent;
      } catch {
        continue;
      }

      switch (event.type) {
        case "agent.bound":
          status = "Local agent connected…";
          if (event.data?.sdkAgentId) {
            sdkAgentId = event.data.sdkAgentId;
          }
          break;
        case "turn.started":
          status = "Building golden…";
          break;
        case "reasoning.appended":
          if (event.data?.parentCallId === undefined && event.data?.text) {
            reasoningText = event.data.text;
            status = "Thinking…";
          }
          break;
        case "reasoning.completed":
          if (event.data?.parentCallId === undefined && reasoningText) {
            status = "Finished thinking…";
          }
          break;
        case "message.appended":
          if (event.data?.parentCallId === undefined && event.data?.text) {
            assistantText = event.data.text;
            status = "Writing response…";
          }
          break;
        case "message.completed":
          if (
            event.data?.parentCallId === undefined &&
            event.data?.finishReason === "stop" &&
            event.data.text
          ) {
            assistantText = event.data.text;
          }
          break;
        case "actions.requested": {
          const tools = event.data?.calls
            ?.map((call) => call.toolName)
            .filter(Boolean);
          if (tools?.length) {
            toolActivity = tools.join(", ");
            status = "Running tools…";
          }
          break;
        }
        case "action.result": {
          if (event.data?.toolName) {
            toolActivity = event.data.toolName;
          }
          const written = artifactFromToolResult(
            event.data?.toolName,
            event.data?.result,
          );
          if (written) {
            artifacts = upsertArtifact(artifacts, written);
            status = `Wrote ${written.path}`;
          }
          break;
        }
        case "turn.completed":
          emit();
          return {
            assistantText:
              assistantText || event.data?.result?.trim() || "Turn completed.",
            sdkAgentId,
            artifacts,
          };
        case "session.completed":
          emit();
          return {
            assistantText: assistantText || "Session completed.",
            sdkAgentId,
            artifacts,
          };
        case "turn.failed":
        case "session.failed":
          return {
            assistantText,
            failed: true,
            errorMessage: event.data?.message ?? "Agent turn failed.",
            sdkAgentId,
            artifacts,
          };
      }

      emit();
    }
  }

  return {
    assistantText: assistantText || "Stream ended without a final message.",
    sdkAgentId,
    artifacts,
  };
}

export async function loadGoldenArtifact(
  caseId: string,
  goldenPath?: string,
): Promise<PipelineArtifact | null> {
  try {
    const data = await fetchEvalCase(caseId);
    if (!data.ok || !data.case) {
      return null;
    }
    const path = data.path ?? goldenPath ?? `scenarios/regression/${caseId}.json`;
    const intents = Array.isArray(data.case.intents)
      ? (data.case.intents as string[])
      : [];
    return {
      path,
      kind: "golden",
      label: "Regression golden",
      content: JSON.stringify(data.case, null, 2),
      meta: [
        data.lane,
        data.kind,
        intents.length ? `${intents.length} intents` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  } catch {
    return null;
  }
}
