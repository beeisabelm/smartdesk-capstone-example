// HTTP front for the agent (ADR-0005 step 2, docs/ARCHITECTURE.md §2c). The graph, profiles and MCP clients are the
// same objects the REPL uses; this file only maps HTTP requests onto them:
//   GET  /                → the web chat (app/public/index.html)
//   GET  /api/profiles    → loaded profiles (name, assistant, scope, suggested questions)
//   POST /api/chat        → { sessionId?, message, profile? } → { sessionId, reply, profile, sources, trace, interrupt? }
//   POST /invocations     → AgentCore-compatible alias: { prompt, sessionId? } → same reply shape
//   GET  /ping            → { status: "Healthy" }  (AgentCore health check; also handy for a load balancer)
//   /tickets/             → the local ticket board (TICKETS_BACKEND=file), same process, so one port is enough on a server
// One session = one LangGraph thread. The human-in-the-loop interrupt is surfaced to the client as `interrupt`
// and resumed by the client's next message in that session (the UI sends "yes"/"no" from two buttons).
// No framework: node:http is enough and keeps the dependency list identical to the REPL's.
import "./env.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Command } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { makeLlm } from "./llm.js";
import { profiles as loadedProfiles, serverEnv, type Profile } from "./profile.js";
import { createMcpClient } from "./mcpClient.js";
import { makeTools } from "./tools.js";
import { buildGraph } from "./graph.js";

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
export interface AppDeps { graph?: Graph; profiles: Profile[]; notReady?: string; ticketsHandler?: (req: http.IncomingMessage, res: http.ServerResponse, prefix: string) => Promise<void> }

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
  const sessions = new Map<string, { pendingInterrupt: boolean; pinned?: string; lastSeen: number; queue: Promise<unknown> }>();
  const session = (id?: string) => {
    const sid = id && /^[\w-]{1,64}$/.test(id) ? id : randomUUID();
    let s = sessions.get(sid);
    if (!s) { s = { pendingInterrupt: false, lastSeen: Date.now(), queue: Promise.resolve() }; sessions.set(sid, s); }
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
      const config = { configurable: { thread_id: sid } };
      let state: any;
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
      const trace: string[] = (state.trace ?? []).slice(-6);
      if (pending) {
        s.pendingInterrupt = true;
        return { sessionId: sid, reply: pending.question ?? "Shall I go ahead? (yes/no)", profile: { name: p.name, assistantName: p.assistantName }, sources: [], trace,
          interrupt: { kind: pending.kind ?? "confirm", question: pending.question ?? "", email: pending.email, ticket: pending.ticket } } satisfies ChatReply;
      }
      const last = state.messages[state.messages.length - 1];
      let { reply, sources } = splitReply(String(last?.content ?? ""));
      // The file backend's ticket "url" is a file:// path; on the web the board is served at /tickets/ instead.
      if (deps.ticketsHandler) reply = reply.replace(/file:\/\/\S+/g, "/tickets/");
      return { sessionId: sid, reply, profile: { name: p.name, assistantName: p.assistantName }, sources, trace } satisfies ChatReply;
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
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const p = url.pathname;
    try {
      if (req.method === "GET" && (p === "/" || p === "/index.html")) return serveStatic(res, "/index.html");
      if (req.method === "GET" && p === "/ping") return json(res, deps.graph ? 200 : 503, { status: deps.graph ? "Healthy" : "Unhealthy", reason: deps.notReady, profiles: deps.profiles.map((x) => x.name), uptime: Math.round(process.uptime()) });
      if (req.method === "GET" && p === "/api/profiles") return json(res, 200, { profiles: chat.profileList() });
      if (req.method === "POST" && (p === "/api/chat" || p === "/invocations")) {
        const raw = await readBody(req);
        let body: any = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch { return json(res, 400, { error: "invalid JSON" }); }
        const message = body.message ?? body.prompt ?? body.input?.prompt;
        const sessionId = body.sessionId ?? req.headers["x-amzn-bedrock-agentcore-runtime-session-id"] ?? body.runtimeSessionId;
        const out = await chat.turn({ sessionId: typeof sessionId === "string" ? sessionId : undefined, message, profile: body.profile });
        return json(res, 200, out);
      }
      if (p === "/tickets") { res.writeHead(302, { location: "/tickets/" }); return res.end(); }
      if (p.startsWith("/tickets/")) {
        if (!deps.ticketsHandler) { res.writeHead(404); return res.end("Ticket board is only served with TICKETS_BACKEND=file."); }
        return deps.ticketsHandler(req, res, "/tickets/");
      }
      if (req.method === "GET") return serveStatic(res, p);
      res.writeHead(405); res.end("Method not allowed");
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
  try { graph = buildGraph(await makeLlm(), { profiles: loadedProfiles, toolsByProfile }); }
  catch (e: any) { notReady = `Model not configured: ${e?.message ?? e}`; console.error(`[server] ${notReady}`); }
  let ticketsHandler: AppDeps["ticketsHandler"];
  if ((process.env.TICKETS_BACKEND ?? "file") === "file") {
    const mod = await import("../../mcp-server/dist/ticketsWeb.js");
    ticketsHandler = mod.createTicketsHandler();
  }
  const server = createServer({ graph, profiles: loadedProfiles, ticketsHandler, notReady });
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? "0.0.0.0";
  server.listen(port, host, () => {
    console.log(`SmartDesk web: http://${host === "0.0.0.0" ? "localhost" : host}:${port}  profiles: ${loadedProfiles.map((p) => p.name).join(", ")}${ticketsHandler ? `  ticket board: /tickets/` : ""}`);
  });
  const shutdown = async () => { server.close(); await Promise.all(clients.map((c) => c.close().catch(() => {}))); setTimeout(() => process.exit(0), 150); };
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
}

// Run only when executed directly (not when a test imports createServer).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e?.message ?? e); setTimeout(() => process.exit(1), 150); });
}
