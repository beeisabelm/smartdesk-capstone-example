// Live observability — "how do we watch the logs and the prompt cache while it runs?"
//
// Every web turn becomes one JSON line in data/turns.jsonl: who (session, profile), what the graph decided (the trace
// the UI shows under "Why this answer?"), what retrieval saw (top hit, score, confidence, gate), and what the model cost
// (calls, tokens, cached prompt tokens, latency). Nothing is sampled; nothing leaves the box.
//
//   GET /ops                 → a page that tails the log and shows the aggregates
//   GET /api/ops/summary     → counts per intent/gate, escalation rate, p50/p95 latency, tokens, cache hit ratio
//   GET /api/ops/recent?n=50 → the last n turns
//
// Hosted alternative, zero code: LANGSMITH_TRACING=true + LANGSMITH_API_KEY in .env traces every node, prompt and
// token count to LangSmith. This file is the self-hosted version of the same idea, so the class can see the numbers
// without an account — and so "evaluate the ingestion" (retrieval hits, confidence, mode) and "evaluate the generation"
// (gate 2 verdicts, tokens, latency, errors) are the same table.
import fs from "node:fs";
import path from "node:path";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";

export interface TurnRecord {
  ts: string; sessionId: string; profile?: string; intent?: string; ms: number;
  route?: string; retriever?: string; sentiment?: string; topHit?: string; topScore?: number; confidence?: number; gate1?: string; gate2?: string;
  outcome: "answer" | "escalate" | "interrupt" | "ticket" | "status" | "smalltalk" | "error" | "other";
  llmCalls: number; inputTokens: number; outputTokens: number; cachedTokens: number; llmMs: number; error?: string;
}

/** Collects model usage for one graph turn: attach as `callbacks: [c]` in the invoke config. */
export class UsageCollector extends BaseCallbackHandler {
  name = "smartdesk-usage";
  llmCalls = 0; inputTokens = 0; outputTokens = 0; cachedTokens = 0; llmMs = 0;
  private starts = new Map<string, number>();
  handleLLMStart(_llm: unknown, _prompts: string[], runId: string) { this.starts.set(runId, Date.now()); }
  handleChatModelStart(_llm: unknown, _m: unknown, runId: string) { this.starts.set(runId, Date.now()); }
  handleLLMEnd(output: any, runId: string) {
    this.llmCalls++;
    const t0 = this.starts.get(runId); if (t0) this.llmMs += Date.now() - t0;
    const msg = output?.generations?.[0]?.[0]?.message;
    const u = msg?.usage_metadata ?? {};
    const tu = output?.llmOutput?.tokenUsage ?? {};
    this.inputTokens += u.input_tokens ?? tu.promptTokens ?? 0;
    this.outputTokens += u.output_tokens ?? tu.completionTokens ?? 0;
    // OpenAI prompt caching: prefixes ≥ 1024 tokens are cached automatically; LangChain reports them here.
    this.cachedTokens += u.input_token_details?.cache_read ?? msg?.response_metadata?.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  }
}

/** Parse the per-turn trace lines the graph already produces into columns. */
export function columnsFromTrace(trace: string[]): Partial<TurnRecord> {
  const out: Partial<TurnRecord> = {};
  for (const t of trace) {
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^route: (\w+)/))) out.route = m[1];
    else if ((m = t.match(/^classify: (\w+)/))) out.intent = m[1];
    else if ((m = t.match(/^search_kb: ([^,(]+)\(([\d.]+)\)/))) { out.topHit = m[1].trim(); out.topScore = Number(m[2]); }
    else if ((m = t.match(/^confidence: ([\d.]+)/))) out.confidence = Number(m[1]);
    else if ((m = t.match(/^gate1: (.+)/))) out.gate1 = m[1];
    else if ((m = t.match(/^gate2: (.+)/))) out.gate2 = m[1];
    else if ((m = t.match(/^retriever: (\w+)/))) out.retriever = m[1];
    else if ((m = t.match(/^sentiment: (\w+)(?: ([\d.]+))? \((\w+)/))) out.sentiment = `${m[1]}${m[2] ? " " + m[2] : ""} ${m[3]}`;
  }
  return out;
}

export class TurnLog {
  constructor(private readonly file = process.env.TURN_LOG ?? "./data/turns.jsonl") {}
  append(rec: TurnRecord) {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.appendFileSync(this.file, JSON.stringify(rec) + "\n"); }
    catch (e: any) { console.error(`[ops] cannot write ${this.file}: ${e?.message ?? e}`); }
  }
  recent(n = 50): TurnRecord[] {
    try { const lines = fs.readFileSync(this.file, "utf8").trim().split("\n"); return lines.slice(-n).map((l) => JSON.parse(l)).reverse(); }
    catch { return []; }
  }
  summary() {
    const all = this.recent(100000);
    const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
    const count = (k: keyof TurnRecord) => { const c: Record<string, number> = {}; for (const r of all) { const v = String(r[k] ?? "—"); c[v] = (c[v] ?? 0) + 1; } return c; };
    const ms = all.map((r) => r.ms); const llmMs = all.map((r) => r.llmMs);
    const inTok = all.reduce((a, r) => a + r.inputTokens, 0), cached = all.reduce((a, r) => a + r.cachedTokens, 0);
    return {
      turns: all.length, sessions: new Set(all.map((r) => r.sessionId)).size,
      byIntent: count("intent"), byOutcome: count("outcome"), byProfile: count("profile"), byRetriever: count("retriever"),
      escalationRate: all.length ? +(all.filter((r) => r.outcome === "escalate" || r.outcome === "interrupt" || r.outcome === "ticket").length / all.length).toFixed(2) : 0,
      gate1: count("gate1"), gate2: count("gate2"), errors: all.filter((r) => r.error).length,
      latencyMs: { p50: pct(ms, 0.5), p95: pct(ms, 0.95) }, llmMs: { p50: pct(llmMs, 0.5), p95: pct(llmMs, 0.95) },
      tokens: { input: inTok, output: all.reduce((a, r) => a + r.outputTokens, 0), cachedInput: cached, cacheHitRatio: inTok ? +(cached / inTok).toFixed(2) : 0, llmCalls: all.reduce((a, r) => a + r.llmCalls, 0) },
      confidence: { p50: pct(all.map((r) => r.confidence ?? 0).filter((x) => x > 0), 0.5) },
    };
  }
}
