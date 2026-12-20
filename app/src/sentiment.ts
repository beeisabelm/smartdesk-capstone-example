// Sentiment for the help desk — three layers, cheapest first, each one only consulted when the previous one is not sure.
//   1. regex      free, exact: shouting, stacked punctuation, "useless", "keep asking" (FRUSTRATION_RE)
//   2. exemplars  cheap, fuzzy: nearest neighbour among ~30 labelled phrases, embedded once with the same embedder the
//                 retriever uses (OPENAI_API_KEY + EMBEDDING_MODEL), cached in data/sentiment-exemplars.json
//   3. comprehend Amazon Comprehend DetectSentiment through the instance's IAM role (no keys in .env). Azure Language
//                 sentiment + opinion mining would be the same 25 lines with a different client (docs/ARCHITECTURE.md §3b).
// The graph calls `analyze()` on at most two turns per conversation (the decline, and the reply to the temperature
// check) — never on every message. Without a key, layer 2 is simply absent and the regex still works.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type Mood = "neutral" | "frustrated";
export interface SentimentResult { mood: Mood; score?: number; layer: "regex" | "exemplars" | "comprehend" | "none"; nearest?: string }
export interface SentimentAnalyzer { analyze(text: string): Promise<SentimentResult> }
export type EmbedFn = (texts: string[]) => Promise<number[][]>;

/** Layer 1. Cues that a message is not a plain "no": insults, repetition complaints, shouting, stacked punctuation. */
export const FRUSTRATION_RE = /useless|ridiculous|pointless|waste|annoying|terrible|awful|stupid|keep asking|stop asking|same (thing|question)|again and again|not helping|!{2,}|\b[A-Z]{4,}\b/;

/** Layer 2's bank. Edit freely — it is the whole "model". Keep both moods balanced and in the register your users write in. */
export const EXEMPLARS: { text: string; mood: Mood }[] = [
  // neutral declines and closes
  { text: "no thanks", mood: "neutral" }, { text: "no, that's fine", mood: "neutral" }, { text: "never mind, I found it", mood: "neutral" },
  { text: "not now, maybe later", mood: "neutral" }, { text: "I'll ask my manager instead", mood: "neutral" }, { text: "all good, just checking", mood: "neutral" },
  { text: "fine, just busy", mood: "neutral" }, { text: "it's okay, I'll figure it out", mood: "neutral" }, { text: "no need for a ticket", mood: "neutral" },
  { text: "forget it, not important", mood: "neutral" }, { text: "thanks anyway", mood: "neutral" }, { text: "yes everything is alright", mood: "neutral" },
  { text: "ok no problem", mood: "neutral" }, { text: "skip it", mood: "neutral" }, { text: "I was just curious", mood: "neutral" },
  // frustrated declines and replies
  { text: "you keep asking me the same thing", mood: "frustrated" }, { text: "this is useless", mood: "frustrated" }, { text: "why can't you just answer the question", mood: "frustrated" },
  { text: "I already told you no", mood: "frustrated" }, { text: "this bot is not helping at all", mood: "frustrated" }, { text: "I don't want a ticket, I want an answer", mood: "frustrated" },
  { text: "not really, nothing works", mood: "frustrated" }, { text: "stop asking for my email", mood: "frustrated" }, { text: "I've asked three times already", mood: "frustrated" },
  { text: "this is a waste of my time", mood: "frustrated" }, { text: "no, and I'm getting annoyed", mood: "frustrated" }, { text: "just get me a person", mood: "frustrated" },
  { text: "it's not alright, you didn't understand me", mood: "frustrated" }, { text: "seriously? again?", mood: "frustrated" }, { text: "I give up", mood: "frustrated" },
];

export const regexAnalyzer = (): SentimentAnalyzer => ({
  async analyze(text) { return FRUSTRATION_RE.test(text) ? { mood: "frustrated", layer: "regex" } : { mood: "neutral", layer: "none" }; },
});

const cosine = (a: number[], b: number[]) => { let d = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return d / (Math.sqrt(na) * Math.sqrt(nb) || 1); };

/**
 * Layer 2. Nearest exemplar by cosine; `frustrated` only when the nearest is frustrated AND the similarity ≥ tau.
 * The bank is embedded once per (model, bank) and cached; a query costs one embedding call (~100 ms, fractions of a cent).
 */
export function exemplarAnalyzer(embed: EmbedFn, opts: { model?: string; cacheFile?: string; tau?: number; bank?: typeof EXEMPLARS } = {}): SentimentAnalyzer {
  const bank = opts.bank ?? EXEMPLARS;
  const tau = opts.tau ?? Number(process.env.SENTIMENT_TAU ?? 0.8);
  const model = opts.model ?? process.env.EMBEDDING_MODEL ?? "text-embedding-3-small";
  const key = createHash("sha1").update(model + JSON.stringify(bank)).digest("hex").slice(0, 12);
  let vectors: Promise<number[][]> | undefined;
  const load = () => (vectors ??= (async () => {
    if (opts.cacheFile && fs.existsSync(opts.cacheFile)) {
      const c = JSON.parse(fs.readFileSync(opts.cacheFile, "utf8")) as { key: string; vectors: number[][] };
      if (c.key === key) return c.vectors;
    }
    const v = await embed(bank.map((e) => e.text));
    if (opts.cacheFile) { fs.mkdirSync(path.dirname(opts.cacheFile), { recursive: true }); fs.writeFileSync(opts.cacheFile, JSON.stringify({ key, model, vectors: v })); }
    return v;
  })());
  return {
    async analyze(text) {
      const [bankVecs, [q]] = await Promise.all([load(), embed([text])]);
      let best = -1, bi = 0;
      bankVecs.forEach((v, i) => { const s = cosine(q, v); if (s > best) { best = s; bi = i; } });
      const nearest = bank[bi];
      const score = Number(best.toFixed(2));
      return { mood: nearest.mood === "frustrated" && best >= tau ? "frustrated" : "neutral", score, layer: "exemplars", nearest: nearest.text };
    },
  };
}

/** Cheapest-first: the first layer that says "frustrated" wins; otherwise the last layer's (most informed) neutral. */
export function layered(...layers: SentimentAnalyzer[]): SentimentAnalyzer {
  return {
    async analyze(text) {
      let last: SentimentResult = { mood: "neutral", layer: "none" };
      for (const l of layers) {
        try { last = await l.analyze(text); } catch (e: any) { last = { ...last, nearest: `(${l.constructor?.name ?? "layer"} failed: ${e?.message ?? e})` }; continue; }
        if (last.mood === "frustrated") return last;
      }
      return last;
    },
  };
}

/** The same embeddings endpoint the retriever uses (kept here so the app has no build-time dependency on mcp-server). */
export function openAiEmbedder(env = process.env): EmbedFn {
  const key = env.OPENAI_API_KEY, model = env.EMBEDDING_MODEL ?? "text-embedding-3-small";
  const base = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  if (!key) throw new Error("exemplar sentiment needs OPENAI_API_KEY for embeddings");
  return async (texts) => {
    const res = await fetch(`${base}/embeddings`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model, input: texts }), signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`embeddings ${model}: HTTP ${res.status}`);
    const j = (await res.json()) as { data: { index: number; embedding: number[] }[] };
    return j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  };
}

/** Layer 3. Amazon Comprehend DetectSentiment. `client` is injectable for tests; by default the SDK finds the instance role. */
export function comprehendAnalyzer(opts: { client?: { send(cmd: any): Promise<any> }; region?: string; negativeTau?: number } = {}): SentimentAnalyzer {
  const negativeTau = opts.negativeTau ?? Number(process.env.SENTIMENT_NEGATIVE_TAU ?? 0.6);
  let client = opts.client;
  return {
    async analyze(text) {
      if (!client) {
        const { ComprehendClient } = await import("@aws-sdk/client-comprehend");
        client = new ComprehendClient({ region: opts.region ?? process.env.AWS_REGION ?? "us-east-1" });
      }
      const { DetectSentimentCommand } = await import("@aws-sdk/client-comprehend");
      const r = await client!.send(new DetectSentimentCommand({ Text: text.slice(0, 5000), LanguageCode: "en" }));
      const neg = r.SentimentScore?.Negative ?? 0;
      const score = Number(neg.toFixed(2));
      return { mood: r.Sentiment === "NEGATIVE" || neg >= negativeTau ? "frustrated" : "neutral", score, layer: "comprehend", nearest: String(r.Sentiment ?? "").toLowerCase() };
    },
  };
}

/**
 * SENTIMENT_LAYERS=regex (default without a key) | regex,exemplars (default with OPENAI_API_KEY) | regex,exemplars,comprehend | none.
 * `comprehend` is opt-in: it needs AWS credentials (an EC2 instance role with ComprehendReadOnly on the box).
 * Returns { analyzer, layers } so the server can log what is active.
 */
export function sentimentFromEnv(env = process.env, dataDir = "./data"): { analyzer: SentimentAnalyzer; layers: string[] } {
  const want = (env.SENTIMENT_LAYERS ?? (env.OPENAI_API_KEY ? "regex,exemplars" : "regex")).split(",").map((s) => s.trim()).filter(Boolean);
  const layers: SentimentAnalyzer[] = [], names: string[] = [];
  if (want.includes("regex")) { layers.push(regexAnalyzer()); names.push("regex"); }
  if (want.includes("exemplars") && env.OPENAI_API_KEY) { layers.push(exemplarAnalyzer(openAiEmbedder(env), { cacheFile: path.resolve(dataDir, "sentiment-exemplars.json") })); names.push("exemplars"); }
  if (want.includes("comprehend")) { layers.push(comprehendAnalyzer({ region: env.AWS_REGION })); names.push("comprehend"); }
  return { analyzer: layered(...layers), layers: names };
}

export const format = (r: SentimentResult) => `sentiment: ${r.mood}${r.score !== undefined ? ` ${r.score}` : ""} (${r.layer}${r.nearest ? ` ≈ "${r.nearest}"` : ""})`;
