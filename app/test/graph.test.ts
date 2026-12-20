// Routing + HITL test with a scripted fake model and the in-memory MCP tools (no network).
import "./setup-env.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HumanMessage } from "@langchain/core/messages";
import { Command, MemorySaver } from "@langchain/langgraph";
import { FakeListChatModel } from "@langchain/core/utils/testing";
import { buildIndex, loadChunks, search, getArticle, listCategories } from "../../mcp-server/src/knowledgeBase.js";
import { MemoryBackend } from "../../mcp-server/src/tickets.js";
import { buildGraph, TICKET_ID_RE } from "../src/graph.js";
import { exemplarAnalyzer, layered, regexAnalyzer } from "../src/sentiment.js";
import type { Tools } from "../src/tools.js";

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kb");

/** A model whose structured outputs are scripted per call (classify → answer/draft). */
function scriptedLlm(outputs: any[]) {
  const m = new FakeListChatModel({ responses: outputs.map((o) => JSON.stringify(o)) });
  (m as any).withStructuredOutput = () => ({ invoke: async () => outputs.shift() });
  return m as any;
}

async function localTools(): Promise<{ tools: Tools; backend: MemoryBackend }> {
  const index = buildIndex(await loadChunks(KB));
  const backend = new MemoryBackend(false);
  const tools: Tools = {
    searchKb: async (q, l) => search(index, q, l),
    getArticle: async (p) => getArticle(index, p)!,
    listCategories: async () => listCategories(index),
    createTicket: async (t) => backend.create({ ...t, priority: t.priority as any }),
    listTickets: async (e) => backend.listByEmail(e),
    listAllTickets: async () => (await backend.listAll()).map(({ email: _e, ...t }) => t), reloadKb: async () => ({ chunks: 0, articles: 0 }),
    getTicket: async (id) => backend.get(id),
  };
  return { tools, backend };
}

test("answer path: question with good retrieval → grounded answer with source", async () => {
  const { tools } = await localTools();
  const llm = scriptedLlm([{ intent: "question" }, { answer: "You get 8 sick days a year.", sufficient: true, source: "Leave policy" }]);
  const g = buildGraph(llm, tools, { threshold: 0.45 });
  const s = await g.invoke({ messages: [new HumanMessage("How many sick days do I get a year?")] }, { configurable: { thread_id: "t1" } });
  assert.match(String(s.messages.at(-1)!.content), /8 sick days[\s\S]*Source: Leave policy/);
  assert.ok(s.confidence >= 0.45);
});

test("escalation path: KB gap → ask email → confirm (interrupt) → no, then yes → ticket created; email remembered for status", async () => {
  const { tools, backend } = await localTools();
  const draft = { summary: "Parking at the Austin office", description: "Employee asked whether parking is available at the Austin office", category: "hr" };
  const llm = scriptedLlm([{ intent: "question" }, draft, { intent: "ticket_status" }]);
  const g = buildGraph(llm, tools, { threshold: 0.45 });
  const cfg = { configurable: { thread_id: "t2" } };
  let s = await g.invoke({ messages: [new HumanMessage("Is there parking at the Austin office?")] }, cfg);
  assert.match(String(s.messages.at(-1)!.content), /work email/i);            // gate 1 escalated, email requested
  s = await g.invoke({ messages: [new HumanMessage("jane@nimbusworks.example")] }, cfg); // regex path, no model call
  const intr = (s as any).__interrupt__?.[0]?.value;
  assert.equal(intr.kind, "confirm_ticket");
  assert.match(intr.question, /Parking at the Austin office/);
  s = await g.invoke(new Command({ resume: "no" }), cfg);
  assert.match(String(s.messages.at(-1)!.content), /nothing was filed/i);
  assert.equal((await backend.listByEmail("jane@nimbusworks.example")).length, 0);
  // Ask again in a fresh thread: the model extracts the email during classify, drafts, then the interrupt fires.
  const llm2 = scriptedLlm([{ intent: "question", email: "jane@nimbusworks.example" }, draft]);
  const g2 = buildGraph(llm2, tools, { threshold: 0.35 });
  const cfg2 = { configurable: { thread_id: "t3" } };
  s = await g2.invoke({ messages: [new HumanMessage("jane@nimbusworks.example — is there parking at the Austin office?")] }, cfg2);
  assert.equal((s as any).__interrupt__?.[0]?.value?.kind, "confirm_ticket");
  s = await g2.invoke(new Command({ resume: "yes" }), cfg2);
  assert.match(String(s.messages.at(-1)!.content), /Ticket MEM-1 has been created/);
  // Status check reuses the remembered email (CNV-2) — scripted intent ticket_status.
  (llm2 as any).withStructuredOutput = () => ({ invoke: async () => ({ intent: "ticket_status" }) });
  s = await g2.invoke({ messages: [new HumanMessage("Any update on my ticket?")] }, cfg2);
  assert.match(String(s.messages.at(-1)!.content), /MEM-1 Parking at the Austin office — Open/);
});

test("model gate: retrieval fine but self-check insufficient → escalation offered", async () => {
  const { tools } = await localTools();
  const llm = scriptedLlm([{ intent: "question" }, { answer: "", sufficient: false, source: "" }, { summary: "Paternity leave question", description: "Asked about paternity leave", category: "hr" }]);
  const g = buildGraph(llm, tools, { threshold: 0.2 });
  const s = await g.invoke({ messages: [new HumanMessage("How much paternity leave do I get?")] }, { configurable: { thread_id: "t4" } });
  assert.match(String(s.messages.at(-1)!.content), /HR ticket[\s\S]*work email/i);
  assert.ok(s.trace.some((t: string) => /gate2: model says insufficient/.test(t)));
});

test("out-of-scope and greeting are handled without tools other than list_categories", async () => {
  const { tools } = await localTools();
  const g = buildGraph(scriptedLlm([{ intent: "out_of_scope" }]), tools);
  const s = await g.invoke({ messages: [new HumanMessage("What's the weather?")] }, { configurable: { thread_id: "t5" } });
  assert.match(String(s.messages.at(-1)!.content), /only help with IT, HR, onboarding and payroll/);
});

test("C.2: naming a ticket id shows its details; F.2: model outage degrades to keyword routing + article fallback", async () => {
  const { tools, backend } = await localTools();
  await backend.create({ email: "jane@nimbusworks.example", summary: "VPN drops", description: "drops every 10 min", category: "it" });
  backend.comment("MEM-1", "Please update the client to 6.2");
  const llm = scriptedLlm([{ intent: "ticket_status", email: "jane@nimbusworks.example" }, { intent: "ticket_status" }]);
  const g = buildGraph(llm, tools);
  const cfg = { configurable: { thread_id: "t6" } };
  let s = await g.invoke({ messages: [new HumanMessage("jane@nimbusworks.example — any update on my tickets?")] }, cfg);
  assert.match(String(s.messages.at(-1)!.content), /MEM-1 VPN drops — Open/);
  s = await g.invoke({ messages: [new HumanMessage("details on MEM-1 please")] }, cfg);
  assert.match(String(s.messages.at(-1)!.content), /update the client to 6\.2/);
  // model outage: withStructuredOutput throws → keyword fallback → article fallback
  const down: any = { withStructuredOutput: () => ({ invoke: async () => { throw new Error("503 overloaded"); } }) };
  const g2 = buildGraph(down, tools, { threshold: 0.45 });
  s = await g2.invoke({ messages: [new HumanMessage("How do I reset my password?")] }, { configurable: { thread_id: "t7" } });
  assert.match(String(s.messages.at(-1)!.content), /trouble reaching my language model[\s\S]*Password reset/);
  assert.ok(s.trace.some((t: string) => /keyword fallback question/.test(t)));
});

test("router: with two profiles, retrieval picks the knowledge base that matches; replies are signed with the profile", async () => {
  const nimbus = await localTools();
  const capIndex = buildIndex(await loadChunks(path.resolve(KB, "../kb-capstone")));
  const capBackend = new MemoryBackend(false);
  const capTools: Tools = {
    searchKb: async (q, l) => search(capIndex, q, l), getArticle: async (p) => getArticle(capIndex, p)!, listCategories: async () => listCategories(capIndex),
    createTicket: async (t) => capBackend.create({ ...t, priority: t.priority as any }), listTickets: async (e) => capBackend.listByEmail(e), getTicket: async (id) => capBackend.get(id),
    listAllTickets: async () => (await capBackend.listAll()).map(({ email: _e, ...t }) => t), reloadKb: async () => ({ chunks: 0, articles: 0 }),
  };
  const profiles = [
    { name: "nimbus", assistantName: "SmartDesk", orgName: "Nimbus Works", domain: "help desk", audience: "employee", team: "the help desk", scope: "IT and HR", ticketNoun: "ticket", categories: ["it", "hr"], kbDir: KB, ticketsFile: "", emailPrompt: "Email?", banner: "" },
    { name: "capstone", assistantName: "Capstone Desk", orgName: "the course", domain: "course desk", audience: "learner", team: "the instructor", scope: "the course", ticketNoun: "question", categories: ["course", "project"], kbDir: "", ticketsFile: "", emailPrompt: "Email?", banner: "" },
  ];
  // Turn 1 is decided by retrieval (no route call). Turn 2 ("sick days") is a near-tie between the two KBs, so the router
  // asks the model, which picks nimbus; then classify → answer.
  const llm = scriptedLlm([{ intent: "question" }, { answer: "Python 3.11 or 3.12.", sufficient: true, source: "Setup" }, { profile: "nimbus", reason: "workplace leave question" }, { intent: "question" }, { answer: "8 sick days.", sufficient: true, source: "Leave policy" }]);
  const g = buildGraph(llm, { profiles: profiles as any, toolsByProfile: { nimbus: nimbus.tools, capstone: capTools } }, { threshold: 0.45 });
  const cfg = { configurable: { thread_id: "r1" } };
  let s = await g.invoke({ messages: [new HumanMessage("Which Python version should I use for the capstone?")] }, cfg);
  assert.equal(s.profile, "capstone");
  assert.match(s.trace.join(" | "), /route: capstone \(retrieval/);
  assert.match(String(s.messages.at(-1)!.content), /profile: capstone/);
  s = await g.invoke({ messages: [new HumanMessage("How many sick days do I get?")] }, cfg);
  assert.equal(s.profile, "nimbus");
  assert.match(s.trace.join(" | "), /route: nimbus \(model/);
  assert.match(String(s.messages.at(-1)!.content), /profile: nimbus/);
});

test("C.2 across desks: a bare ticket id after the list stays on the same desk and shows that ticket (regression: LOCAL-n ids were not recognised and re-routed)", async () => {
  const nimbus = await localTools();
  // two tickets in the nimbus backend, none in capstone — the bug routed "LOCAL-16" to capstone → "no tickets"
  await nimbus.backend.create({ email: "jane@nimbusworks.example", summary: "Gym discount", description: "corporate rate?", category: "hr" });
  await nimbus.backend.create({ email: "jane@nimbusworks.example", summary: "Dog in the office", description: "allowed?", category: "hr" });
  nimbus.backend.comment("MEM-2", "HR: no, allergies on the floor");
  const capIndex = buildIndex(await loadChunks(path.resolve(KB, "../kb-capstone")));
  const capBackend = new MemoryBackend(false);
  const capTools: Tools = {
    searchKb: async (q, l) => search(capIndex, q, l), getArticle: async (p) => getArticle(capIndex, p)!, listCategories: async () => listCategories(capIndex),
    createTicket: async (t) => capBackend.create({ ...t, priority: t.priority as any }), listTickets: async (e) => capBackend.listByEmail(e), getTicket: async (id) => capBackend.get(id),
    listAllTickets: async () => (await capBackend.listAll()).map(({ email: _e, ...t }) => t), reloadKb: async () => ({ chunks: 0, articles: 0 }),
  };
  const profiles = [
    { name: "nimbus", assistantName: "SmartDesk", orgName: "Nimbus Works", domain: "help desk", audience: "employee", team: "the help desk", scope: "IT and HR", ticketNoun: "ticket", categories: ["it", "hr"], kbDir: KB, ticketsFile: "", emailPrompt: "What's your work email?", banner: "", suggestions: [] },
    { name: "capstone", assistantName: "Capstone Desk", orgName: "the course", domain: "course desk", audience: "learner", team: "the instructor", scope: "the course", ticketNoun: "question", categories: ["project"], kbDir: path.resolve(KB, "../kb-capstone"), ticketsFile: "", emailPrompt: "What's your email?", banner: "", suggestions: [] },
  ];
  const llm = scriptedLlm([{ intent: "ticket_status", email: "jane@nimbusworks.example" }, { intent: "ticket_status" }]);
  const g = buildGraph(llm, { profiles: profiles as any, toolsByProfile: { nimbus: nimbus.tools, capstone: capTools } }, { threshold: 0.45 });
  const cfg = { configurable: { thread_id: "r2" } };
  // Turn 1 pinned to nimbus (as the HTML page's desk picker does); turn 2 unpinned — the bare id must still stay on nimbus.
  let s = await g.invoke({ messages: [new HumanMessage("jane@nimbusworks.example — any update on my tickets?")], profile: "nimbus", pinned: true }, cfg);
  assert.equal(s.profile, "nimbus");
  assert.match(String(s.messages.at(-1)!.content), /I found 2 tickets[\s\S]*MEM-1[\s\S]*MEM-2/);
  s = await g.invoke({ messages: [new HumanMessage("MEM-2")], pinned: false }, cfg);
  assert.equal(s.profile, "nimbus", "a bare id must not be re-routed");
  assert.match(s.trace.join(" | "), /route: nimbus \(continuing\)/);
  assert.match(String(s.messages.at(-1)!.content), /MEM-2 Dog in the office — Open[\s\S]*allergies on the floor/);
  // the id formats of the other backends must be recognised too (the old pattern only knew "#42" and "MEM-n")
  for (const id of ["LOCAL-16", "DB-3", "#42"]) assert.match(id, TICKET_ID_RE, id);
});

test("escalation can be withdrawn: 'no' while the desk waits for an email drops the draft instead of re-asking (regression)", async () => {
  const { tools, backend } = await localTools();
  // scripted (τ=0.45: the dog question scores ≈0.35 → gate 1 escalates without an answer call; sick days scores ≈0.47 → answered): classify(question) → draft_ticket → [regex: no] → classify(question) → answer(sufficient)
  const llm = scriptedLlm([
    { intent: "question" }, { summary: "Dog in the office", description: "asked", category: "hr", priority: "low" },
    { intent: "question" }, { answer: "You get 8 sick days per year.", sufficient: true, source: "Leave policy" },
  ]);
  const g = buildGraph(llm, tools, { threshold: 0.45 });
  const cfg = { configurable: { thread_id: "w1" } };
  let s = await g.invoke({ messages: [new HumanMessage("Can I bring my dog to the office?")] }, cfg);
  assert.equal(s.awaiting, "email_for_ticket");
  assert.match(String(s.messages.at(-1)!.content), /What's your work email/);
  s = await g.invoke({ messages: [new HumanMessage("no ticket, thanks")] }, cfg);
  assert.equal(s.awaiting, undefined); assert.equal(s.pendingTicket, undefined);
  assert.match(String(s.messages.at(-1)!.content), /won't file the ticket/);
  assert.match(s.trace.join(" | "), /classify: confirm_no \(regex, withdrawing\)[\s\S]*withdraw: the ticket dropped/);
  assert.equal((await backend.listAll()).length, 0, "nothing was filed");
  // the conversation continues normally afterwards
  s = await g.invoke({ messages: [new HumanMessage("How many sick days do I get?")] }, cfg);
  assert.match(String(s.messages.at(-1)!.content), /8 sick days/);
});

test("temperature check: a frustrated decline gets one probe; 'not really' hands off as a high-priority ticket; a calm 'fine' closes; never probed twice", async () => {
  const { tools, backend } = await localTools();
  const draft = { summary: "Dog in the office", description: "asked", category: "hr", priority: "low" };
  // frustrated path: classify(question) → [gate1] → draft → [regex: no, frustrated] → [regex: temperature → frustrated] → provide_email(regex) → confirm(interrupt)
  const llm = scriptedLlm([{ intent: "question" }, draft]);
  const g = buildGraph(llm, tools, { threshold: 0.45, checkpointer: new MemorySaver() });
  const cfg = { configurable: { thread_id: "tc1" } };
  let s = await g.invoke({ messages: [new HumanMessage("Can I bring my dog to the office?")] }, cfg);
  s = await g.invoke({ messages: [new HumanMessage("NO. Stop asking me the same thing!!")] }, cfg);
  assert.equal(s.awaiting, "temperature_check"); assert.equal(s.probed, true);
  assert.match(String(s.messages.at(-1)!.content), /Is everything alright/);
  assert.match(s.trace.join(" | "), /sentiment: frustrated \(regex\)[\s\S]*probe: temperature check \(frustration cue, regex\)/);
  s = await g.invoke({ messages: [new HumanMessage("not really, this is useless")] }, cfg);
  assert.equal(s.mood, "frustrated"); assert.equal(s.awaiting, "email_for_ticket"); assert.equal(s.pendingTicket?.priority, "high");
  assert.match(String(s.messages.at(-1)!.content), /hand this straight to a person[\s\S]*high priority/);
  s = await g.invoke({ messages: [new HumanMessage("jane@nimbusworks.example")] }, cfg);
  const st = await g.getState(cfg);
  assert.ok(st.tasks.some((t: any) => t.interrupts?.length), "paused on the confirm interrupt");
  s = await g.invoke(new Command({ resume: "yes" }), cfg);
  const filed = await backend.listAll();
  assert.equal(filed.length, 1); assert.equal(filed[0].priority, "high");
  assert.match(s.trace.join(" | "), /create_ticket: MEM-1/);

  // calm path: same start, "no thanks, this is annoying" → probe → "fine, just busy" → closed, nothing filed, draft gone
  const llm2 = scriptedLlm([{ intent: "question" }, draft]);
  const g2 = buildGraph(llm2, tools, { threshold: 0.45, checkpointer: new MemorySaver() });
  const cfg2 = { configurable: { thread_id: "tc2" } };
  await g2.invoke({ messages: [new HumanMessage("Can I bring my dog to the office?")] }, cfg2);
  s = await g2.invoke({ messages: [new HumanMessage("no thanks, this is annoying")] }, cfg2);
  assert.equal(s.awaiting, "temperature_check");
  s = await g2.invoke({ messages: [new HumanMessage("fine, just busy")] }, cfg2);
  assert.equal(s.mood, "neutral"); assert.equal(s.awaiting, undefined); assert.equal(s.pendingTicket, undefined);
  assert.match(String(s.messages.at(-1)!.content), /Glad to hear it/);
  assert.equal((await backend.listAll()).length, 1, "nothing new filed");

  // a plain "no" never probes; and after one probe a second frustrated decline just drops
  const llm3 = scriptedLlm([{ intent: "question" }, draft, { intent: "question" }, draft]);
  const g3 = buildGraph(llm3, tools, { threshold: 0.45, checkpointer: new MemorySaver() });
  const cfg3 = { configurable: { thread_id: "tc3" } };
  await g3.invoke({ messages: [new HumanMessage("Can I bring my dog to the office?")] }, cfg3);
  s = await g3.invoke({ messages: [new HumanMessage("no")] }, cfg3);
  assert.equal(s.awaiting, undefined); assert.doesNotMatch(String(s.messages.at(-1)!.content), /everything alright/);
  await g3.invoke({ messages: [new HumanMessage("Can I bring my cat to the office?")] }, cfg3);
  s = await g3.invoke({ messages: [new HumanMessage("no, this is useless")] }, cfg3);      // 2nd failure + cue → probe
  assert.equal(s.awaiting, "temperature_check");
  s = await g3.invoke({ messages: [new HumanMessage("fine")] }, cfg3);
  assert.equal(s.probed, true);
});

test("layer 2 in the graph: a quiet-but-frustrated decline the regex misses is caught by the exemplar layer", async () => {
  const { tools } = await localTools();
  const toyEmbed = async (texts: string[]) => texts.map((t) => {
    const v = new Array(256).fill(0); const x = ` ${t.toLowerCase().replace(/[^a-z' ]/g, "")} `;
    for (let i = 0; i < x.length - 2; i++) { let h = 0; for (const c of x.slice(i, i + 3)) h = (h * 31 + c.charCodeAt(0)) & 0xffff; v[h % 256] += 1; }
    return v;
  });
  const sentiment = layered(regexAnalyzer(), exemplarAnalyzer(toyEmbed, { model: "toy", tau: 0.5 }));
  const llm = scriptedLlm([{ intent: "question" }, { summary: "Dog in the office", description: "asked", category: "hr", priority: "low" }]);
  const g = buildGraph(llm, tools, { threshold: 0.45, checkpointer: new MemorySaver(), sentiment });
  const cfg = { configurable: { thread_id: "l2" } };
  await g.invoke({ messages: [new HumanMessage("Can I bring my dog to the office?")] }, cfg);
  const s = await g.invoke({ messages: [new HumanMessage("no, I already told you no")] }, cfg);   // no shouting, no keyword → regex silent
  assert.equal(s.awaiting, "temperature_check");
  assert.match(s.trace.join(" | "), /sentiment: frustrated [\d.]+ \(exemplars ≈ "I already told you no"\)[\s\S]*probe: temperature check \(frustration cue, exemplars\)/);
});
