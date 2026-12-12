import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, chunkMarkdown, loadChunks, search, getArticle, listCategories } from "../src/knowledgeBase.js";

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
