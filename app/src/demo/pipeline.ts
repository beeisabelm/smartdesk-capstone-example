// Durable pipeline demo — "one agent failed mid-loop; how do I avoid redoing the others?"
//
// A Creative-Studio-shaped pipeline as a LangGraph StateGraph: strategist → (copywriter ∥ designer) → critic.
// With a checkpointer, LangGraph saves the state after every step AND the results of the nodes that finished in a
// step where a sibling failed ("pending writes"). So when the designer throws:
//   A. resume — invoke(null, sameThread) runs ONLY the designer and what follows; strategist and copywriter are not
//      re-executed (their results come from the checkpoint). This is durable execution; nothing to code.
//   B. retry  — addNode(…, { retryPolicy }) retries the flaky node in place, so the run heals without a second call.
//
// No model calls: the "specialists" are deterministic stand-ins (≈300 ms each), so the demo is free and the log is the
// same every time. Swap their bodies for real model/tool calls and the graph, the checkpointer and both recovery paths
// stay exactly as they are.
//
//   npm run demo:pipeline                       → runs A then B on the terminal
//   GET /api/pipeline/run?mode=resume|retry     → same thing as JSON (page: /pipeline, served by app/src/server.ts)
import { StateGraph, Annotation, MemorySaver, START, END, type BaseCheckpointSaver } from "@langchain/langgraph";
import { randomUUID } from "node:crypto";

export interface StepEvent { step: string; status: "ran" | "cached" | "failed" | "retried"; ms?: number; detail?: string }
export interface PipelineRun { thread: string; attempt: number; events: StepEvent[]; result?: Record<string, string>; error?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STEPS = ["strategist", "copywriter", "designer", "critic"] as const;

const S = Annotation.Root({
  brief: Annotation<string>,
  strategy: Annotation<string>,
  copy: Annotation<string>,
  visuals: Annotation<string>,
  verdict: Annotation<string>,
});

/** Build the graph. The designer fails `failTimes` times per thread, then succeeds. */
export function buildPipeline(saver: BaseCheckpointSaver, opts: { failTimes?: number; retry?: boolean } = {}) {
  const failTimes = opts.failTimes ?? 1;
  const attempts = new Map<string, number>();
  let log: StepEvent[] = [];
  let thread = "";

  const timed = async <T>(step: string, fn: () => Promise<T>): Promise<T> => { const t0 = Date.now(); const out = await fn(); log.push({ step, status: "ran", ms: Date.now() - t0 }); return out; };

  const graph = new StateGraph(S)
    .addNode("strategist", (s) => timed("strategist", async () => { await sleep(300); return { strategy: `Strategy for "${s.brief}": first-time buyers; warm, plain tone.` }; }))
    .addNode("copywriter", (s) => timed("copywriter", async () => { await sleep(300); return { copy: `3 captions from: ${s.strategy.slice(0, 40)}…` }; }))
    .addNode("designer", async (s) => {
      await sleep(300);
      const n = (attempts.get(thread) ?? 0) + 1; attempts.set(thread, n);
      if (n <= failTimes) { log.push({ step: "designer", status: "failed", detail: `attempt ${n}: image API timed out (simulated)` }); throw new Error(`designer: image API timed out (attempt ${n})`); }
      log.push({ step: "designer", status: n > 1 ? "retried" : "ran", ms: 300, detail: n > 1 ? `attempt ${n} succeeded` : undefined });
      return { visuals: `2 visuals for: ${s.strategy.slice(0, 40)}…` };
    }, opts.retry ? { retryPolicy: { maxAttempts: 3, initialInterval: 200, backoffFactor: 2 } } : undefined)
    .addNode("critic", (s) => timed("critic", async () => { await sleep(300); return { verdict: `APPROVED — copy ok (${s.copy.length} chars), visuals ok (${s.visuals.length} chars)` }; }))
    .addEdge(START, "strategist")
    .addEdge("strategist", "copywriter").addEdge("strategist", "designer")   // fan-out: two specialists in parallel
    .addEdge("copywriter", "critic").addEdge("designer", "critic")           // join
    .addEdge("critic", END)
    .compile({ checkpointer: saver });

  /** First call on a thread starts the pipeline; a later call on the same thread resumes it (input = null). */
  async function run(threadId: string, brief = "Launch the Nimbus Works spring campaign"): Promise<PipelineRun> {
    thread = threadId; log = [];
    const config = { configurable: { thread_id: threadId } };
    const prior = await graph.getState(config);
    const attempt = (attempts.get(threadId) ?? 0) + 1;
    const started = prior.values && Object.keys(prior.values).length > 0;
    try {
      const result = await graph.invoke(started ? null : { brief }, config);
      return { thread: threadId, attempt, events: withCached(), result: result as Record<string, string> };
    } catch (e: any) {
      return { thread: threadId, attempt, events: withCached(), error: e?.message ?? String(e) };
    }
    function withCached(): StepEvent[] {
      const ran = new Set(log.map((x) => x.step));
      const out: StepEvent[] = [];
      for (const s of STEPS) {
        const mine = log.filter((x) => x.step === s);
        if (mine.length) out.push(...mine);
        else if (started && (s === "strategist" || s === "copywriter")) out.push({ step: s, status: "cached", detail: "not re-executed — result replayed from the checkpoint" });
      }
      void ran;
      return out;
    }
  }
  return { run, graph };
}

export async function demo(mode: "resume" | "retry", saver: BaseCheckpointSaver = new MemorySaver()): Promise<PipelineRun[]> {
  const thread = `demo-${randomUUID().slice(0, 8)}`;
  if (mode === "retry") return [await buildPipeline(saver, { failTimes: 1, retry: true }).run(thread)];
  const p = buildPipeline(saver, { failTimes: 1 });
  return [await p.run(thread), await p.run(thread)];
}

export function formatRun(r: PipelineRun): string {
  const lines = [`attempt ${r.attempt} on thread ${r.thread}`];
  for (const e of r.events) {
    const mark = e.status === "ran" ? "✓" : e.status === "cached" ? "✓ (cached)" : e.status === "retried" ? "✓ (retried)" : "✗";
    lines.push(`  ${e.step.padEnd(11)} ${mark}${e.ms !== undefined ? ` ${e.ms} ms` : ""}${e.detail ? ` — ${e.detail}` : ""}`);
  }
  lines.push(r.error ? `  → run failed: ${r.error}` : `  → ${r.result?.verdict}`);
  return lines.join("\n");
}

if (process.argv[1] && /pipeline\.(ts|js)$/.test(process.argv[1])) {
  (async () => {
    console.log("A. Resume — the designer fails once; the second call on the same thread runs only the designer and the critic.\n");
    for (const r of await demo("resume")) console.log(formatRun(r) + "\n");
    console.log("B. Retry policy — the designer fails once; the node retries in place, one call.\n");
    for (const r of await demo("retry")) console.log(formatRun(r) + "\n");
  })();
}
