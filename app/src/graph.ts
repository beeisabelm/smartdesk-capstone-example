// The agent graph (docs/ARCHITECTURE.md §3). Hand-built StateGraph so every gate is an edge a reviewer can see.
// Nodes: route (pick the profile) → classify → answer | escalate (draft + collect email) → confirm (interrupt → create_ticket) | status | smalltalk.
// One profile = one knowledge base + one ticket backend (its own MCP server). With several profiles the `route` node
// searches every knowledge base first (no model call) and only asks the model when retrieval is inconclusive.
// Lines marked TODO(student) are where a submission should make its own choices (prompts, schemas, retries).
import { Annotation, END, START, StateGraph, interrupt, MemorySaver, messagesStateReducer, type BaseCheckpointSaver } from "@langchain/langgraph";
import { profile as defaultProfile, type Profile } from "./profile.js";
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { z } from "zod";
import type { Tools, Hit } from "./tools.js";
import { computeConfidence, thresholdFromEnv } from "./confidence.js";
import { FRUSTRATION_RE, regexAnalyzer, format as fmtSentiment, type SentimentAnalyzer } from "./sentiment.js";

export const Intent = z.enum(["question", "ticket_status", "greeting", "out_of_scope", "provide_email", "confirm_yes", "confirm_no", "temperature_reply"]);
export type Intent = z.infer<typeof Intent>;

// Ticket draft schema, per profile (the category enum is the profile's). OpenAI's strict structured-output mode rejects
// .optional() (every field must be present); .nullable() is the portable form.
export const pendingTicketSchema = (categories: string[]) => z.object({
  summary: z.string().max(120),
  description: z.string(),
  category: z.enum(categories as [string, ...string[]]),
  priority: z.enum(["low", "medium", "high", "critical"]).nullable(),
});
export const PendingTicket = pendingTicketSchema(defaultProfile.categories);
export type PendingTicket = z.infer<typeof PendingTicket>;

export const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({ reducer: messagesStateReducer, default: () => [] }),
  intent: Annotation<Intent | undefined>(),
  email: Annotation<string | undefined>(),
  pendingTicket: Annotation<PendingTicket | undefined>(),
  retrieved: Annotation<Hit[]>({ reducer: (_a, b) => b, default: () => [] }),
  confidence: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  sufficient: Annotation<boolean | undefined>(),
  awaiting: Annotation<"email_for_ticket" | "email_for_status" | "temperature_check" | undefined>(),
  probed: Annotation<boolean | undefined>(),   // the temperature check has been asked once in this conversation (never twice)
  mood: Annotation<"neutral" | "frustrated" | undefined>(),
  trace: Annotation<string[]>({ reducer: (a, b) => a.concat(b), default: () => [] }), // audit log per turn
  profile: Annotation<string | undefined>(),   // which profile answered (set by `route`, or pinned by the caller)
  pinned: Annotation<boolean | undefined>(),   // caller pinned the profile (/use <name>): the router keeps it
});
type S = typeof AgentState.State;

const lastHuman = (s: S) => [...s.messages].reverse().find((m) => m._getType() === "human")?.content?.toString() ?? "";
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// A ticket id as any backend writes it: "#42" (GitHub), "LOCAL-7" (file), "DB-3" (sqlite), "MEM-1" (memory).
export const TICKET_ID_RE = /#\d+|\b[A-Z]{2,8}-\d+\b/i;
const DECLINE_RE = /^\s*(no|nope|nah|n|cancel|never\s?mind|forget it|skip|stop|don'?t|do not|no (ticket|thanks|thank you|need))\b/i;

export type ProfileSet = { profiles: Profile[]; toolsByProfile: Record<string, Tools> };

export function buildGraph(llm: BaseChatModel, toolsOrSet: Tools | ProfileSet, opts: { threshold?: number; searchLimit?: number; routeThreshold?: number; checkpointer?: BaseCheckpointSaver; sentiment?: SentimentAnalyzer } = {}) {
  const sentiment = opts.sentiment ?? regexAnalyzer();   // layer 1 only unless the caller wires more (server: sentimentFromEnv)
  const threshold = opts.threshold ?? thresholdFromEnv();
  const searchLimit = opts.searchLimit ?? Number(process.env.SEARCH_LIMIT ?? 3);
  const routeThreshold = opts.routeThreshold ?? Number(process.env.ROUTE_THRESHOLD ?? 0.35);
  // Backward compatible: a bare Tools object means one profile (the default one), no routing.
  const set: ProfileSet = "searchKb" in toolsOrSet ? { profiles: [defaultProfile], toolsByProfile: { [defaultProfile.name]: toolsOrSet } } : toolsOrSet;
  const byName = Object.fromEntries(set.profiles.map((p) => [p.name, p]));
  const multi = set.profiles.length > 1;
  const P = (s: S): Profile => byName[s.profile ?? set.profiles[0].name] ?? set.profiles[0];
  const T = (s: S): Tools => set.toolsByProfile[P(s).name];
  const ticketSchemas = Object.fromEntries(set.profiles.map((p) => [p.name, pendingTicketSchema(p.categories)]));
  /** Footer that makes the answering profile visible in every reply when more than one profile is loaded. */
  const signed = (s: S, text: string) => multi ? `${text}\n\n_— ${P(s).assistantName} · profile: ${P(s).name}_` : text;

  // ---- route: which profile should handle this turn? --------------------------------------------
  const RouteOut = z.object({ profile: z.enum(set.profiles.map((p) => p.name) as [string, ...string[]]), reason: z.string() });
  async function route(s: S): Promise<Partial<S>> {
    const current = s.profile ?? set.profiles[0].name;
    if (!multi) return { profile: current };
    if (s.pinned) return { profile: current, trace: [`route: ${current} (pinned)`] };
    // Mid-flow turns (email, yes/no, status follow-up) stay where they are: the ticket draft lives in that profile.
    const text = lastHuman(s);
    // A bare ticket id ("LOCAL-16") is the answer to "which one?" — it belongs to the desk that listed it.
    const shortFollowUp = text.trim().split(/\s+/).length <= 4 && (EMAIL_RE.test(text) || TICKET_ID_RE.test(text));
    if (s.awaiting || s.pendingTicket || /^\s*(y|yes|no|n|ok|sure)\b/i.test(text) || shortFollowUp) return { profile: current, trace: [`route: ${current} (continuing)`] };
    // 1. Retrieval vote — one search per knowledge base, no model call.
    const votes = await Promise.all(set.profiles.map(async (p) => { try { const r = await set.toolsByProfile[p.name].searchKb(text, 2); return { name: p.name, conf: computeConfidence(r.confidence), raw: r.confidence.topScore }; } catch { return { name: p.name, conf: 0, raw: 0 }; } }));
    votes.sort((a, b) => b.conf - a.conf || b.raw - a.raw);
    const scores = votes.map((v) => `${v.name} ${v.conf.toFixed(2)}/${v.raw.toFixed(1)}`).join(", ");
    const [best, second] = votes;
    // Decisive only when the best KB clears the gate and the runner-up either misses it or scores under half as much
    // ("reset my password": 12 vs 0 → nimbus). A broad corpus (the 13 Copilot agents) matches a little of everything, so
    // small margins ("sick days": 9 vs 5) are not trusted — the model breaks those ties, with the scores as a hint.
    const clear = !second || second.conf < routeThreshold || best.raw >= 2 * Math.max(second.raw, 0.01);
    if (best.conf >= routeThreshold && clear) return { profile: best.name, trace: [`route: ${best.name} (retrieval: ${scores})`] };
    // 2. Inconclusive (no KB matches, or two match equally) — ask the model to pick by scope; keep the current one on failure.
    try {
      const out = (await llm.withStructuredOutput(RouteOut, { name: "route" }).invoke([
        new SystemMessage(`Pick which assistant should handle the user's latest message. Options:\n${set.profiles.map((p) => `- ${p.name}: ${p.routeHint ?? p.scope}`).join("\n")}\nThe conversation is currently with "${current}". Keyword-search scores per knowledge base (confidence/raw): ${scores} — a hint, not a verdict: prefer the assistant whose job it is to answer this kind of question for this user (e.g. an employee asking about their own leave wants the company help desk, not a sales playbook). If the message is a greeting, thanks, or about none of them, answer "${current}".`),
        ...s.messages.slice(-4),
      ])) as z.infer<typeof RouteOut>;
      const chosen = byName[out?.profile] ? out.profile : current; // never trust an answer that is not a loaded profile
      return { profile: chosen, trace: [`route: ${chosen} (model${chosen !== out?.profile ? ", invalid answer ignored" : ""}; retrieval inconclusive: ${scores})`] };
    } catch (e: any) {
      return { profile: current, trace: [`route: ${current} (model unavailable; retrieval inconclusive: ${scores})`] };
    }
  }

  // ---- classify ------------------------------------------------------------------------------
  const ClassifyOut = z.object({ intent: Intent, email: z.string().nullable().describe("Email address if the user stated one, else null") });
  async function classify(s: S): Promise<Partial<S>> {
    const text = lastHuman(s);
    // Cheap deterministic paths first (no model call): bare email, yes/no while a ticket is pending.
    const em = text.match(EMAIL_RE)?.[0];
    if (em && text.trim().split(/\s+/).length <= 4) return { intent: "provide_email", email: em.toLowerCase(), trace: [`classify: provide_email (regex)`] };
    // Answer to the temperature check: anything that reads as "no / not really / <frustration cue>" is frustrated, the rest neutral.
    // (A long message or a real question at this point falls through to the model and drops the parked draft.)
    if (s.awaiting === "temperature_check" && (text.trim().split(/\s+/).length <= 8 || FRUSTRATION_RE.test(text))) {
      const r = await sentiment.analyze(text);
      const mood = r.mood === "frustrated" || /^\s*(no|nope|not really|it'?s not|nothing is)\b/i.test(text) ? "frustrated" : "neutral";
      return { intent: "temperature_reply", mood, trace: [`classify: temperature_reply → ${mood}`, fmtSentiment(r)] };
    }
    // "no" / "never mind" / "no ticket" while we are waiting for an email: the user is withdrawing, not answering a question.
    if (s.awaiting && DECLINE_RE.test(text)) return { intent: "confirm_no", trace: ["classify: confirm_no (regex, withdrawing)"] };
    // TODO(student): tune this prompt; consider few-shot examples from docs/EVALUATION.md.
    let out: z.infer<typeof ClassifyOut>;
    try { out = (await llm.withStructuredOutput(ClassifyOut, { name: "classify" }).invoke([
      new SystemMessage(`You route messages for ${P(s).assistantName}, the ${P(s).domain} for ${P(s).orgName}. Intents: question (anything a ${P(s).audience} might ask ${P(s).team} about ${P(s).scope} or about working at ${P(s).orgName} — policies, benefits, equipment, access, pets at work, parking, dress code — EVEN IF you doubt the knowledge base covers it; unknown questions become tickets, that is not your call), ticket_status (asks about an existing ${P(s).ticketNoun}), greeting (hello/thanks/small talk), out_of_scope (clearly unrelated to work at ${P(s).orgName}: weather, sports, recipes, personal advice, homework), provide_email (the message is mainly an email address), confirm_yes / confirm_no (answering a yes/no confirmation). When unsure between question and out_of_scope, choose question. If an email address appears anywhere, extract it.`),
      ...s.messages.slice(-6),
    ])) as z.infer<typeof ClassifyOut>; } catch (e: any) {
      // F.2: the model is down after the SDK's own retries — degrade to a keyword router rather than crash.
      const t = text.toLowerCase();
      const intent: Intent = /ticket|status|update/.test(t) ? "ticket_status" : /^(hi|hello|hey|thanks)/.test(t) ? "greeting" : "question";
      return { intent, trace: [`classify: model unavailable (${e?.message ?? e}) → keyword fallback ${intent}`] };
    }
    // A fresh question or status request while an email is pending abandons the old draft — it must not resurface on a later "yes".
    const drop = s.awaiting && (out.intent === "question" || out.intent === "ticket_status" || out.intent === "out_of_scope") ? { awaiting: undefined, pendingTicket: undefined } : {};
    return { ...drop, intent: out.intent, email: out.email?.toLowerCase() || s.email, trace: [`classify: ${out.intent}${s.awaiting && "awaiting" in drop ? " (pending draft dropped)" : ""}`] };
  }

  // ---- answer (gate 1: retrieval confidence; gate 2: model self-check) ----------------------
  const AnswerOut = z.object({ answer: z.string(), sufficient: z.boolean().describe("true only if the context fully answers the question"), source: z.string().describe("title of the article used, or empty") });
  async function answer(s: S): Promise<Partial<S>> {
    const q = lastHuman(s);
    const { hits, confidence: ci, mode } = await T(s).searchKb(q, searchLimit);
    const confidence = computeConfidence(ci);
    const tau = opts.threshold ?? P(s).threshold ?? threshold; // per-profile gate when the profile sets one
    const trace = [`search_kb: ${hits.map((h) => `${h.id}(${h.score})`).join(", ") || "no hits"}`, `retriever: ${mode ?? "bm25"}`, `confidence: ${confidence} (τ=${tau})`];
    if (confidence < tau) return { retrieved: hits, confidence, sufficient: false, trace: [...trace, "gate1: escalate"] };
    const context = hits.map((h, i) => `[${i + 1}] ${h.title} › ${h.heading || "intro"}\n${h.snippet}`).join("\n\n");
    // TODO(student): decide whether to fetch the full article for the top hit (get_article) when snippets are short.
    let out: z.infer<typeof AnswerOut>;
    try { out = (await llm.withStructuredOutput(AnswerOut, { name: "answer" }).invoke([
      new SystemMessage(`You are ${P(s).assistantName}, the ${P(s).domain} assistant for ${P(s).orgName}. Answer ONLY from the context. Quote numbers exactly. If the context does not cover the specific question (e.g. it covers sick leave but the user asks about paternity leave), set sufficient=false and leave answer empty. Be concise and friendly.`),
      new HumanMessage(`Question: ${q}\n\nContext:\n${context}`),
    ])) as z.infer<typeof AnswerOut>; } catch (e: any) {
      // F.2: model unavailable → hand the employee the best article link instead of an error page.
      return { retrieved: hits, confidence, sufficient: true, trace: [...trace, `answer: model unavailable (${e?.message ?? e}) → article fallback`], messages: [new AIMessage(`I'm having trouble reaching my language model right now. The most relevant article is **${hits[0].title}** (${hits[0].path}) — please try again in a minute.`)] };
    }
    if (!out.sufficient) return { retrieved: hits, confidence, sufficient: false, trace: [...trace, "gate2: model says insufficient → escalate"] };
    return { retrieved: hits, confidence, sufficient: true, trace: [...trace, "gate2: sufficient"], messages: [new AIMessage(signed(s, `${out.answer}\n\n_Source: ${out.source || hits[0].title}_`))] };
  }

  // ---- escalate: build the ticket draft (checkpointed) and collect the email ---------------------
  async function escalate(s: S): Promise<Partial<S>> {
    // TODO(student): consider asking for priority explicitly for HR issues.
    const draft: PendingTicket = s.pendingTicket ?? (await llm.withStructuredOutput(ticketSchemas[P(s).name], { name: "draft_ticket" }).invoke([
      new SystemMessage(`Draft a ${P(s).ticketNoun} for ${P(s).team} from this conversation. summary: one line ≤120 chars. description: what the ${P(s).audience} asked or reported, in their words, plus what the assistant already tried. category: one of ${P(s).categories.join(", ")}. priority: infer (low/medium/high/critical) or null.`),
      ...s.messages.slice(-8),
    ])) as PendingTicket;
    if (!s.email) {
      return { pendingTicket: draft, awaiting: "email_for_ticket", trace: ["escalate: need email"], messages: [new AIMessage(signed(s, `I don't have that in my ${P(s).name} knowledge base, so I can file a ${draft.category.toUpperCase()} ${P(s).ticketNoun} for you with ${P(s).team}. ${P(s).emailPrompt}`))] };
    }
    return { pendingTicket: draft, awaiting: undefined, trace: ["escalate: draft ready"] };
  }

  // ---- confirm: human-in-the-loop pause, then create ----------------------------------------------
  // Kept separate from `escalate` on purpose: the checkpoint taken before interrupt() already holds the
  // draft, so resuming re-runs only this node and never re-calls the model. (First version had both in one
  // node; on resume it regenerated the draft — the kind of bug the eval and tests exist to catch.)
  async function confirm(s: S): Promise<Partial<S>> {
    const draft = s.pendingTicket!;
    const decision = interrupt({ kind: "confirm_ticket", email: s.email, ticket: draft, question: `Here's the ${P(s).ticketNoun} I'll create:\n  • Title: ${draft.summary}\n  • Category: ${draft.category.toUpperCase()}${draft.priority ? `\n  • Priority: ${draft.priority}` : ""}\n  • Email: ${s.email}\n  • Description: ${draft.description}\nShall I go ahead? (yes/no)` }) as string;
    if (!/^\s*(y|yes|ok|sure|go ahead|please)\b/i.test(decision)) {
      return { pendingTicket: undefined, trace: ["confirm: no"], messages: [new AIMessage("Okay — nothing was filed. Tell me if you'd like to change anything or try again.")] };
    }
    try {
      const t = await T(s).createTicket({ ...draft, priority: draft.priority ?? undefined, email: s.email! });
      return { pendingTicket: undefined, trace: [`create_ticket: ${t.id}`], messages: [new AIMessage(signed(s, `Done! Ticket ${t.id} has been created: ${t.url}\nYou can ask me for updates any time.`))] };
    } catch (e: any) {
      // OPS-2: never crash; give the employee what they need to proceed without us.
      return { trace: [`create_ticket failed: ${e.kind ?? "unknown"}`], messages: [new AIMessage(`I couldn't reach the ticketing system (${e.message}). Here's your summary to email to ${P(s).team}:\n  • ${draft.summary}\n  • ${draft.description}`)] };
    }
  }

  // ---- status ---------------------------------------------------------------------------------
  async function status(s: S): Promise<Partial<S>> {
    if (!s.email) return { awaiting: "email_for_status", trace: ["status: need email"], messages: [new AIMessage(`Sure — ${P(s).emailPrompt} I'll look up your ${P(s).ticketNoun}s.`)] };
    try {
      // C.2: if the employee named a ticket id, show that one in detail.
      const id = lastHuman(s).match(TICKET_ID_RE)?.[0];
      if (id) {
        const t = await T(s).getTicket(id.toUpperCase());
        if (!t) return { trace: [`get_ticket: ${id} not found`], messages: [new AIMessage(`I couldn't find ticket ${id}. Say "my tickets" to see the list.`)] };
        return { awaiting: undefined, trace: [`get_ticket: ${t.id}`], messages: [new AIMessage(`${t.id} ${t.summary} — ${t.state === "open" ? "Open / in progress" : "Closed"} (${t.category.toUpperCase()}${t.priority ? `, ${t.priority}` : ""}, opened ${t.createdAt.slice(0, 10)})${t.lastComment ? `\nHelp desk: "${t.lastComment}"` : "\nNo comments from the help desk yet."}`)] };
      }
      const ts = await T(s).listTickets(s.email);
      if (!ts.length) return { trace: ["list_tickets: 0"], messages: [new AIMessage(`I couldn't find any tickets for ${s.email}. Want me to file one?`)] };
      const lines = ts.map((t) => `  • ${t.id} ${t.summary} — ${t.state === "open" ? "Open / in progress" : "Closed"}${t.lastComment ? `\n    Help desk: "${t.lastComment}"` : ""}`);
      return { awaiting: undefined, trace: [`list_tickets: ${ts.length}`], messages: [new AIMessage(`${ts.length === 1 ? "I found one ticket" : `I found ${ts.length} tickets`}:\n${lines.join("\n")}\n${ts.length > 1 ? "Which one would you like details on? (say the ticket id)" : "Anything else?"}`)] };
    } catch (e: any) {
      return { trace: [`list_tickets failed: ${e.kind ?? "unknown"}`], messages: [new AIMessage(`I couldn't reach the ticketing system right now (${e.message}). Please try again in a few minutes.`)] };
    }
  }

  async function smalltalk(s: S): Promise<Partial<S>> {
    const cats = await T(s).listCategories();
    const msg = s.intent === "out_of_scope"
      ? `I can only help with ${P(s).scope} (categories: ${cats.map((c) => c.category).join(", ")}). What can I help you with there?`
      : `Hi! I'm ${P(s).assistantName}. Ask me about ${cats.map((c) => c.category).join(", ")} — or ask for the status of a ${P(s).ticketNoun}.`;
    return { trace: [`smalltalk: ${s.intent}`], messages: [new AIMessage(signed(s, multi ? `${msg} (Loaded profiles: ${set.profiles.map((p) => p.name).join(", ")} — I route by question; say "/use <profile>" to pin one.)` : msg))] };
  }

  // ---- withdraw: the user declined while we were waiting for an email — drop the draft, no ticket ----------------
  async function withdraw(s: S): Promise<Partial<S>> {
    const what = s.awaiting === "email_for_status" ? "the status lookup" : `the ${P(s).ticketNoun}`;
    // Temperature check — asked at most once per conversation, and only on evidence: a frustration cue in the decline,
    // or this is already the second time we failed to answer. A plain "no" gets a plain "no problem".
    const failures = s.trace.filter((t) => /gate1: escalate|gate2: model says insufficient/.test(t)).length;
    const r = await sentiment.analyze(lastHuman(s));
    const evidence = r.mood === "frustrated" ? `frustration cue, ${r.layer}` : failures >= 2 ? `${failures} unanswered questions` : null;
    if (evidence && !s.probed && s.pendingTicket) {
      return { awaiting: "temperature_check", probed: true, trace: [fmtSentiment(r), `withdraw: ${what} parked`, `probe: temperature check (${evidence})`],
        messages: [new AIMessage(signed(s, `No problem, I'll drop ${what}. Is everything alright — did I miss what you were actually after?`))] };
    }
    return { pendingTicket: undefined, awaiting: undefined, trace: [fmtSentiment(r), `withdraw: ${what} dropped${evidence && s.probed ? " (already probed once — not asking again)" : ""}`], messages: [new AIMessage(signed(s, `No problem — I won't file ${what}. Ask me anything else whenever you like.`))] };
  }

  // ---- temperature: what the user said to "is everything alright?" ------------------------------------------------
  // neutral → close cleanly, nothing filed. frustrated → hand off to a person: the parked draft becomes a high-priority
  // ticket for the team, with the email we already have (or one question for it) — never back to "shall I file a ticket?".
  async function temperature(s: S): Promise<Partial<S>> {
    if (s.mood !== "frustrated" || !s.pendingTicket) {
      return { pendingTicket: undefined, awaiting: undefined, trace: ["temperature: neutral → closed"], messages: [new AIMessage(signed(s, `Glad to hear it. Ask me anything else whenever you like.`))] };
    }
    const draft: PendingTicket = { ...s.pendingTicket, priority: "high", description: `${s.pendingTicket.description}

The ${P(s).audience} was frustrated after the assistant could not answer; they asked for a person. Please reply directly.` };
    if (!s.email) {
      return { pendingTicket: draft, awaiting: "email_for_ticket", trace: ["temperature: frustrated → handoff, need email"], messages: [new AIMessage(signed(s, `I'm sorry about that. I'll hand this straight to a person on ${P(s).team} as high priority. ${P(s).emailPrompt}`))] };
    }
    return { pendingTicket: draft, awaiting: undefined, trace: ["temperature: frustrated → handoff"], messages: [new AIMessage(signed(s, `I'm sorry about that. I'll hand this straight to a person on ${P(s).team} as high priority.`))] };
  }

  // After an email arrives, continue whatever was pending — tracked in state, not inferred from message text.
  function afterEmail(s: S): "escalate" | "status" | "smalltalk" {
    if (s.awaiting === "email_for_ticket" || s.pendingTicket) return "escalate";
    if (s.awaiting === "email_for_status") return "status";
    return "smalltalk";
  }

  const g = new StateGraph(AgentState)
    .addNode("route", route)
    .addNode("classify", classify)
    .addNode("answer", answer)
    .addNode("withdraw", withdraw)
    .addNode("temperature", temperature)
    .addNode("escalate", escalate)
    .addNode("confirm", confirm)
    .addNode("status", status)
    .addNode("smalltalk", smalltalk)
    .addEdge(START, "route")
    .addEdge("route", "classify")
    .addConditionalEdges("classify", (s: S) => {
      switch (s.intent) {
        case "question": return "answer";
        case "ticket_status": return "status";
        case "provide_email": return afterEmail(s);
        case "confirm_no": return s.awaiting || s.pendingTicket ? "withdraw" : "smalltalk";
        case "temperature_reply": return "temperature";
        case "confirm_yes": return s.pendingTicket ? "escalate" : "smalltalk";
        default: return "smalltalk";
      }
    }, { answer: "answer", status: "status", escalate: "escalate", smalltalk: "smalltalk", withdraw: "withdraw", temperature: "temperature" })
    .addConditionalEdges("answer", (s: S) => (s.sufficient ? END : "escalate"), { [END]: END, escalate: "escalate" })
    .addConditionalEdges("escalate", (s: S) => (s.email && s.pendingTicket ? "confirm" : END), { confirm: "confirm", [END]: END })
    .addEdge("confirm", END)
    .addEdge("status", END)
    .addEdge("smalltalk", END)
    .addEdge("withdraw", END)
    .addConditionalEdges("temperature", (s: S) => (s.mood === "frustrated" && s.email && s.pendingTicket ? "confirm" : END), { confirm: "confirm", [END]: END });

  // The checkpointer is where conversations live. MemorySaver = this process only; pass a SqliteSaver (CHECKPOINT_DB,
  // see app/src/checkpointer.ts) and the same thread id survives a restart — ADR-0005 step 1, no other change.
  return g.compile({ checkpointer: opts.checkpointer ?? new MemorySaver() });
}
