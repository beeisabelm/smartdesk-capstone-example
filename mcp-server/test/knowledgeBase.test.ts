import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, chunkMarkdown, loadChunks, search, getArticle, listCategories, tokenize } from "../src/knowledgeBase.js";

const KB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kb");

test("chunkMarkdown splits on ## headings and keeps metadata", () => {
  const cs = chunkMarkdown("it/x.md", "X", "it", ["a"], "intro text\n\n## One\nbody one\n\n## Two\nbody two");
  assert.equal(cs.length, 3);
  assert.deepEqual(cs.map((c) => c.heading), ["", "One", "Two"]);
  assert.equal(cs[1].id, "it/x.md#one");
  assert.equal(cs[2].category, "it");
});

test("KB loads ≥15 articles across the four categories with deliberate gaps absent", async () => {
  const chunks = await loadChunks(KB);
  const index = buildIndex(chunks);
  const cats = listCategories(index);
  assert.deepEqual(cats.map((c) => c.category).sort(), ["hr", "it", "onboarding", "payroll"]);
  assert.ok(cats.reduce((a, c) => a + c.articles.length, 0) >= 15);
  assert.ok(!chunks.some((c) => /gym|parking|visa sponsorship/i.test(c.text)), "deliberate gaps must stay out of the KB");
});

test("search ranks the expected article top-3 for the answerable eval items", async () => {
  const index = buildIndex(await loadChunks(KB));
  const cases: [string, string][] = [
    ["How do I reset my password?", "it/password-reset.md"],
    ["I forgot my login and I'm locked out", "it/password-reset.md"],
    ["How do I connect to the VPN from home?", "it/vpn-setup.md"],
    ["How many sick days do I get a year?", "hr/leave-policy.md"],
    ["When is payday?", "payroll/pay-schedule.md"],
    ["When do I get my laptop?", "onboarding/equipment.md"],
    ["How do I claim back a taxi I paid for?", "hr/reimbursements.md"],
    ["Can a visitor get on the wifi?", "it/guest-wifi.md"],
  ];
  let hit3 = 0;
  for (const [q, p] of cases) if (search(index, q, 3).hits.some((h) => h.path === p)) hit3++;
  assert.ok(hit3 >= 7, `hit@3 ${hit3}/${cases.length}`);
});

test("search on a deliberate gap returns low scores; limit is clamped", async () => {
  const index = buildIndex(await loadChunks(KB));
  const gap = search(index, "Is there parking at the Austin office?", 50);
  assert.ok(gap.hits.length <= 10);
  const good = search(index, "How do I reset my password?", 3);
  assert.ok(good.confidence.topScore > gap.confidence.topScore * 1.5, `good ${good.confidence.topScore} vs gap ${gap.confidence.topScore}`);
});

test("getArticle returns the whole article; unknown path → null", async () => {
  const index = buildIndex(await loadChunks(KB));
  assert.match(getArticle(index, "it/vpn-setup.md")!.text, /Common errors/);
  assert.equal(getArticle(index, "nope.md"), null);
});

// ---- retrieval modes (offline: a deterministic fake embedder) -------------------------------------------------------
import { buildVectorIndex, rrf, searchWith, cosine } from "../src/vectorIndex.js";
import { tmpdir } from "node:os";
import { promises as fsp } from "node:fs";

/** Bag-of-words hashed into 64 dims — enough to make "sick days" and "leave" land near the leave article. */
const fakeEmbed = async (texts: string[]) => texts.map((t) => {
  const v = new Array(64).fill(0);
  for (const w of tokenize(t)) { let h = 0; for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0; v[h % 64] += 1; }
  return v;
});

test("rrf fuses two rank lists and rewards agreement", () => {
  const fused = rrf([[{ i: 1 }, { i: 2 }, { i: 3 }], [{ i: 2 }, { i: 9 }]]);
  assert.equal(fused[0].i, 2);                       // in both lists
  assert.ok(fused.find((x) => x.i === 9));           // vector-only hit still present
});

test("vector index caches embeddings and only re-embeds changed chunks", async () => {
  const chunks = await loadChunks(KB);
  const file = path.join(await fsp.mkdtemp(path.join(tmpdir(), "kb-")), ".index.json");
  let calls = 0; const counting = async (t: string[]) => { calls += t.length; return fakeEmbed(t); };
  await buildVectorIndex(chunks, { embed: counting, cacheFile: file, model: "fake" });
  assert.equal(calls, chunks.length);
  await buildVectorIndex(chunks, { embed: counting, cacheFile: file, model: "fake" });
  assert.equal(calls, chunks.length);                // second build: all cached
});

test("searchWith: bm25, vector and hybrid all find the leave article for the sick-days question; confidence is the BM25 signal in every mode", async () => {
  const chunks = await loadChunks(KB); const index = buildIndex(chunks);
  const vindex = await buildVectorIndex(chunks, { embed: fakeEmbed, model: "fake" });
  const q = "How many sick days do I get?";
  const b = await searchWith("bm25", index, q, 3);
  const v = await searchWith("vector", index, q, 3, { vindex, embed: fakeEmbed });
  const h = await searchWith("hybrid", index, q, 3, { vindex, embed: fakeEmbed });
  assert.equal(b.hits[0].path, "hr/leave-policy.md");
  assert.equal(h.hits[0].path, "hr/leave-policy.md");                               // fusion keeps the agreed answer on top
  assert.ok(v.hits.some((x) => x.path === "hr/leave-policy.md"), "vector top-3");   // a toy embedder; the real one is measured by the eval
  assert.deepEqual(v.confidence, b.confidence);
  assert.equal(h.mode, "hybrid");
  assert.ok(cosine([1, 0], [1, 0]) > 0.99);
});
