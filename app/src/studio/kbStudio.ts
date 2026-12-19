// KB Studio — the Creative-Studio shape (Pattern B pipeline with a critic loop and a human gate) inside SmartDesk.
//
// The gap it closes: a ticket the help desk answered by hand is an article the knowledge base is missing.
//   gap finder  → tickets the team has replied to whose summary the KB cannot answer (data only, no model)
//   writer      → drafts an article in the KB's front-matter format from the ticket + the team's reply (model)
//   critic      → structured verdict APPROVED | NEEDS_REVISION with scores; the loop re-runs the writer ≤ 2 times.
//                 The verdict is parsed in code, never free text — the #6 rubric's "quality gate" row.
//   approve     → interrupt(): a human sees the draft and the verdict and says yes/no (same HITL as filing a ticket)
//   publish     → writes kb/<category>/<slug>.md and asks the MCP server to reload, so the next question is answered
//
// Durable: every node is checkpointed, so a failed writer call resumes where it stopped (see demo/pipeline.ts).
// Cost: 2–3 model calls per article (writer, critic, one optional revision). Everything else is code.
//
//   npm run studio -- <profile> [ticketId]        CLI (prints candidates; with a ticket id, drafts and asks for approval)
//   GET  /studio                                   page (served by app/src/server.ts)
//   POST /api/studio/find   { profile }            → candidates
//   POST /api/studio/draft  { profile, ticketId }  → draft + verdict, parked on the approval interrupt (thread id returned)
//   POST /api/studio/decide { thread, decision }   → published path, or cancelled
import { Annotation, END, START, StateGraph, interrupt, MemorySaver, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import type { Tools, Ticket } from "../tools.js";
import type { Profile } from "../profile.js";
import { computeConfidence, thresholdFromEnv } from "../confidence.js";

export interface Candidate { ticket: Ticket; confidence: number; topHit?: string }
export interface Draft { title: string; category: string; tags: string[]; body: string }
export interface Verdict { status: "APPROVED" | "NEEDS_REVISION"; accuracy: number; clarity: number; format: number; notes: string }

const S = Annotation.Root({
  ticketId: Annotation<string>,
  ticket: Annotation<Ticket | undefined>,
  existing: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),   // article titles already in the KB
  draft: Annotation<Draft | undefined>,
  verdict: Annotation<Verdict | undefined>,
  revisions: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  decision: Annotation<string | undefined>,
  publishedPath: Annotation<string | undefined>,
  trace: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});
type St = typeof S.State;

const DraftOut = z.object({
  title: z.string().describe("Short article title, like the existing ones"),
  category: z.string().describe("One of the knowledge-base categories"),
  tags: z.array(z.string()).describe("5-10 lowercase search tags and synonyms"),
  body: z.string().describe("Markdown body: a one-line intro, then 2-4 '## ' sections; answer the question directly; no greeting, no disclaimer"),
});
const VerdictOut = z.object({
  status: z.enum(["APPROVED", "NEEDS_REVISION"]),
  accuracy: z.number().min(1).max(10).describe("Does it say only what the ticket and the team's reply support?"),
  clarity: z.number().min(1).max(10),
  format: z.number().min(1).max(10).describe("Intro line + '## ' sections, no filler"),
  notes: z.string().describe("One or two sentences; if NEEDS_REVISION, what exactly to change"),
});

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "article";

/** Tickets the team has answered (lastComment) whose summary the KB cannot answer (gate-1 confidence below τ). */
export async function findGaps(tools: Tools, profile: Profile): Promise<Candidate[]> {
  const tau = profile.threshold ?? thresholdFromEnv();
  const all = await tools.listAllTickets();
  const out: Candidate[] = [];
  for (const t of all) {
    if (!t.lastComment) continue;
    const r = await tools.searchKb(t.summary, 1);
    const confidence = computeConfidence(r.confidence);
    if (confidence < tau) out.push({ ticket: t, confidence, topHit: r.hits[0]?.title });
  }
  return out;
}

export function buildStudio(llm: BaseChatModel, tools: Tools, profile: Profile, opts: { checkpointer?: BaseCheckpointSaver; maxRevisions?: number } = {}) {
  const maxRevisions = opts.maxRevisions ?? 2;
  const sys = `You maintain the ${profile.name} knowledge base for ${profile.orgName} (${profile.domain}). Articles are short markdown files with YAML front matter; categories: ${profile.categories.join(", ")}.`;

  const g = new StateGraph(S)
    .addNode("load", async (s) => {
      const ticket = await tools.getTicket(s.ticketId);
      if (!ticket) throw new Error(`No ticket ${s.ticketId}`);
      const cats = await tools.listCategories();
      return { ticket, existing: cats.flatMap((c) => c.articles), trace: [`load: ${ticket.id} "${ticket.summary}"${ticket.lastComment ? " (team replied)" : ""}`] };
    })
    .addNode("writer", async (s) => {
      const t = s.ticket!;
      const out = await llm.withStructuredOutput(DraftOut, { name: "write_article" }).invoke([
        new SystemMessage(sys),
        new HumanMessage(`Write a knowledge-base article that would have answered this ticket, using ONLY what the ticket and the team's reply say. If the reply does not give the facts, write the article around the process (who to contact, what to include), not invented numbers.\n\nTicket ${t.id} (${t.category}): ${t.summary}\nTeam's reply: ${t.lastComment ?? "(none)"}\nExisting article titles (do not duplicate): ${s.existing.join("; ")}${s.verdict ? `\n\nPrevious draft was rejected by the critic: ${s.verdict.notes}\nPrevious draft:\n${s.draft?.body}` : ""}`),
      ]);
      const category = profile.categories.includes(out.category) ? out.category : t.category;
      return { draft: { ...out, category }, trace: [`writer: "${out.title}" (${category}, ${out.body.length} chars)${s.verdict ? ` — revision ${s.revisions}` : ""}`] };
    })
    .addNode("critic", async (s) => {
      const t = s.ticket!, d = s.draft!;
      const v = await llm.withStructuredOutput(VerdictOut, { name: "critic_verdict" }).invoke([
        new SystemMessage(`${sys} You are the critic. Approve only an article that is accurate to the source, clear, and in the house format. Be strict about invented facts.`),
        new HumanMessage(`Source ticket: ${t.summary}\nTeam's reply: ${t.lastComment ?? "(none)"}\n\nDraft title: ${d.title}\nCategory: ${d.category}\nTags: ${d.tags.join(", ")}\n\n${d.body}`),
      ]);
      // The loop decision is made from the parsed field, never from the prose.
      const revisions = v.status === "NEEDS_REVISION" ? s.revisions + 1 : s.revisions;
      return { verdict: v, revisions, trace: [`critic: ${v.status} (accuracy ${v.accuracy}, clarity ${v.clarity}, format ${v.format}) — ${v.notes}`] };
    })
    .addNode("approve", (s) => {
      const d = s.draft!, v = s.verdict!;
      const decision = interrupt({ kind: "approve_article", draft: d, verdict: v, revisions: s.revisions, question: `Publish "${d.title}" to ${profile.name}/${d.category}? Critic: ${v.status} (${v.accuracy}/${v.clarity}/${v.format}). yes/no` }) as string;
      return { decision: String(decision).trim().toLowerCase(), trace: [`approve: ${decision}`] };
    })
    .addNode("publish", async (s) => {
      const d = s.draft!;
      const rel = path.join(d.category, `${slugify(d.title)}.md`);
      const file = path.join(profile.kbDir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const front = `---\ntitle: ${d.title}\ncategory: ${d.category}\ntags: [${d.tags.join(", ")}]\nupdated: ${new Date().toISOString().slice(0, 10)}\nsource: ${s.ticket!.id}\n---\n`;
      fs.writeFileSync(file, `${front}# ${d.title}\n\n${d.body.trim()}\n`);
      const r = await tools.reloadKb();
      return { publishedPath: rel.replace(/\\/g, "/"), trace: [`publish: ${rel} — KB reloaded (${r.articles} articles, ${r.chunks} chunks)`] };
    })
    .addNode("cancel", () => ({ trace: ["cancel: nothing written"] }))
    .addEdge(START, "load").addEdge("load", "writer").addEdge("writer", "critic")
    .addConditionalEdges("critic", (s) => (s.verdict!.status === "APPROVED" || s.revisions >= maxRevisions ? "approve" : "writer"))
    .addConditionalEdges("approve", (s) => (/^y/.test(s.decision ?? "") ? "publish" : "cancel"))
    .addEdge("publish", END).addEdge("cancel", END);
  return g.compile({ checkpointer: opts.checkpointer ?? new MemorySaver() });
}

/** What the page and the CLI show after each step. */
export function studioView(state: any, thread: string) {
  const pending = state.__interrupt__?.[0]?.value ?? state.tasks?.find((t: any) => t.interrupts?.length)?.interrupts?.[0]?.value;
  const v = state.values ?? state;
  return { thread, ticket: v.ticket, draft: v.draft, verdict: v.verdict, revisions: v.revisions ?? 0, publishedPath: v.publishedPath, decision: v.decision, trace: v.trace ?? [], awaitingApproval: !!pending, interrupt: pending };
}
