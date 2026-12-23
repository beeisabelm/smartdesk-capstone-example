// Dense (embedding) retrieval and hybrid fusion — the second and third retrieval modes beside BM25.
//
//   KB_RETRIEVER=bm25    (default) lexical only — what the week 1 class eval was tuned on
//   KB_RETRIEVER=vector  cosine similarity over OpenAI embeddings of the same chunks
//   KB_RETRIEVER=hybrid  both rank lists fused with Reciprocal Rank Fusion (k=60), no tuning
//
// Embeddings are computed once and cached in `<kbDir>/.index.json` keyed by a hash of each chunk's text, so editing
// one article re-embeds one chunk. The OpenAI embeddings endpoint is called with plain fetch (no SDK) to keep the MCP
// server's dependency list at one package. `embedFn` is injectable so the tests run offline.
//
// Gate 1 (retrieval confidence, app/src/confidence.ts) is still computed from the BM25 signals in every mode — it was
// calibrated on them. Vector/hybrid change the *ranking* the model sees. Calibrating a dense confidence signal is the
// natural next exercise; the eval table (`KB_RETRIEVER=<mode> npm run eval`) is where to start.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { bm25Rank, confidenceFrom, type Chunk, type ConfidenceInputs, type Hit, type Index } from "./knowledgeBase.js";

export type RetrieverMode = "bm25" | "vector" | "hybrid";
export type EmbedFn = (texts: string[]) => Promise<number[][]>;

export interface VectorIndex { model: string; ids: string[]; vectors: Float32Array[]; }

export const DEFAULT_RETRIEVER: RetrieverMode = "bm25";
/** Case-insensitive; anything unknown is the default. */
export function retrieverModeFromEnv(env = process.env): RetrieverMode {
  const m = (env.KB_RETRIEVER ?? DEFAULT_RETRIEVER).trim().toLowerCase();
  return m === "vector" || m === "hybrid" ? m : DEFAULT_RETRIEVER;
}

/** OpenAI embeddings over fetch. Batches of 100; throws with a readable message on HTTP errors. */
export function openAiEmbedder(env = process.env): EmbedFn {
  const key = env.OPENAI_API_KEY;
  const model = env.EMBEDDING_MODEL ?? "text-embedding-3-small";
  const base = (env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  if (!key) throw new Error("KB_RETRIEVER=vector|hybrid needs OPENAI_API_KEY for embeddings");
  return async (texts) => {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100);
      const res = await fetch(`${base}/embeddings`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model, input: batch }) });
      if (!res.ok) throw new Error(`embeddings ${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      const j = (await res.json()) as { data: { index: number; embedding: number[] }[] };
      for (const d of j.data.sort((a, b) => a.index - b.index)) out.push(d.embedding);
    }
    return out;
  };
}

const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const chunkText = (c: Chunk) => `${c.title} › ${c.heading}\n${c.text}`;

/** Build (or refresh) the vector index; only chunks whose text hash is not in the cache are embedded. */
export async function buildVectorIndex(chunks: Chunk[], opts: { cacheFile?: string; embed: EmbedFn; model?: string }): Promise<VectorIndex> {
  const model = opts.model ?? process.env.EMBEDDING_MODEL ?? "text-embedding-3-small";
  let cache: { model: string; entries: Record<string, { h: string; v: number[] }> } = { model, entries: {} };
  if (opts.cacheFile) { try { const j = JSON.parse(await fs.readFile(opts.cacheFile, "utf8")); if (j.model === model) cache = j; } catch { /* no cache yet */ } }
  const missing = chunks.filter((c) => cache.entries[c.id]?.h !== hash(chunkText(c)));
  if (missing.length) {
    const vecs = await opts.embed(missing.map(chunkText));
    missing.forEach((c, i) => { cache.entries[c.id] = { h: hash(chunkText(c)), v: vecs[i] }; });
    if (opts.cacheFile) { await fs.mkdir(path.dirname(opts.cacheFile), { recursive: true }); await fs.writeFile(opts.cacheFile, JSON.stringify(cache)); }
  }
  return { model, ids: chunks.map((c) => c.id), vectors: chunks.map((c) => Float32Array.from(cache.entries[c.id].v)) };
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Dense ranking: every chunk scored by cosine to the query embedding. */
export async function vectorRank(index: Index, vindex: VectorIndex, query: string, embed: EmbedFn): Promise<{ i: number; score: number }[]> {
  const [q] = await embed([query]);
  return vindex.vectors.map((v, i) => ({ i, score: cosine(q, v) })).sort((a, b) => b.score - a.score);
}

/** Reciprocal Rank Fusion of two rank lists: score = Σ 1/(k + rank). k=60 is the standard no-tuning constant. */
export function rrf(lists: { i: number }[][], k = 60): { i: number; score: number }[] {
  const s = new Map<number, number>();
  for (const list of lists) list.forEach((e, rank) => s.set(e.i, (s.get(e.i) ?? 0) + 1 / (k + rank + 1)));
  return [...s.entries()].map(([i, score]) => ({ i, score })).sort((a, b) => b.score - a.score);
}

export function toHits(index: Index, ranked: { i: number; score: number }[], limit: number): Hit[] {
  return ranked.slice(0, Math.max(1, Math.min(10, limit))).map(({ i, score }) => {
    const c = index.chunks[i];
    return { id: c.id, path: c.path, title: c.title, category: c.category, heading: c.heading, score: +score.toFixed(3), snippet: c.text.slice(0, 400) };
  });
}

/** Search in the configured mode. BM25 signals always feed the confidence; the mode decides the ranking. */
export async function searchWith(mode: RetrieverMode, index: Index, query: string, limit: number, dense?: { vindex: VectorIndex; embed: EmbedFn }): Promise<{ hits: Hit[]; confidence: ConfidenceInputs; mode: RetrieverMode }> {
  const { scored, q } = bm25Rank(index, query);
  const confidence = confidenceFrom(scored, q);
  if (mode === DEFAULT_RETRIEVER || !dense) return { hits: toHits(index, scored, limit), confidence, mode: DEFAULT_RETRIEVER };
  let dense_: { i: number; score: number }[];
  try { dense_ = await vectorRank(index, dense.vindex, query, dense.embed); }
  catch (e: any) { console.error(`[helpdesk-mcp-server] embedding the query failed (${e?.message ?? e}) — bm25 for this query`); return { hits: toHits(index, scored, limit), confidence, mode: DEFAULT_RETRIEVER }; }
  if (mode === "vector") return { hits: toHits(index, dense_, limit), confidence, mode };
  return { hits: toHits(index, rrf([scored, dense_.slice(0, 20)]), limit), confidence, mode };
}
