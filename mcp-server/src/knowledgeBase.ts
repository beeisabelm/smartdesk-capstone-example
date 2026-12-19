// Knowledge base loader and sparse (BM25-style) search.
// Articles are markdown files with YAML front matter, chunked by "## " heading.
// Pure functions, no I/O beyond loading — unit-tested offline.
import { promises as fs } from "node:fs";
import path from "node:path";

export interface Chunk {
  id: string;          // "<relpath>#<heading-slug>"
  path: string;        // relative path inside KB_DIR, e.g. "it/vpn-setup.md"
  title: string;
  category: string;
  tags: string[];
  heading: string;     // "" for the intro chunk
  text: string;
}

export interface Hit {
  id: string;
  path: string;
  title: string;
  category: string;
  heading: string;
  score: number;
  snippet: string;
}

/** Signals the agent uses to compute confidence (ADR-0003). */
export interface ConfidenceInputs {
  topScore: number;
  secondScore: number;
  titleMatch: boolean;
  hits: number;
  queryTerms: number;
}

export interface Index {
  chunks: Chunk[];
  df: Map<string, number>;
  avgdl: number;
  docTokens: string[][];
  titleTokens: Set<string>[];
  tagTokens: Set<string>[];
}

const STOP = new Set(["the","a","an","to","of","in","on","for","and","or","is","are","do","i","my","me","how","what","can","it","at","we","be","with","by","from","this","that","get","have","has","does","will","our","your","when","where","who","why","which","there","here","us","am","if","any","some","there","about","been","was","were","as","so","up","out","into","not","no","yes","please","thanks"]);

/** Lower-case, split on non-alphanumerics, drop stop words, crude singularisation ("options" → "option"). */
export function tokenize(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t));
}

function parseFrontmatter(md: string): { meta: Record<string, string>; body: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: md };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: md.slice(m[0].length) };
}

function parseTags(v: string | undefined): string[] {
  if (!v) return [];
  return v.replace(/^\[|\]$/g, "").split(",").map((t) => t.trim()).filter(Boolean);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Split a markdown body into chunks at "## " headings; the text before the first heading is the intro chunk. */
export function chunkMarkdown(rel: string, title: string, category: string, tags: string[], body: string): Chunk[] {
  const lines = body.split(/\r?\n/).filter((l) => !/^# /.test(l));
  const chunks: Chunk[] = [];
  let heading = "";
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join("\n").trim();
    if (text) chunks.push({ id: `${rel}#${slug(heading) || "intro"}`, path: rel, title, category, tags, heading, text });
    buf = [];
  };
  for (const l of lines) {
    const h = l.match(/^## (.*)/);
    if (h) { flush(); heading = h[1].trim(); } else buf.push(l);
  }
  flush();
  return chunks;
}

export async function loadChunks(kbDir: string): Promise<Chunk[]> {
  const out: Chunk[] = [];
  async function walk(dir: string) {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && e.name.endsWith(".md") && e.name.toLowerCase() !== "readme.md") {
        const rel = path.relative(kbDir, p).split(path.sep).join("/");
        const { meta, body } = parseFrontmatter(await fs.readFile(p, "utf8"));
        // Front matter is optional. GitHub Copilot agent files (*.agent.md) carry `name` + `description` instead of
        // `title`/`category`/`tags`: use the name as both title and category, and index the description with the intro.
        const stem = e.name.replace(/\.agent\.md$|\.md$/i, "");
        const title = meta.title ?? meta.name ?? stem;
        const category = meta.category ?? (rel.includes("/") ? rel.split("/")[0] : (meta.name ?? stem).toLowerCase());
        const text = meta.description && !meta.title ? `${meta.description}\n\n${body}` : body;
        out.push(...chunkMarkdown(rel, title, category, parseTags(meta.tags), text));
      }
    }
  }
  await walk(kbDir);
  return out;
}

export function buildIndex(chunks: Chunk[]): Index {
  const docTokens = chunks.map((c) => tokenize(`${c.heading} ${c.text}`));
  const df = new Map<string, number>();
  for (const toks of docTokens) for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
  const avgdl = docTokens.reduce((a, t) => a + t.length, 0) / Math.max(1, docTokens.length);
  return {
    chunks, df, avgdl, docTokens,
    titleTokens: chunks.map((c) => new Set(tokenize(c.title))),
    tagTokens: chunks.map((c) => new Set(c.tags.flatMap(tokenize))),
  };
}

/** BM25 (k1=1.5, b=0.75) with title (+1.5 per matching term) and tag (+1.5) boosts — tags are curated synonyms, so they weigh as much as the title. */
export function search(index: Index, query: string, limit = 3): { hits: Hit[]; confidence: ConfidenceInputs } {
  const { scored, q } = bm25Rank(index, query);
  const top = scored.slice(0, Math.max(1, Math.min(10, limit)));
  const hits: Hit[] = top.map(({ i, score }) => {
    const c = index.chunks[i];
    return { id: c.id, path: c.path, title: c.title, category: c.category, heading: c.heading, score: +score.toFixed(3), snippet: c.text.slice(0, 400) };
  });
  return { hits, confidence: confidenceFrom(scored, q) };
}

/** The gate-1 signals, from the BM25 rank list (used by every retrieval mode; see vectorIndex.ts). */
export function confidenceFrom(scored: { score: number; titleMatch: boolean }[], q: string[]): ConfidenceInputs {
  return {
    topScore: scored[0]?.score ?? 0,
    secondScore: scored[1]?.score ?? 0,
    titleMatch: scored[0]?.titleMatch ?? false,
    hits: scored.length,
    queryTerms: q.length,
  };
}

/** Every chunk with a BM25 score > 0, best first. */
export function bm25Rank(index: Index, query: string): { scored: { i: number; score: number; titleMatch: boolean }[]; q: string[] } {
  const q = tokenize(query);
  const N = index.chunks.length;
  const scored: { i: number; score: number; titleMatch: boolean }[] = [];
  for (let i = 0; i < N; i++) {
    const toks = index.docTokens[i];
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0, titleMatch = false;
    for (const t of q) {
      const n = index.df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      const f = tf.get(t) ?? 0;
      if (f) score += idf * (f * 2.5) / (f + 1.5 * (0.25 + 0.75 * toks.length / index.avgdl));
      if (index.titleTokens[i].has(t)) { score += 1.5; titleMatch = true; }
      if (index.tagTokens[i].has(t)) score += 1.5;
    }
    if (score > 0) scored.push({ i, score, titleMatch });
  }
  scored.sort((a, b) => b.score - a.score);
  return { scored, q };
}

export function getArticle(index: Index, rel: string): { title: string; category: string; text: string } | null {
  const cs = index.chunks.filter((c) => c.path === rel);
  if (!cs.length) return null;
  return { title: cs[0].title, category: cs[0].category, text: cs.map((c) => (c.heading ? `## ${c.heading}\n${c.text}` : c.text)).join("\n\n") };
}

export function listCategories(index: Index): { category: string; articles: string[] }[] {
  const m = new Map<string, Set<string>>();
  for (const c of index.chunks) { if (!m.has(c.category)) m.set(c.category, new Set()); m.get(c.category)!.add(c.title); }
  return [...m.entries()].map(([category, s]) => ({ category, articles: [...s].sort() })).sort((a, b) => a.category.localeCompare(b.category));
}
