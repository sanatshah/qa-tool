export type TranscriptTurn = {
  time: string;
  speaker: "A" | "C";
  text: string;
  queryAction?: string;
};

const PAGE_MARKER = /^--\s*\d+\s+of\s+\d+\s*--$/;
const HEADER_PATTERN = /^time\s+speaker\s+transcript/i;
const TIME_SPEAKER = /^(\d+:\d+:\d+)\s+([AC])\s+(.+)$/i;

function parseQueryAction(tail: string): { text: string; queryAction?: string } {
  const match = tail.match(
    /^(.+?)\s+(Agent Action|Customer Query)\s*-\s*(.+)$/i,
  );
  if (match) {
    return { text: match[1].trim(), queryAction: `${match[2]} - ${match[3].trim()}` };
  }
  return { text: tail.trim() };
}

function parseTabRow(line: string): TranscriptTurn | null {
  const parts = line.split("\t").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  const head = parts[0].match(TIME_SPEAKER);
  if (!head) return null;

  if (parts.length >= 3) {
    const queryAction = parts[parts.length - 1];
    const text = parts.slice(1, -1).join(" ").trim();
    return {
      time: head[1],
      speaker: head[2].toUpperCase() as "A" | "C",
      text: text || head[3],
      queryAction,
    };
  }

  const parsed = parseQueryAction(head[3]);
  return {
    time: head[1],
    speaker: head[2].toUpperCase() as "A" | "C",
    text: parsed.text,
    queryAction: parsed.queryAction,
  };
}

function parseSpaceRow(line: string): TranscriptTurn | null {
  const head = line.match(TIME_SPEAKER);
  if (!head) return null;
  const parsed = parseQueryAction(head[3]);
  return {
    time: head[1],
    speaker: head[2].toUpperCase() as "A" | "C",
    text: parsed.text,
    queryAction: parsed.queryAction,
  };
}

/**
 * Parse care-transcript PDF text with Time / Speaker / Transcript / Query-Action columns.
 * Falls back to an empty turn list when the layout is unrecognized.
 */
export function parseTranscriptTurns(text: string): {
  turns: TranscriptTurn[];
  format: "structured" | "raw";
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const turns: TranscriptTurn[] = [];

  for (const line of lines) {
    if (PAGE_MARKER.test(line) || HEADER_PATTERN.test(line)) continue;

    const row = parseTabRow(line) ?? parseSpaceRow(line);
    if (row) {
      turns.push(row);
      continue;
    }

    if (turns.length > 0 && !TIME_SPEAKER.test(line)) {
      turns[turns.length - 1].text = `${turns[turns.length - 1].text} ${line}`.trim();
    }
  }

  if (turns.length === 0) {
    return { turns: [], format: "raw" };
  }

  return { turns, format: "structured" };
}

/** Summarize customer needs and agent facts for golden builder prompts. */
export function summarizeTranscriptTurns(turns: TranscriptTurn[]): {
  customerNeeds: string[];
  agentFacts: string[];
  turnCount: number;
} {
  const customerNeeds: string[] = [];
  const agentFacts: string[] = [];

  for (const turn of turns) {
    const snippet = turn.text.slice(0, 240);
    if (turn.speaker === "C") {
      customerNeeds.push(snippet);
    } else {
      agentFacts.push(snippet);
    }
  }

  return { customerNeeds, agentFacts, turnCount: turns.length };
}
