// The agent graph (docs/ARCHITECTURE.md §3). Hand-built StateGraph so every gate is an edge a reviewer can see.
// Nodes: classify → answer | escalate (draft + collect email) → confirm (interrupt → create_ticket) | status | smalltalk.
// Lines marked TODO(student) are where a submission should make its own choices (prompts, schemas, retries).
import { Annotation, END, START, StateGraph, interrupt, MemorySaver, messagesStateReducer } from "@langchain/langgraph";
import { profile } from "./profile.js";
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { z } from "zod";
import type { Tools, Hit } from "./tools.js";
import { computeConfidence, thresholdFromEnv } from "./confidence.js";

export const Intent = z.enum(["question", "ticket_status", "greeting", "out_of_scope", "provide_email", "confirm_yes", "confirm_no"]);
export type Intent = z.infer<typeof Intent>;

export const PendingTicket = z.object({
  summary: z.string().max(120),
  description: z.string(),
  category: z.enum(profile.categories as [string, ...string[]]),
  priority: z.enum(["low", "medium", "high", "critical"]).optional(),
});
export type PendingTicket = z.infer<typeof PendingTicket>;

export const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  intent: Annotation<Intent | undefined>(),
  email: Annotation<string | undefined>(),
  pendingTicket: Annotation<PendingTicket | undefined>(),
  retrieved: Annotation<Hit[]>({ reducer: (_a, b) => b, default: () => [] }),
  confidence: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  sufficient: Annotation<boolean | undefined>(),
  awaiting: Annotation<"email_for_ticket" | "email_for_status" | undefined>(),
  trace: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }), // audit log per turn
});
type S = typeof AgentState.State;

const lastHuman = (s: S) => [...s.messages].reverse().find((m) => m._getType() === "human")?.content?.toString() ?? "";
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

export function buildGraph(llm: BaseChatModel, tools: Tools, opts: { threshold?: number; searchLimit?: number } = {}) {
  const threshold = opts.threshold ?? thresholdFromEnv();
  const searchLimit = opts.searchLimit ?? Number(process.env.SEARCH_LIMIT ?? 3);

  // ---- classify ------------------------------------------------------------------------------
  const ClassifyOut = z.object({ intent: Intent, email: z.string().optional().describe("Email address if the user stated one") });
  async function classify(s: S): Promise<Partial<S>> {
    const text = lastHuman(s);
    // Cheap deterministic paths first (no model call): bare email, yes/no while a ticket is pending.
    const em = text.match(EMAIL_RE)?.[0];
    if (em && text.trim().split(/\s+/).length <= 4) return { intent: "provide_email", email: em.toLowerCase(), trace: [`classify: provide_email (regex)`] };
    // TODO(student): tune this prompt; consider few-shot examples from docs/EVALUATION.md.
    let out: z.infer<typeof ClassifyOut>;
    try { out = (await llm.withStructuredOutput(ClassifyOut, { name: "classify" }).invoke([
      new SystemMessage(`You route messages for ${profile.assistantName}, the ${profile.domain} for ${profile.orgName}. Intents: question (a question within scope: ${profile.scope}), ticket_status (asks about an existing ticket), greeting (hello/thanks/small talk), out_of_scope (unrelated: weather, sports, personal advice), provide_email (the message is mainly an email address), confirm_yes / confirm_no (answering a yes/no confirmation). If an email address appears anywhere, extract it.`),
      ...s.messages.slice(-6),
    ])) as z.infer<typeof ClassifyOut>; } catch (e: any) {
      // F.2: the model is down after the SDK's own retries — degrade to a keyword router rather than crash.
      const t = text.toLowerCase();
      const intent: Intent = /ticket|status|update/.test(t) ? "ticket_status" : /^(hi|hello|hey|thanks)/.test(t) ? "greeting" : "question";
      return { intent, trace: [`classify: model unavailable (${e?.message ?? e}) → keyword fallback ${intent}`] };
    }
    return { intent: out.intent, email: out.email?.toLowerCase() ?? s.email, trace: [`classify: ${out.intent}`] };
  }

  // ---- answer (gate 1: retrieval confidence; gate 2: model self-check) ----------------------
  const AnswerOut = z.object({ answer: z.string(), sufficient: z.boolean().describe("true only if the context fully answers the question"), source: z.string().describe("title of the article used, or empty") });
  async function answer(s: S): Promise<Partial<S>> {
    const q = lastHuman(s);
    const { hits, confidence: ci } = await tools.searchKb(q, searchLimit);
    const confidence = computeConfidence(ci);
    const trace = [`search_kb: ${hits.map((h) => `${h.id}(${h.score})`).join(", ") || "no hits"}`, `confidence: ${confidence} (τ=${threshold})`];
    if (confidence < threshold) return { retrieved: hits, confidence, sufficient: false, trace: [...trace, "gate1: escalate"] };
    const context = hits.map((h, i) => `[${i + 1}] ${h.title} › ${h.heading || "intro"}\n${h.snippet}`).join("\n\n");
    // TODO(student): decide whether to fetch the full article for the top hit (get_article) when snippets are short.
    let out: z.infer<typeof AnswerOut>;
    try { out = (await llm.withStructuredOutput(AnswerOut, { name: "answer" }).invoke([
      new SystemMessage(`You are ${profile.assistantName}, the ${profile.domain} assistant for ${profile.orgName}. Answer ONLY from the context. Quote numbers exactly. If the context does not cover the specific question (e.g. it covers sick leave but the user asks about paternity leave), set sufficient=false and leave answer empty. Be concise and friendly.`),
      new HumanMessage(`Question: ${q}\n\nContext:\n${context}`),
    ])) as z.infer<typeof AnswerOut>; } catch (e: any) {
      // F.2: model unavailable → hand the employee the best article link instead of an error page.
      return { retrieved: hits, confidence, sufficient: true, trace: [...trace, `answer: model unavailable (${e?.message ?? e}) → article fallback`], messages: [new AIMessage(`I'm having trouble reaching my language model right now. The most relevant article is **${hits[0].title}** (${hits[0].path}) — please try again in a minute.`)] };
    }
    if (!out.sufficient) return { retrieved: hits, confidence, sufficient: false, trace: [...trace, "gate2: model says insufficient → escalate"] };
    return { retrieved: hits, confidence, sufficient: true, trace: [...trace, "gate2: sufficient"], messages: [new AIMessage(`${out.answer}\n\n_Source: ${out.source || hits[0].title}_`)] };
  }

  // ---- escalate: build the ticket draft (checkpointed) and collect the email ---------------------
  async function escalate(s: S): Promise<Partial<S>> {
    // TODO(student): consider asking for priority explicitly for HR issues.
    const draft: PendingTicket = s.pendingTicket ?? (await llm.withStructuredOutput(PendingTicket, { name: "draft_ticket" }).invoke([
      new SystemMessage(`Draft a ${profile.ticketNoun} for ${profile.team} from this conversation. summary: one line ≤120 chars. description: what the ${profile.audience} asked or reported, in their words, plus what the assistant already tried. category: one of ${profile.categories.join(", ")}. priority: infer (low/medium/high/critical) or omit.`),
      ...s.messages.slice(-8),
    ])) as PendingTicket;
    if (!s.email) {
      return { pendingTicket: draft, awaiting: "email_for_ticket", trace: ["escalate: need email"], messages: [new AIMessage(`I don't have that in my knowledge base, so I can file a ${draft.category} ${profile.ticketNoun} for you with ${profile.team}. ${profile.emailPrompt}`)] };
    }
    return { pendingTicket: draft, awaiting: undefined, trace: ["escalate: draft ready"] };
  }

  // ---- confirm: human-in-the-loop pause, then create ----------------------------------------------
  // Kept separate from `escalate` on purpose: the checkpoint taken before interrupt() already holds the
  // draft, so resuming re-runs only this node and never re-calls the model. (First version had both in one
  // node; on resume it regenerated the draft — the kind of bug the eval and tests exist to catch.)
  async function confirm(s: S): Promise<Partial<S>> {
    const draft = s.pendingTicket!;
    const decision = interrupt({ kind: "confirm_ticket", email: s.email, ticket: draft, question: `Here's the ${profile.ticketNoun} I'll create:\n  • Title: ${draft.summary}\n  • Category: ${draft.category.toUpperCase()}${draft.priority ? `\n  • Priority: ${draft.priority}` : ""}\n  • Email: ${s.email}\n  • Description: ${draft.description}\nShall I go ahead? (yes/no)` }) as string;
    if (!/^\s*(y|yes|ok|sure|go ahead|please)\b/i.test(decision)) {
      return { pendingTicket: undefined, trace: ["confirm: no"], messages: [new AIMessage("Okay — nothing was filed. Tell me if you'd like to change anything or try again.")] };
    }
    try {
      const t = await tools.createTicket({ ...draft, email: s.email! });
      return { pendingTicket: undefined, trace: [`create_ticket: ${t.id}`], messages: [new AIMessage(`Done! Ticket ${t.id} has been created: ${t.url}\nYou can ask me for updates any time.`)] };
    } catch (e: any) {
      // OPS-2: never crash; give the employee what they need to proceed without us.
      return { trace: [`create_ticket failed: ${e.kind ?? "unknown"}`], messages: [new AIMessage(`I couldn't reach the ticketing system (${e.message}). Here's your summary to email to helpdesk@nimbusworks.example:\n  • ${draft.summary}\n  • ${draft.description}`)] };
    }
  }

  // ---- status ---------------------------------------------------------------------------------
  async function status(s: S): Promise<Partial<S>> {
    if (!s.email) return { awaiting: "email_for_status", trace: ["status: need email"], messages: [new AIMessage(`Sure — ${profile.emailPrompt} I'll look up your ${profile.ticketNoun}s.`)] };
    try {
      // C.2: if the employee named a ticket id, show that one in detail.
      const id = lastHuman(s).match(/#\d+|MEM-\d+/i)?.[0];
      if (id) {
        const t = await tools.getTicket(id.toUpperCase().replace(/^#/, "#"));
        if (!t) return { trace: [`get_ticket: ${id} not found`], messages: [new AIMessage(`I couldn't find ticket ${id}. Say "my tickets" to see the list.`)] };
        return { awaiting: undefined, trace: [`get_ticket: ${t.id}`], messages: [new AIMessage(`${t.id} ${t.summary} — ${t.state === "open" ? "Open / in progress" : "Closed"} (${t.category.toUpperCase()}${t.priority ? `, ${t.priority}` : ""}, opened ${t.createdAt.slice(0, 10)})${t.lastComment ? `\nHelp desk: "${t.lastComment}"` : "\nNo comments from the help desk yet."}`)] };
      }
      const ts = await tools.listTickets(s.email);
      if (!ts.length) return { trace: ["list_tickets: 0"], messages: [new AIMessage(`I couldn't find any tickets for ${s.email}. Want me to file one?`)] };
      const lines = ts.map((t) => `  • ${t.id} ${t.summary} — ${t.state === "open" ? "Open / in progress" : "Closed"}${t.lastComment ? `\n    Help desk: "${t.lastComment}"` : ""}`);
      return { awaiting: undefined, trace: [`list_tickets: ${ts.length}`], messages: [new AIMessage(`${ts.length === 1 ? "I found one ticket" : `I found ${ts.length} tickets`}:\n${lines.join("\n")}\n${ts.length > 1 ? "Which one would you like details on? (say the ticket id)" : "Anything else?"}`)] };
    } catch (e: any) {
      return { trace: [`list_tickets failed: ${e.kind ?? "unknown"}`], messages: [new AIMessage(`I couldn't reach the ticketing system right now (${e.message}). Please try again in a few minutes.`)] };
    }
  }

  async function smalltalk(s: S): Promise<Partial<S>> {
    const cats = await tools.listCategories();
    const msg = s.intent === "out_of_scope"
      ? `I can only help with ${profile.scope} (categories: ${cats.map((c) => c.category).join(", ")}). What can I help you with there?`
      : `Hi! I'm ${profile.assistantName}. Ask me about ${cats.map((c) => c.category).join(", ")} — or ask for the status of a ${profile.ticketNoun}.`;
    return { trace: [`smalltalk: ${s.intent}`], messages: [new AIMessage(msg)] };
  }

  // After an email arrives, continue whatever was pending — tracked in state, not inferred from message text.
  function afterEmail(s: S): "escalate" | "status" | "smalltalk" {
    if (s.awaiting === "email_for_ticket" || s.pendingTicket) return "escalate";
    if (s.awaiting === "email_for_status") return "status";
    return "smalltalk";
  }

  const g = new StateGraph(AgentState)
    .addNode("classify", classify)
    .addNode("answer", answer)
    .addNode("escalate", escalate)
    .addNode("confirm", confirm)
    .addNode("status", status)
    .addNode("smalltalk", smalltalk)
    .addEdge(START, "classify")
    .addConditionalEdges("classify", (s: S) => {
      switch (s.intent) {
        case "question": return "answer";
        case "ticket_status": return "status";
        case "provide_email": return afterEmail(s);
        case "confirm_yes": case "confirm_no": return s.pendingTicket ? "escalate" : "smalltalk";
        default: return "smalltalk";
      }
    }, { answer: "answer", status: "status", escalate: "escalate", smalltalk: "smalltalk" })
    .addConditionalEdges("answer", (s: S) => (s.sufficient ? END : "escalate"), { [END]: END, escalate: "escalate" })
    .addConditionalEdges("escalate", (s: S) => (s.email && s.pendingTicket ? "confirm" : END), { confirm: "confirm", [END]: END })
    .addEdge("confirm", END)
    .addEdge("status", END)
    .addEdge("smalltalk", END);

  // TODO(student): swap MemorySaver for a persistent checkpointer (ADR-0005 step 1).
  return g.compile({ checkpointer: new MemorySaver() });
}
