import type { SDKMessage } from "@cursor/sdk";
import { normalizeToolName } from "./custom-tools.js";
import {
  finishSession,
  pushEvent,
  type SessionRecord,
} from "../sessions.js";

function extractAssistantText(message: SDKMessage): string {
  if (message.type !== "assistant") {
    return "";
  }
  return message.message.content
    .filter((block): block is { type: "text"; text: string } => block.type === "text")
    .map((block) => block.text)
    .join("");
}

function extractPendingToolNames(message: SDKMessage): string[] {
  if (message.type !== "assistant") {
    return [];
  }
  return message.message.content
    .filter(
      (block): block is { type: "tool_use"; id: string; name: string; input: unknown } =>
        block.type === "tool_use",
    )
    .map((block) => normalizeToolName(block.name));
}

export function bindSession(session: SessionRecord) {
  pushEvent(session, "agent.bound", {
    sdkAgentId: session.sdkAgentId,
  });
}

export function startTurn(session: SessionRecord) {
  pushEvent(session, "turn.started");
}

export function mapSdkMessage(session: SessionRecord, message: SDKMessage) {
  switch (message.type) {
    case "thinking":
      pushEvent(session, "reasoning.appended", { text: message.text });
      break;
    case "assistant": {
      const text = extractAssistantText(message);
      if (text) {
        pushEvent(session, "message.appended", { text });
      }
      const tools = extractPendingToolNames(message);
      if (tools.length) {
        pushEvent(session, "actions.requested", {
          calls: tools.map((toolName) => ({ toolName })),
        });
      }
      break;
    }
    case "tool_call": {
      const toolName = normalizeToolName(message.name);
      if (message.status === "running") {
        pushEvent(session, "actions.requested", {
          calls: [{ toolName }],
        });
      } else if (message.status === "completed" || message.status === "error") {
        const result =
          message.result === undefined
            ? undefined
            : typeof message.result === "string"
              ? message.result
              : JSON.stringify(message.result);
        pushEvent(session, "action.result", {
          toolName,
          result,
          message:
            message.status === "error" ? "Tool call failed." : undefined,
        });
      }
      break;
    }
    default:
      break;
  }
}

export function completeTurn(session: SessionRecord, assistantText: string) {
  if (session.failed) {
    return;
  }
  pushEvent(session, "turn.completed", { result: assistantText });
  finishSession(session);
}

export function failTurn(session: SessionRecord, message: string) {
  session.failed = true;
  pushEvent(session, "turn.failed", { message });
  finishSession(session, true, message);
}

function isTerminalEvent(type: string): boolean {
  return (
    type === "turn.completed" ||
    type === "session.completed" ||
    type === "turn.failed" ||
    type === "session.failed"
  );
}

export async function streamSessionEvents(
  session: SessionRecord,
  startIndex: number,
  writeLine: (line: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  let index = startIndex;

  while (!signal?.aborted) {
    while (index < session.events.length) {
      const event = session.events[index];
      writeLine(JSON.stringify(event));
      index += 1;
      if (isTerminalEvent(event.type)) {
        return;
      }
    }

    if (session.done) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        session.waiters = session.waiters.filter((waiter) => waiter !== notify);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const notify = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      session.waiters.push(() => {
        notify();
        return null;
      });
    }).catch((error) => {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
    });
  }
}
