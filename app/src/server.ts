// HTTP front for the agent (ADR-0005 step 2, docs/ARCHITECTURE.md §2c). The graph, profiles and MCP clients are the
// same objects the REPL uses; this file only maps HTTP requests onto them:
//   GET  /                → the web chat (app/public/index.html)
//   GET  /api/profiles    → loaded profiles (name, assistant, scope, suggested questions)
//   POST /api/chat        → { sessionId?, message, profile? } → { sessionId, reply, profile, sources, trace, interrupt? }
//   POST /invocations     → AgentCore-compatible alias: { prompt, sessionId? } → same reply shape
//   GET  /ping            → { status: "Healthy" }  (AgentCore health check; also handy for a load balancer)
//   GET  /pipeline, /api/pipeline/run?mode=resume|retry → the durable-pipeline demo (app/src/demo/pipeline.ts)
//   GET  /ops, /api/ops/summary, /api/ops/recent → live observability over data/turns.jsonl (app/src/ops.ts)
//   GET  /studio, POST /api/studio/{find,draft,decide} → KB Studio: tickets → articles with a critic and a human gate
//   /tickets/             → the local ticket board (TICKETS_BACKEND=file|sqlite), same process, so one port is enough on a server
// One session = one LangGraph thread. The human-in-the-loop interrupt is surfaced to the client as `interrupt`
// and resumed by the client's next message in that session (the UI sends "yes"/"no" from two buttons).
// No framework: node:http is enough and keeps the dependency list identical to the REPL's.
import "./env.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { HumanMessage } from "@langchain/core/messages";
import { makeLlm } from "./llm.js";
import { profiles as loadedProfiles, serverEnv, type Profile } from "./profile.js";
import { createMcpClient } from "./mcpClient.js";
import { makeTools, type Tools } from "./tools.js";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { buildGraph } from "./graph.js";
import { demo as pipelineDemo } from "./demo/pipeline.js";
import { sentimentFromEnv } from "./sentiment.js";
import { checkpointerFromEnv } from "./checkpointer.js";
import { TurnLog, UsageCollector, columnsFromTrace, type TurnRecord } from "./ops.js";
import { buildStudio, findGaps, studioView } from "./studio/kbStudio.js";
import { Command } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { randomUUID as uuid } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(here, "../public");
const MAX_BODY = 16 * 1024;
const MAX_MESSAGE = 2000;

export interface ChatReply {
  sessionId: string;
  reply: string;
  profile: { name: string; assistantName: string };
  sources: string[];
  trace: string[];
  interrupt?: { kind: string; question: string; email?: string; ticket?: Record<string, unknown> };
}

type Graph = ReturnType<typeof buildGraph>;

/** Everything the HTTP layer needs; built by `main()` from the environment, or handed in by a test. */
/** `graph` is absent when the model is not configured yet (no key): the page still loads and says so. */
export interface AppDeps { graph?: Graph; profiles: Profile[]; notReady?: string; turnLog?: TurnLog;
  /** For the KB Studio: the model and one tool set per profile (absent in the no-key state). */
  studio?: { llm: BaseChatModel; toolsByProfile: Record<string, Tools>; checkpointer?: BaseCheckpointSaver }; ticketsHandler?: (req: http.IncomingMessage, res: http.ServerResponse, prefix: string) => Promise<void> }

const SOURCE_RE = /\n\n_Source: (.+?)_\s*$/;
const FOOTER_RE = /\n\n_— .+? · profile: (\w+)_\s*$/;

/** Split the agent's markdown reply into clean text + structured fields the UI can render as chips. */
export function splitReply(text: string): { reply: string; sources: string[]; profileName?: string } {
  let reply = text;
  let profileName: string | undefined;
  const f = reply.match(FOOTER_RE);
  if (f) { profileName = f[1]; reply = reply.replace(FOOTER_RE, ""); }
  const sources: string[] = [];
  const s = reply.match(SOURCE_RE);
  if (s) { sources.push(s[1]); reply = reply.replace(SOURCE_RE, ""); }
  return { reply: reply.trim(), sources, profileName };
}

export function createChat(deps: AppDeps) {
  const { graph, profiles } = deps;
  const byName = Object.fromEntries(profiles.map((p) => [p.name, p]));
  const sessions = new Map<string, { pendingInterrupt: boolean; pinned?: string; lastSeen: number; queue: Promise<unknown>; fresh?: boolean }>();
  const session = (id?: string) => {
    const sid = id && /^[\w-]{1,64}$/.test(id) ? id : randomUUID();
    let s = sessions.get(sid);
    if (!s) { s = { pendingInterrupt: false, lastSeen: Date.now(), queue: Promise.resolve(), fresh: true }; sessions.set(sid, s); }
    s.lastSeen = Date.now();
    return [sid, s] as const;
  };
  // Sessions are in memory (MemorySaver); drop idle ones so a long-running server does not grow forever.
  const SESSION_TTL = Number(process.env.SESSION_TTL_MS ?? 60 * 60 * 1000);
  setInterval(() => { const cut = Date.now() - SESSION_TTL; for (const [k, v] of sessions) if (v.lastSeen < cut) sessions.delete(k); }, 60_000).unref();

  async function turn(opts: { sessionId?: string; message: string; profile?: string }): Promise<ChatReply> {
    const [sid, s] = session(opts.sessionId);
    const message = String(opts.message ?? "").trim().slice(0, MAX_MESSAGE);
    if (!message) throw Object.assign(new Error("message is required"), { status: 400 });
    if (!graph) throw Object.assign(new Error(deps.notReady ?? "The model is not configured yet."), { status: 503 });
    if (opts.profile !== undefined) s.pinned = opts.profile && byName[opts.profile] ? opts.profile : undefined;
    // Serialise turns per session: two clicks in a row must not race the checkpoint.
    const run = s.queue.then(async () => {
      const usage = new UsageCollector();
      const t0 = Date.now();
      const config = { configurable: { thread_id: sid }, callbacks: [usage] };
      let state: any;
      const log = (reply: ChatReply, err?: string) => {
        const p = byName[state?.profile ?? ""] ?? profiles[0];
        const cols = columnsFromTrace(reply.trace);
        const outcome: TurnRecord["outcome"] = err ? "error" : reply.interrupt ? "interrupt" : /has been created/.test(reply.reply) ? "ticket"
          : cols.intent === "ticket_status" ? "status" : cols.intent === "greeting" || cols.intent === "out_of_scope" ? "smalltalk"
          : cols.gate1?.startsWith("escalate") || cols.gate2?.includes("escalate") || /work email/i.test(reply.reply) ? "escalate" : cols.intent === "question" ? "answer" : "other";
        deps.turnLog?.append({ ts: new Date().toISOString(), sessionId: sid, profile: p?.name, ms: Date.now() - t0, ...cols, outcome,
          llmCalls: usage.llmCalls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cachedTokens: usage.cachedTokens, llmMs: usage.llmMs, ...(err ? { error: err } : {}) });
      };
      // A session this process has not seen (server restarted, or the id came from another front end): ask the
      // checkpointer whether the thread is parked on an interrupt, so the next message resumes it correctly.
      // The trace accumulates per thread (reducer: concat); remember where this turn starts so the reply and the ops log
      // carry only this turn's lines.
      let prevTrace = 0;
      try { const st = await graph.getState(config); prevTrace = st?.values?.trace?.length ?? 0; if (s.fresh) s.pendingInterrupt = !!st?.tasks?.some((t: any) => t.interrupts?.length); } catch { /* no checkpoint yet */ }
      s.fresh = false;
      if (s.pendingInterrupt) {
        s.pendingInterrupt = false;
        state = await graph.invoke(new Command({ resume: message }), config);
      } else {
        const input: any = { messages: [new HumanMessage(message)], pinned: !!s.pinned };
        if (s.pinned) input.profile = s.pinned;
        state = await graph.invoke(input, config);
      }
      const pending = state.__interrupt__?.[0]?.value;
      const p = byName[state.profile ?? ""] ?? profiles[0];
      const trace: string[] = (state.trace ?? []).slice(prevTrace);
      if (pending) {
        s.pendingInterrupt = true;
        const r = { sessionId: sid, reply: pending.question ?? "Shall I go ahead? (yes/no)", profile: { name: p.name, assistantName: p.assistantName }, sources: [], trace,
          interrupt: { kind: pending.kind ?? "confirm", question: pending.question ?? "", email: pending.email, ticket: pending.ticket } } satisfies ChatReply;
        log(r); return r;
      }
      const last = state.messages[state.messages.length - 1];
      let { reply, sources } = splitReply(String(last?.content ?? ""));
      // The file backend's ticket "url" is a file:// path; on the web the board is served at /tickets/ instead.
      if (deps.ticketsHandler) reply = reply.replace(/(?:file|sqlite):\/\/\S+/g, "/tickets/");
      const r = { sessionId: sid, reply, profile: { name: p.name, assistantName: p.assistantName }, sources, trace } satisfies ChatReply;
      log(r); return r;
    }).catch((e: any) => {
      deps.turnLog?.append({ ts: new Date().toISOString(), sessionId: sid, ms: 0, outcome: "error", llmCalls: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, llmMs: 0, error: e?.message ?? String(e) });
      throw e;
    });
    s.queue = run.catch(() => {});
    return run;
  }

  function profileList() {
    return profiles.map((p) => ({ name: p.name, assistantName: p.assistantName, orgName: p.orgName, domain: p.domain, scope: p.scope, ticketNoun: p.ticketNoun, banner: p.banner, categories: p.categories, suggestions: p.suggestions ?? [] }));
  }
  return { turn, profileList, sessions };
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let b = ""; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error("body too large"), { status: 413 })); req.destroy(); } else b += c; });
    req.on("end", () => resolve(b)); req.on("error", reject);
  });
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

export function createServer(deps: AppDeps) {
  const chat = createChat(deps);
  const json = (res: http.ServerResponse, code: number, data: unknown) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(data)); };
  const serveStatic = (res: http.ServerResponse, rel: string) => {
    const file = path.resolve(PUBLIC_DIR, "." + rel);
    if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(file).pipe(res);
  };
  const ticketsBoard = (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!deps.ticketsHandler) { res.writeHead(404); return res.end("Ticket board is only served with TICKETS_BACKEND=file or sqlite."); }
    return deps.ticketsHandler(req, res, "/tickets/");
  };
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const p = url.pathname;
    try {
      // Optional API_TOKEN: when set, the JSON API needs `Authorization: Bearer <token>` (the pages themselves stay open).
      const token = process.env.API_TOKEN;
      if (token && (p.startsWith("/api/") || p === "/invocations") && req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { error: "unauthorized: set Authorization: Bearer <API_TOKEN>" });
      // One switch per method, then the path: the pages first, then the JSON API, then the ticket board, then static files.
      switch (req.method) {
        case "GET":
          switch (p) {
            case "/": case "/index.html": return serveStatic(res, "/index.html");
            case "/pipeline": return serveStatic(res, "/pipeline.html");
            case "/ops": return serveStatic(res, "/ops.html");
            case "/studio": return serveStatic(res, "/studio.html");
            case "/ping": return json(res, deps.graph ? 200 : 503, { status: deps.graph ? "Healthy" : "Unhealthy", reason: deps.notReady, profiles: deps.profiles.map((x) => x.name), uptime: Math.round(process.uptime()) });
            case "/api/profiles": return json(res, 200, { profiles: chat.profileList() });
            case "/api/ops/summary": return json(res, 200, deps.turnLog ? deps.turnLog.summary() : { turns: 0 });
            case "/api/ops/recent": return json(res, 200, { turns: deps.turnLog ? deps.turnLog.recent(Number(url.searchParams.get("n") ?? 50)) : [] });
            case "/api/pipeline/run": { const mode = url.searchParams.get("mode") === "retry" ? "retry" : "resume"; return json(res, 200, { mode, runs: await pipelineDemo(mode) }); }
            case "/tickets": res.writeHead(302, { location: "/tickets/" }); return res.end();
            default:
              if (p.startsWith("/tickets/")) return ticketsBoard(req, res);
              return serveStatic(res, p);
          }
        case "POST":
          switch (p) {
            case "/api/chat": case "/invocations": {
              const raw = await readBody(req);
              let body: any = {};
              try { body = raw ? JSON.parse(raw) : {}; } catch { return json(res, 400, { error: "invalid JSON" }); }
              const message = body.message ?? body.prompt ?? body.input?.prompt;
              const sessionId = body.sessionId ?? req.headers["x-amzn-bedrock-agentcore-runtime-session-id"] ?? body.runtimeSessionId;
              const out = await chat.turn({ sessionId: typeof sessionId === "string" ? sessionId : undefined, message, profile: body.profile });
              return json(res, 200, out);
            }
            case "/api/studio/find": case "/api/studio/draft": case "/api/studio/decide": {
              if (!deps.studio) return json(res, 503, { error: deps.notReady ?? "KB Studio needs the model" });
              const body = JSON.parse((await readBody(req)) || "{}");
              const profile = deps.profiles.find((x) => x.name === body.profile) ?? deps.profiles[0];
              const tools = deps.studio.toolsByProfile[profile.name];
              if (p === "/api/studio/find") return json(res, 200, { profile: profile.name, candidates: await findGaps(tools, profile) });
              const studio = buildStudio(deps.studio.llm, tools, profile, { checkpointer: deps.studio.checkpointer });
              if (p === "/api/studio/draft") {
                const thread = `studio-${uuid().slice(0, 8)}`;
                const st = await studio.invoke({ ticketId: String(body.ticketId ?? "") }, { configurable: { thread_id: thread } });
                return json(res, 200, studioView(st, thread));
              }
              const thread = String(body.thread ?? "");
              if (!/^studio-[\w-]+$/.test(thread)) return json(res, 400, { error: "thread required" });
              const st = await studio.invoke(new Command({ resume: String(body.decision ?? "no") }), { configurable: { thread_id: thread } });
              return json(res, 200, studioView(st, thread));
            }
            default:
              if (p.startsWith("/tickets/")) return ticketsBoard(req, res);   // the board's forms post to /tickets/create etc.
              res.writeHead(404); return res.end("Not found");
          }
        default:
          res.writeHead(405); return res.end("Method not allowed");
      }
    } catch (e: any) {
      // A failed turn is reported to the client; the server and the other sessions keep going (OPS-2).
      const status = e?.status ?? 500;
      if (status >= 500) console.error(`[server] ${req.method} ${p}: ${e?.stack ?? e}`);
      json(res, status, { error: e?.message ?? String(e) });
    }
  });
}

export async function main() {
  // No key yet (fresh server, .env not filled in): still listen, so the page explains what is missing instead of a
  // connection error. The service is restarted once the key is in place.
  let graph: Graph | undefined; let notReady: string | undefined;
  const clients = await Promise.all(loadedProfiles.map((p) => createMcpClient(serverEnv(p))));
  const toolsByProfile = Object.fromEntries(loadedProfiles.map((p, i) => [p.name, makeTools(clients[i])]));
  const cp = checkpointerFromEnv();
  let studio: AppDeps["studio"];
  try { const llm = await makeLlm(); const sent = sentimentFromEnv(); console.error(`sentiment layers: ${sent.layers.join(", ") || "none"}`);
    graph = buildGraph(llm, { profiles: loadedProfiles, toolsByProfile }, { checkpointer: cp.saver, sentiment: sent.analyzer }); studio = { llm, toolsByProfile, checkpointer: cp.saver }; }
  catch (e: any) { notReady = `Model not configured: ${e?.message ?? e}`; console.error(`[server] ${notReady}`); }
  let ticketsHandler: AppDeps["ticketsHandler"];
  if (["file", "sqlite"].includes(process.env.TICKETS_BACKEND ?? "file")) {
    const mod = await import("../../mcp-server/dist/ticketsWeb.js");
    ticketsHandler = mod.createTicketsHandler();
  }
  const server = createServer({ graph, profiles: loadedProfiles, ticketsHandler, notReady, turnLog: new TurnLog(), studio });
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? "0.0.0.0";
  server.listen(port, host, () => {
    console.log(`SmartDesk web: http://${host === "0.0.0.0" ? "localhost" : host}:${port}  profiles: ${loadedProfiles.map((p) => p.name).join(", ")}${ticketsHandler ? `  ticket board: /tickets/` : ""}  checkpoints: ${cp.where}`);
  });
  const shutdown = async () => { server.close(); await Promise.all(clients.map((c) => c.close().catch(() => {}))); setTimeout(() => process.exit(0), 150); };
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
}

// Run only when executed directly (not when a test imports createServer).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e?.message ?? e); setTimeout(() => process.exit(1), 150); });
}
