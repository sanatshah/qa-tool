import http from "node:http";
import { URL } from "node:url";
import { SERVER_PORT } from "./config.js";
import {
  readEvalCaseResponse,
  readEvalListResponse,
  readIntentCatalogResponse,
} from "./lib/workspace-data.js";
import { startGoldenBuild } from "./sdk/golden-runner.js";
import { getSession } from "./sessions.js";
import { streamSessionEvents } from "./sdk/stream-bridge.js";

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

function writeJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
) {
  const host = req.headers.host ?? "127.0.0.1";
  const url = new URL(req.url ?? "/", `http://${host}`);
  const pathname = url.pathname;

  try {
    if (req.method === "GET" && pathname === "/v1/channels/transcripts/intents") {
      const response = await readIntentCatalogResponse();
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    if (req.method === "GET" && pathname === "/v1/channels/transcripts/evals") {
      const lane = (url.searchParams.get("lane") ?? "all") as
        | "regression"
        | "progression"
        | "all";
      const response = await readEvalListResponse(lane);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    if (
      req.method === "GET" &&
      pathname === "/v1/channels/transcripts/evals/case"
    ) {
      const id = url.searchParams.get("id");
      if (!id) {
        writeJson(res, 400, { ok: false, error: "Missing id query parameter." });
        return;
      }
      const response = await readEvalCaseResponse(id);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    if (req.method === "POST" && pathname === "/v1/channels/transcripts/goldens") {
      const body = await readJsonBody<{
        pdfBase64: string;
        filename?: string;
        transcriptId?: string;
        caseId?: string;
      }>(req);
      const response = await startGoldenBuild(body);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    const streamMatch = pathname.match(/^\/v1\/session\/([^/]+)\/stream$/);
    if (req.method === "GET" && streamMatch) {
      const sessionId = decodeURIComponent(streamMatch[1]);
      const session = getSession(sessionId);
      if (!session) {
        writeJson(res, 404, { ok: false, error: "Session not found." });
        return;
      }

      const startIndex = Number(url.searchParams.get("startIndex") ?? "0");
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      const controller = new AbortController();
      req.on("close", () => controller.abort());

      try {
        await streamSessionEvents(
          session,
          Number.isFinite(startIndex) ? startIndex : 0,
          (line) => {
            res.write(`${line}\n`);
          },
          controller.signal,
        );
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          throw error;
        }
      } finally {
        res.end();
      }
      return;
    }

    if (req.method === "GET" && pathname === "/health") {
      writeJson(res, 200, { ok: true, runtime: "cursor-sdk" });
      return;
    }

    writeJson(res, 404, { ok: false, error: "Not found." });
  } catch (error) {
    writeJson(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : "Internal server error.",
    });
  }
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res);
});

server.listen(SERVER_PORT, "127.0.0.1", () => {
  console.log(
    `qa-tool server listening on http://127.0.0.1:${SERVER_PORT} (@cursor/sdk)`,
  );
});
