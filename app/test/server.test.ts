// HTTP front: health, profiles, the answer path, and the human-in-the-loop interrupt surfaced over HTTP and resumed
// by the next message in the same session. No network, no model key (fakeLlm + in-process tools).
import "./setup-env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, loadChunks, search, getArticle, listCategories } from "../../mcp-server/src/knowledgeBase.js";
import { MemoryBackend } from "../../mcp-server/src/tickets.js";
import { buildGraph } from "../src/graph.js";
import { createServer, splitReply } from "../src/server.js";
import { profiles } from "../src/profile.js";
import type { Tools } from "../src/tools.js";
import { fakeLlm } from "./fakeLlm.js";

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kb");

async function startServer() {
  const index = buildIndex(await loadChunks(KB));
  const backend = new MemoryBackend(false);
  const tools: Tools = {
    searchKb: async (q, l) => search(index, q, l), getArticle: async (p) => getArticle(index, p)!, listCategories: async () => listCategories(index),
    createTicket: async (t) => backend.create({ ...t, priority: t.priority as any }), listTickets: async (e) => backend.listByEmail(e), getTicket: async (id) => backend.get(id),
    listAllTickets: async () => (await backend.listAll()).map(({ email: _e, ...t }) => t), reloadKb: async () => ({ chunks: 0, articles: 0 }),
  };
  const graph = buildGraph(fakeLlm(), { profiles, toolsByProfile: { [profiles[0].name]: tools } }, { threshold: 0.45 });
  const server = createServer({ graph, profiles });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const post = async (body: unknown) => { const r = await fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
  return { base, post, close: () => new Promise((r) => server.close(r)) };
}

test("splitReply strips the source line and the profile footer into fields", () => {
  const r = splitReply("You get 8 sick days.\n\n_Source: Leave policy_\n\n_— SmartDesk · profile: nimbus_");
  assert.deepEqual(r, { reply: "You get 8 sick days.", sources: ["Leave policy"], profileName: "nimbus" });
});

test("GET /ping and /api/profiles; GET / serves the chat page", async () => {
  const s = await startServer();
  try {
    const ping = await (await fetch(`${s.base}/ping`)).json();
    assert.equal(ping.status, "Healthy");
    const prof = await (await fetch(`${s.base}/api/profiles`)).json();
    assert.equal(prof.profiles[0].name, "nimbus");
    assert.ok(Array.isArray(prof.profiles[0].suggestions));
    const html = await (await fetch(`${s.base}/`)).text();
    assert.match(html, /<title>SmartDesk<\/title>/);
    const bad = await s.post({});
    assert.equal(bad.status, 400);
  } finally { await s.close(); }
});

test("POST /api/chat: grounded answer carries a source; escalation surfaces the interrupt and resumes with yes", async () => {
  const s = await startServer();
  try {
    const a = await s.post({ message: "How many sick days do I get a year?" });
    assert.equal(a.status, 200);
    assert.ok(a.json.sessionId);
    assert.match(a.json.reply, /Leave policy/);
    assert.deepEqual(a.json.sources, ["Leave policy"]);
    assert.ok(a.json.trace.some((t: string) => /gate2: sufficient/.test(t)));

    const sid = a.json.sessionId;
    const b = await s.post({ sessionId: sid, message: "Is there parking at the Austin office?" });
    assert.match(b.json.reply, /work email/i);
    const c = await s.post({ sessionId: sid, message: "jane@nimbusworks.example" });
    assert.equal(c.json.interrupt?.kind, "confirm_ticket");
    assert.match(String(c.json.interrupt.ticket.summary), /parking/i);
    const d = await s.post({ sessionId: sid, message: "yes" });
    assert.match(d.json.reply, /Ticket MEM-\d+ has been created/);
    const e = await s.post({ sessionId: sid, message: "Any update on my ticket?" });
    assert.match(e.json.reply, /MEM-\d+ .* Open/);
  } finally { await s.close(); }
});

test("GET /api/pipeline/run: resume replays finished steps; API_TOKEN gates the JSON API", async () => {
  const s = await startServer();
  try {
    const j = await (await fetch(`${s.base}/api/pipeline/run?mode=resume`)).json();
    assert.equal(j.runs.length, 2);
    assert.ok(j.runs[0].error, "first run fails");
    const second = j.runs[1].events.map((e: any) => `${e.step}:${e.status}`);
    assert.deepEqual(second, ["strategist:cached", "copywriter:cached", "designer:retried", "critic:ran"]);
    const page = await (await fetch(`${s.base}/pipeline`)).text();
    assert.match(page, /Durable pipeline/);
    process.env.API_TOKEN = "t0k";
    try {
      assert.equal((await fetch(`${s.base}/api/profiles`)).status, 401);
      assert.equal((await fetch(`${s.base}/api/profiles`, { headers: { authorization: "Bearer t0k" } })).status, 200);
      assert.equal((await fetch(`${s.base}/`)).status, 200, "pages stay open");
    } finally { delete process.env.API_TOKEN; }
  } finally { await s.close(); }
});

test("ops: every turn is logged with retrieval and gate columns; /api/ops/summary aggregates", async () => {
  const { TurnLog } = await import("../src/ops.js");
  const { mkdtempSync } = await import("node:fs"); const { tmpdir } = await import("node:os");
  const file = path.join(mkdtempSync(path.join(tmpdir(), "ops-")), "turns.jsonl");
  const index = buildIndex(await loadChunks(KB));
  const backend = new MemoryBackend(false);
  const tools: Tools = {
    searchKb: async (q, l) => search(index, q, l), getArticle: async (p) => getArticle(index, p)!, listCategories: async () => listCategories(index),
    createTicket: async (t) => backend.create({ ...t, priority: t.priority as any }), listTickets: async (e) => backend.listByEmail(e), getTicket: async (id) => backend.get(id),
    listAllTickets: async () => (await backend.listAll()).map(({ email: _e, ...t }) => t), reloadKb: async () => ({ chunks: 0, articles: 0 }),
  };
  const graph = buildGraph(fakeLlm(), { profiles, toolsByProfile: { [profiles[0].name]: tools } }, { threshold: 0.45 });
  const server = createServer({ graph, profiles, turnLog: new TurnLog(file) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const post = (b: unknown) => fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
    const a = await post({ sessionId: "ops1", message: "How many sick days do I get a year?" });
    assert.ok(a.trace.some((t: string) => t.startsWith("retriever: ")), "retriever mode in the trace");
    await post({ sessionId: "ops1", message: "Is there parking at the Austin office?" });
    const recent = (await (await fetch(`${base}/api/ops/recent?n=5`)).json()).turns;
    assert.equal(recent.length, 2);
    assert.equal(recent[1].outcome, "answer"); assert.equal(recent[1].gate2, "sufficient"); assert.match(recent[1].topHit, /leave-policy/);
    assert.equal(recent[0].outcome, "escalate"); assert.equal(recent[0].gate1, "escalate");
    assert.ok(!("gate2" in recent[0]) || recent[0].gate2 === undefined, "a turn carries only its own trace lines");
    const sum = await (await fetch(`${base}/api/ops/summary`)).json();
    assert.equal(sum.turns, 2); assert.equal(sum.escalationRate, 0.5); assert.equal(sum.byRetriever.bm25, 2);
  } finally { await new Promise((r) => server.close(r)); }
});

test("KB Studio: gap finder → writer → critic loop → approval interrupt → publish → the KB answers", async () => {
  const { mkdtempSync, cpSync, existsSync } = await import("node:fs"); const { tmpdir } = await import("node:os");
  const { findGaps, buildStudio, studioView } = await import("../src/studio/kbStudio.js");
  const { Command } = await import("@langchain/langgraph");
  // A throwaway copy of the KB so publishing writes nowhere real.
  const kbDir = path.join(mkdtempSync(path.join(tmpdir(), "studio-")), "kb"); cpSync(KB, kbDir, { recursive: true });
  let index = buildIndex(await loadChunks(kbDir));
  const backend = new MemoryBackend(false);
  const t = await backend.create({ email: "raj@x.example", summary: "Gym discount — is there a corporate rate?", description: "Is there a corporate rate at any gym?", category: "hr", priority: "low" });
  backend.comment(t.id, "HR: yes, 20% at FitCo with your badge; details on the intranet.");
  await backend.create({ email: "amy@x.example", summary: "How many sick days do I get?", description: "Per year, full time.", category: "hr" });   // answered by the KB → not a gap
  const tools: Tools = {
    searchKb: async (q, l) => search(index, q, l), getArticle: async (p) => getArticle(index, p)!, listCategories: async () => listCategories(index),
    createTicket: async (x) => backend.create({ ...x, priority: x.priority as any }), listTickets: async (e) => backend.listByEmail(e), getTicket: async (id) => backend.get(id),
    listAllTickets: async () => (await backend.listAll()).map(({ email: _e, ...x }) => x), reloadKb: async () => { index = buildIndex(await loadChunks(kbDir)); return { chunks: index.chunks.length, articles: new Set(index.chunks.map((c) => c.path)).size }; },
  };
  const profile = { ...profiles[0], kbDir, threshold: 0.45 };
  const gaps = await findGaps(tools, profile);
  assert.deepEqual(gaps.map((g) => g.ticket.id), [t.id], "only the answered ticket the KB cannot cover");

  const studio = buildStudio(fakeLlm(), tools, profile);
  const cfg = { configurable: { thread_id: "studio-test" } };
  let v = studioView(await studio.invoke({ ticketId: t.id }, cfg), "studio-test");
  assert.ok(v.awaitingApproval, "parked on the approval interrupt");
  assert.equal(v.verdict?.status, "APPROVED"); assert.equal(v.revisions, 1, "the critic sent the thin draft back once");
  assert.ok(v.trace.filter((x: string) => x.startsWith("critic:")).length === 2);
  v = studioView(await studio.invoke(new Command({ resume: "yes" }), cfg), "studio-test");
  assert.match(v.publishedPath!, /^hr\/gym-discount/);
  assert.ok(existsSync(path.join(kbDir, v.publishedPath!)));
  const after = search(index, "Is there a corporate gym discount?", 1);
  assert.equal(after.hits[0].path, v.publishedPath, "the reloaded KB now ranks the new article first");
  assert.equal((await findGaps(tools, profile)).length, 0, "the gap is closed");
});
