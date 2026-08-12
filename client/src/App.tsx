import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchEvalCase,
  fetchEvals,
  fetchIntents,
  loadGoldenArtifact,
  postGolden,
  streamSession,
  type EvalSummary,
  type GoldenAck,
  type IntentRecord,
  type PipelineArtifact,
} from "./api";
import {
  AppShell,
  Button,
  DetailList,
  ItemList,
  ListHeading,
  OpalBackground,
  Panel,
  Sidebar,
  SortBar,
  StackedHeading,
  Toolbar,
  type Detail,
  type ListItem,
} from "./ui";

type WorkspaceView = "intents" | "evals";
type PipelinePhase = "idle" | "processing" | "done" | "error";
type EvalLaneFilter = "all" | "regression" | "progression";

const sidebarOptions = [
  { id: "intents", label: "Intents" },
  { id: "evals", label: "Evals" },
] as const;

const pipelineSteps = [
  { id: 1, label: "Drop file", hint: "PDF transcript" },
  { id: 2, label: "Process", hint: "Agent builds files" },
  { id: 3, label: "View files", hint: "Inspect output" },
] as const;

const evalLaneOptions = [
  { id: "all", label: "All" },
  { id: "regression", label: "Reg" },
  { id: "progression", label: "Prog" },
] as const;

function AgentSessionLink({ agentId }: { agentId: string }) {
  if (!agentId.startsWith("bc-")) {
    return <span>Session {agentId}</span>;
  }
  return (
    <a
      className="cloud-agent-link"
      href={`https://cursor.com/agents/${agentId}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      Agent {agentId}
    </a>
  );
}

function focusedStep(phase: PipelinePhase): 1 | 2 | 3 {
  if (phase === "idle") return 1;
  if (phase === "processing" || phase === "error") return 2;
  return 3;
}

function stepState(
  step: 1 | 2 | 3,
  phase: PipelinePhase,
  hasFile: boolean,
): "pending" | "active" | "done" | "error" {
  const focus = focusedStep(phase);
  if (phase === "error") {
    if (step === 1 && hasFile) return "done";
    if (step === 2) return "error";
    return "pending";
  }
  if (step < focus) return "done";
  if (step === focus) return "active";
  return "pending";
}

function mergeArtifacts(
  current: PipelineArtifact[],
  incoming: PipelineArtifact[],
): PipelineArtifact[] {
  let next = current;
  for (const artifact of incoming) {
    const index = next.findIndex((item) => item.path === artifact.path);
    if (index === -1) {
      next = [...next, artifact];
      continue;
    }
    next = next.map((item, i) =>
      i === index ? { ...item, ...artifact } : item,
    );
  }
  return next;
}

function ArtifactCard({
  artifact,
  expanded,
  onToggle,
}: {
  artifact: PipelineArtifact;
  expanded: boolean;
  onToggle: () => void;
}) {
  const hasContent = Boolean(artifact.content);
  return (
    <div className={`artifact-card${expanded ? " artifact-card-open" : ""}`}>
      <button
        type="button"
        className="artifact-header"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <div className="artifact-header-text">
          <p className="artifact-label">{artifact.label}</p>
          <p className="artifact-path">{artifact.path}</p>
          {artifact.meta && <p className="artifact-meta">{artifact.meta}</p>}
        </div>
        <span className="artifact-kind" data-kind={artifact.kind}>
          {artifact.kind}
        </span>
      </button>
      {expanded && (
        <div className="artifact-body">
          {hasContent ? (
            <pre className="code-block artifact-content">{artifact.content}</pre>
          ) : artifact.kind === "pdf" ? (
            <p className="artifact-empty">
              Binary PDF seeded into the sandbox inbox. Open the path above in
              the workspace to inspect the file.
            </p>
          ) : (
            <p className="artifact-empty">Content not available yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

function UploadPane({ onClose }: { onClose?: () => void }) {
  const [phase, setPhase] = useState<PipelinePhase>("idle");
  const [dragOver, setDragOver] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [processingStatus, setProcessingStatus] = useState("Uploading PDF…");
  const [reasoningText, setReasoningText] = useState("");
  const [toolActivity, setToolActivity] = useState<string | null>(null);
  const [sdkAgentId, setSdkAgentId] = useState<string | null>(null);
  const [assistantText, setAssistantText] = useState("");
  const [ack, setAck] = useState<GoldenAck | null>(null);
  const [artifacts, setArtifacts] = useState<PipelineArtifact[]>([]);
  const [expandedPaths, setExpandedPaths] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reasoningRef = useRef<HTMLDivElement>(null);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setDragOver(false);
    setFileName(null);
    setProcessingStatus("Uploading PDF…");
    setReasoningText("");
    setToolActivity(null);
    setSdkAgentId(null);
    setAssistantText("");
    setAck(null);
    setArtifacts([]);
    setExpandedPaths([]);
    setError(null);
  }, []);

  const toggleArtifact = useCallback((path: string) => {
    setExpandedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  }, []);

  const processFile = useCallback(async (file: File) => {
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      setFileName(file.name);
      setError("Please drop a PDF file.");
      setPhase("error");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setPhase("processing");
    setFileName(file.name);
    setProcessingStatus("Uploading PDF…");
    setReasoningText("");
    setToolActivity(null);
    setSdkAgentId(null);
    setAssistantText("");
    setAck(null);
    setArtifacts([]);
    setExpandedPaths([]);
    setError(null);

    try {
      const goldenAck = await postGolden(file);
      setAck(goldenAck);
      setProcessingStatus("Building golden…");

      const seedArtifacts: PipelineArtifact[] = [];
      if (goldenAck.transcriptPath) {
        seedArtifacts.push({
          path: goldenAck.transcriptPath,
          kind: "pdf",
          label: "Inbox transcript",
          meta: [
            goldenAck.format ? `format ${goldenAck.format}` : null,
            typeof goldenAck.turnCount === "number"
              ? `${goldenAck.turnCount} turns`
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
        });
      }
      if (goldenAck.goldenPath) {
        seedArtifacts.push({
          path: goldenAck.goldenPath,
          kind: "golden",
          label: "Regression golden (pending)",
          meta: `case ${goldenAck.caseId}`,
        });
      }
      setArtifacts(seedArtifacts);

      let goldenContentRequested = false;
      const result = await streamSession(
        goldenAck.sessionId,
        (update) => {
          setProcessingStatus(update.status);
          setReasoningText(update.reasoningText);
          setToolActivity(update.toolActivity);
          if (update.sdkAgentId) {
            setSdkAgentId(update.sdkAgentId);
          }
          if (update.assistantText) {
            setAssistantText(update.assistantText);
          }
          if (update.artifacts.length) {
            setArtifacts((prev) => mergeArtifacts(prev, update.artifacts));
            const wroteGolden = update.artifacts.some(
              (artifact) => artifact.kind === "golden",
            );
            if (wroteGolden && !goldenContentRequested) {
              goldenContentRequested = true;
              void loadGoldenArtifact(
                goldenAck.caseId,
                goldenAck.goldenPath,
              ).then((golden) => {
                if (!golden || controller.signal.aborted) {
                  return;
                }
                setArtifacts((prev) => mergeArtifacts(prev, [golden]));
                setExpandedPaths((prev) =>
                  prev.includes(golden.path) ? prev : [...prev, golden.path],
                );
              });
            }
          }
        },
        controller.signal,
      );

      if (result.sdkAgentId) {
        setSdkAgentId(result.sdkAgentId);
      }
      if (result.artifacts.length) {
        setArtifacts((prev) => mergeArtifacts(prev, result.artifacts));
      }

      if (result.failed) {
        setError(result.errorMessage ?? "Agent turn failed.");
        setAssistantText(result.assistantText);
        setPhase("error");
        return;
      }

      setAssistantText(result.assistantText);

      const golden = await loadGoldenArtifact(
        goldenAck.caseId,
        goldenAck.goldenPath,
      );
      setArtifacts((prev) => {
        const merged = golden ? mergeArtifacts(prev, [golden]) : prev;
        setExpandedPaths(merged.map((item) => item.path));
        return merged;
      });

      setPhase("done");
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    if (phase !== "processing" || !reasoningRef.current) {
      return;
    }
    reasoningRef.current.scrollTop = reasoningRef.current.scrollHeight;
  }, [phase, reasoningText, toolActivity, assistantText]);

  const handleDropzoneClick = useCallback(() => {
    inputRef.current?.click();
  }, []);

  const handleDropzoneKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        inputRef.current?.click();
      }
    },
    [],
  );

  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      const file = event.dataTransfer.files[0];
      if (file) {
        void processFile(file);
      }
    },
    [processFile],
  );

  const handleFileChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (file) {
        void processFile(file);
      }
      event.target.value = "";
    },
    [processFile],
  );

  const focus = focusedStep(phase);
  const step1 = stepState(1, phase, Boolean(fileName));
  const step2 = stepState(2, phase, Boolean(fileName));
  const step3 = stepState(3, phase, Boolean(fileName));
  const stepStates = [step1, step2, step3] as const;

  return (
    <div className="upload-pane">
      {onClose && (
        <div className="upload-pane-toolbar">
          <Button variant="secondary" onClick={onClose}>
            Back to workspace
          </Button>
        </div>
      )}
      <ol className="pipeline-rail" aria-label="Golden pipeline">
        {pipelineSteps.map((step, index) => {
          const state = stepStates[index];
          return (
            <li key={step.id} className="pipeline-rail-item">
              {index > 0 && (
                <span
                  className={`pipeline-connector pipeline-connector-${
                    stepStates[index - 1] === "done" ? "done" : "pending"
                  }`}
                  aria-hidden="true"
                />
              )}
              <div className={`pipeline-rail-step pipeline-rail-${state}`}>
                <span className="pipeline-rail-index" aria-hidden="true">
                  {state === "done" ? "✓" : step.id}
                </span>
                <span className="pipeline-rail-copy">
                  <span className="pipeline-rail-label">{step.label}</span>
                  <span className="pipeline-rail-hint">{step.hint}</span>
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      {focus === 1 && (
        <section
          className="pipeline-stage"
          aria-labelledby="pipeline-step-1"
        >
          <header className="pipeline-stage-header">
            <p className="pipeline-stage-kicker">Step 1 of 3</p>
            <h2 id="pipeline-step-1">Drop a transcript PDF</h2>
            <p>
              Start here. The agent will process the file and write goldens you
              can open in step 3.
            </p>
          </header>

          <div
            className={`dropzone${dragOver ? " drag-over" : ""}`}
            role="button"
            tabIndex={0}
            onClick={handleDropzoneClick}
            onKeyDown={handleDropzoneKeyDown}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            <p className="dropzone-label">Drop PDF here</p>
            <p className="dropzone-hint">or click to browse · then processing starts</p>
          </div>
          <input
            ref={inputRef}
            className="hidden-input"
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleFileChange}
          />
        </section>
      )}

      {focus === 2 && (
        <section
          className="pipeline-stage"
          aria-labelledby="pipeline-step-2"
        >
          <header className="pipeline-stage-header">
            <p className="pipeline-stage-kicker">Step 2 of 3</p>
            <h2 id="pipeline-step-2">
              {phase === "error" ? "Processing failed" : "Processing & creating files"}
            </h2>
            <p>
              {phase === "error"
                ? "Fix the issue below, then run again."
                : "Watch the agent work. New files show up on the right as they are written."}
            </p>
          </header>

          {fileName && (
            <div className="ingest-file pipeline-source-file">
              <p className="ingest-file-name">{fileName}</p>
              {ack && (
                <p className="ingest-file-meta">
                  Case {ack.caseId}
                  {ack.format ? ` · ${ack.format}` : ""}
                  {typeof ack.turnCount === "number"
                    ? ` · ${ack.turnCount} turns`
                    : ""}
                </p>
              )}
            </div>
          )}

          {phase === "error" ? (
            <div className="build-summary">
              <p className="error-text">{error}</p>
              {sdkAgentId && (
                <p className="processing-status">
                  <AgentSessionLink agentId={sdkAgentId} />
                </p>
              )}
              {assistantText && (
                <div className="assistant-bubble">{assistantText}</div>
              )}
              {artifacts.length > 0 && (
                <div className="artifact-list">
                  <p className="live-feed-label">Files so far</p>
                  {artifacts.map((artifact) => (
                    <ArtifactCard
                      key={artifact.path}
                      artifact={artifact}
                      expanded={expandedPaths.includes(artifact.path)}
                      onToggle={() => toggleArtifact(artifact.path)}
                    />
                  ))}
                </div>
              )}
              <div className="actions">
                <Button variant="primary" onClick={reset}>
                  Try again
                </Button>
              </div>
            </div>
          ) : (
            <div className="pipeline-process-grid">
              <div className="processing">
                <div className="processing-header">
                  <div className="spinner" aria-hidden="true" />
                  <div>
                    <p className="processing-title">Working</p>
                    <p className="processing-status">{processingStatus}</p>
                    {sdkAgentId && (
                      <p className="processing-status">
                        <AgentSessionLink agentId={sdkAgentId} />
                      </p>
                    )}
                  </div>
                </div>

                <div className="live-feed">
                  <p className="live-feed-label">Agent thoughts</p>
                  <div ref={reasoningRef} className="reasoning-panel">
                    {reasoningText ? (
                      <p>{reasoningText}</p>
                    ) : (
                      <p className="reasoning-placeholder">
                        Waiting for local agent reasoning…
                      </p>
                    )}
                  </div>

                  {toolActivity && (
                    <p className="tool-activity">
                      <span className="tool-activity-label">Activity</span>
                      {toolActivity}
                    </p>
                  )}

                  {assistantText && (
                    <div>
                      <p className="live-feed-label">Draft response</p>
                      <p className="draft-response-text">{assistantText}</p>
                    </div>
                  )}
                </div>
              </div>

              <aside className="pipeline-files-pane" aria-label="Files being created">
                <div className="pipeline-files-pane-header">
                  <p className="live-feed-label">Creating files</p>
                  <span className="pipeline-file-count">
                    {artifacts.length}
                  </span>
                </div>
                {artifacts.length === 0 ? (
                  <p className="pipeline-placeholder">
                    Seeding inbox, then watching for writes…
                  </p>
                ) : (
                  <div className="artifact-list">
                    {artifacts.map((artifact) => (
                      <ArtifactCard
                        key={artifact.path}
                        artifact={artifact}
                        expanded={expandedPaths.includes(artifact.path)}
                        onToggle={() => toggleArtifact(artifact.path)}
                      />
                    ))}
                  </div>
                )}
              </aside>
            </div>
          )}
        </section>
      )}

      {focus === 3 && (
        <section
          className="pipeline-stage"
          aria-labelledby="pipeline-step-3"
        >
          <header className="pipeline-stage-header">
            <p className="pipeline-stage-kicker">Step 3 of 3</p>
            <h2 id="pipeline-step-3">View created files</h2>
            <p>
              Open any file below to inspect what the agent wrote from{" "}
              {fileName ?? "your PDF"}.
            </p>
          </header>

          {sdkAgentId && (
            <p className="processing-status pipeline-done-meta">
              Build finished · <AgentSessionLink agentId={sdkAgentId} />
            </p>
          )}

          {assistantText && (
            <div className="assistant-bubble">{assistantText}</div>
          )}

          {artifacts.length === 0 ? (
            <p className="pipeline-placeholder">No files recorded.</p>
          ) : (
            <div className="artifact-list">
              {artifacts.map((artifact) => (
                <ArtifactCard
                  key={artifact.path}
                  artifact={artifact}
                  expanded={expandedPaths.includes(artifact.path)}
                  onToggle={() => toggleArtifact(artifact.path)}
                />
              ))}
            </div>
          )}

          <div className="actions">
            <Button variant="secondary" onClick={reset}>
              Run another
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function IntentsPane() {
  const [intents, setIntents] = useState<IntentRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchIntents()
      .then((data) => {
        if (cancelled) return;
        setIntents(data.intents);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load intents.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = intents.find((intent) => intent.id === selectedId) ?? null;

  const items: ListItem[] = useMemo(
    () =>
      intents.map((intent) => ({
        id: intent.id,
        title: intent.label,
        detail: intent.id,
        status: intent.category,
      })),
    [intents],
  );

  if (loading) {
    return <p className="loading-state">Loading intents…</p>;
  }

  if (error) {
    return <p className="empty-state">{error}</p>;
  }

  if (selected) {
    const details: Detail[] = [
      { label: "Id", value: selected.id },
      { label: "Category", value: selected.category },
      {
        label: "Resolutions",
        value: selected.defaultResolutions?.join(", ") || "—",
      },
    ];

    return (
      <div className="profile-content">
        <StackedHeading
          title={selected.label}
          description={selected.description}
        />
        <DetailList details={details} />
        {selected.examples && selected.examples.length > 0 && (
          <div className="detail-section">
            <h3>Examples</h3>
            <div className="chip-row">
              {selected.examples.map((example) => (
                <span key={example} className="chip">
                  {example}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="profile-actions">
          <Button variant="secondary" onClick={() => setSelectedId(null)}>
            Back to intents
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <ListHeading title="Catalog" meta={`${intents.length} intents`} />
      {intents.length === 0 ? (
        <p className="empty-state">No intents in catalog.json yet.</p>
      ) : (
        <ItemList
          items={items}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      )}
    </>
  );
}

function EvalsPane() {
  const [lane, setLane] = useState<EvalLaneFilter>("all");
  const [evals, setEvals] = useState<EvalSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    lane: string;
    path: string;
    kind: string;
    case: Record<string, unknown>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchEvals(lane)
      .then((data) => {
        if (cancelled) return;
        setEvals(data.evals);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load evals.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lane]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }

    let cancelled = false;
    setDetailLoading(true);
    void fetchEvalCase(selectedId)
      .then((data) => {
        if (cancelled || !data.case || !data.lane || !data.path || !data.kind) {
          return;
        }
        setDetail({
          lane: data.lane,
          path: data.path,
          kind: data.kind,
          case: data.case,
        });
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load eval.");
        setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const items: ListItem[] = useMemo(
    () =>
      evals.map((item) => ({
        id: item.id,
        title: item.id,
        detail: item.kind,
        status: item.stub ? "stub" : item.lane,
      })),
    [evals],
  );

  if (selectedId) {
    if (detailLoading || !detail) {
      return (
        <div className="profile-content">
          <p className="loading-state">
            {error ?? "Loading eval case…"}
          </p>
          <div className="profile-actions">
            <Button variant="secondary" onClick={() => setSelectedId(null)}>
              Back to evals
            </Button>
          </div>
        </div>
      );
    }

    const raw = detail.case;
    const summary =
      typeof raw.summary === "string"
        ? raw.summary
        : typeof raw.reply === "string"
          ? raw.reply
          : "No summary on this fixture.";
    const intents = Array.isArray(raw.intents)
      ? (raw.intents as string[])
      : typeof raw.expectedIntent === "string"
        ? [raw.expectedIntent]
        : [];
    const details: Detail[] = [
      { label: "Lane", value: detail.lane },
      { label: "Kind", value: detail.kind },
      { label: "Path", value: detail.path },
      {
        label: "Max turns",
        value:
          typeof raw.maxTurns === "number" ? String(raw.maxTurns) : "—",
      },
      {
        label: "Max tokens",
        value:
          typeof raw.maxTokens === "number" ? String(raw.maxTokens) : "—",
      },
    ];

    return (
      <div className="profile-content profile-content-wide">
        <StackedHeading title={selectedId} description={summary} />
        <DetailList details={details} />
        {intents.length > 0 && (
          <div className="detail-section">
            <h3>Intents</h3>
            <div className="chip-row">
              {intents.map((intent) => (
                <span key={intent} className="chip">
                  {intent}
                </span>
              ))}
            </div>
          </div>
        )}
        <div className="detail-section">
          <h3>Fixture JSON</h3>
          <pre className="code-block fixture-json-block">
            {JSON.stringify(raw, null, 2)}
          </pre>
        </div>
        <div className="profile-actions">
          <Button variant="secondary" onClick={() => setSelectedId(null)}>
            Back to evals
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <SortBar
        label="Lane"
        options={evalLaneOptions}
        activeSort={lane}
        onSortChange={(id) => setLane(id as EvalLaneFilter)}
      />
      <ListHeading title="Goldens" meta={`${evals.length} cases`} />
      {loading ? (
        <p className="loading-state">Loading evals…</p>
      ) : error ? (
        <p className="empty-state">{error}</p>
      ) : evals.length === 0 ? (
        <p className="empty-state">No eval goldens found for this lane.</p>
      ) : (
        <ItemList items={items} onSelect={setSelectedId} />
      )}
    </>
  );
}

export function App() {
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("intents");
  const [pipelineOpen, setPipelineOpen] = useState(false);

  return (
    <>
      <OpalBackground />
      <AppShell>
        <Panel labelledBy="testtool-title">
          <Toolbar title="Cortex QA Bot (SDK)" titleId="testtool-title">
            {pipelineOpen ? (
              <Button variant="secondary" onClick={() => setPipelineOpen(false)}>
                Cancel
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setPipelineOpen(true)}>
                Create new test
              </Button>
            )}
          </Toolbar>
          <div
            className={`workspace-layout${pipelineOpen ? " workspace-layout-pipeline" : ""}`}
          >
            {!pipelineOpen && (
              <Sidebar
                options={sidebarOptions}
                activeId={workspaceView}
                onSelect={(id) => setWorkspaceView(id as WorkspaceView)}
              />
            )}
            <div className="workspace-main">
              {pipelineOpen ? (
                <UploadPane onClose={() => setPipelineOpen(false)} />
              ) : workspaceView === "intents" ? (
                <IntentsPane />
              ) : (
                <EvalsPane />
              )}
            </div>
          </div>
        </Panel>
      </AppShell>
    </>
  );
}
