import { randomUUID } from "node:crypto";

export type StreamEvent = {
  type: string;
  index: number;
  data?: Record<string, unknown>;
};

export type SessionRecord = {
  id: string;
  agentId: string;
  sdkAgentId: string;
  events: StreamEvent[];
  done: boolean;
  failed: boolean;
  errorMessage?: string;
  waiters: Array<(event: StreamEvent | null) => void>;
};

const sessions = new Map<string, SessionRecord>();

export function createSession(agentId: string, sdkAgentId: string): SessionRecord {
  const session: SessionRecord = {
    id: randomUUID(),
    agentId,
    sdkAgentId,
    events: [],
    done: false,
    failed: false,
    waiters: [],
  };
  sessions.set(session.id, session);
  return session;
}

export function getSession(sessionId: string): SessionRecord | undefined {
  return sessions.get(sessionId);
}

function notifyWaiters(session: SessionRecord) {
  while (session.waiters.length > 0) {
    const next = session.events[session.events.length - 1] ?? null;
    const waiter = session.waiters.shift();
    waiter?.(next);
  }
  if (session.done) {
    while (session.waiters.length > 0) {
      session.waiters.shift()?.(null);
    }
  }
}

export function pushEvent(
  session: SessionRecord,
  type: string,
  data?: Record<string, unknown>,
): StreamEvent {
  const event: StreamEvent = {
    type,
    index: session.events.length,
    data,
  };
  session.events.push(event);
  notifyWaiters(session);
  return event;
}

export function finishSession(
  session: SessionRecord,
  failed = false,
  errorMessage?: string,
) {
  session.done = true;
  session.failed = failed;
  session.errorMessage = errorMessage;
  notifyWaiters(session);
}

export async function waitForEvent(
  session: SessionRecord,
  afterIndex: number,
): Promise<StreamEvent | null> {
  const existing = session.events[afterIndex];
  if (existing) {
    return existing;
  }
  if (session.done) {
    return null;
  }
  return new Promise((resolve) => {
    session.waiters.push((event) => {
      if (event && event.index <= afterIndex) {
        session.waiters.unshift(resolve as (event: StreamEvent | null) => void);
        return;
      }
      resolve(event);
    });
  });
}
