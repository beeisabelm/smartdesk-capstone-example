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
