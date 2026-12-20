import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EXEMPLARS, exemplarAnalyzer, comprehendAnalyzer, layered, regexAnalyzer, format } from "../src/sentiment.js";

// A deterministic toy embedder: bag of character trigrams → fixed-size vector. Good enough for nearest-neighbour on short phrases.
const toyEmbed = async (texts: string[]) => texts.map((t) => {
  const v = new Array(256).fill(0); const s = ` ${t.toLowerCase().replace(/[^a-z' ]/g, "")} `;
  for (let i = 0; i < s.length - 2; i++) { let h = 0; for (const c of s.slice(i, i + 3)) h = (h * 31 + c.charCodeAt(0)) & 0xffff; v[h % 256] += 1; }
  return v;
});

test("exemplar layer: nearest labelled phrase decides, with a similarity floor; cached once per bank", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sent-")); const cacheFile = path.join(dir, "ex.json");
  let calls = 0; const counting = async (t: string[]) => { calls += t.length; return toyEmbed(t); };
  const a = exemplarAnalyzer(counting, { cacheFile, model: "toy", tau: 0.5 });
  const r1 = await a.analyze("you keep asking me the same thing!");
  assert.equal(r1.mood, "frustrated"); assert.equal(r1.layer, "exemplars"); assert.match(r1.nearest!, /keep asking/);
  const r2 = await a.analyze("no thanks, I found it");
  assert.equal(r2.mood, "neutral"); assert.ok(r2.score! > 0);
  assert.equal(calls, EXEMPLARS.length + 2, "bank embedded once, then one call per query");
  const b = exemplarAnalyzer(counting, { cacheFile, model: "toy", tau: 0.5 });
  await b.analyze("skip it"); assert.equal(calls, EXEMPLARS.length + 3, "second analyzer reused the cache");
  // a high floor turns an unsure match into neutral — the bank never decides on a weak similarity
  const strict = exemplarAnalyzer(toyEmbed, { model: "toy", tau: 0.999 });
  assert.equal((await strict.analyze("meh")).mood, "neutral");
});

test("layered: regex first, exemplars only when the regex is silent; a failing layer is skipped", async () => {
  const seen: string[] = [];
  const spy = { analyze: async (t: string) => { seen.push(t); return exemplarAnalyzer(toyEmbed, { model: "toy", tau: 0.5 }).analyze(t); } };
  const a = layered(regexAnalyzer(), spy);
  assert.equal((await a.analyze("this is USELESS")).layer, "regex"); assert.equal(seen.length, 0);
  assert.equal((await a.analyze("I already told you no")).layer, "exemplars"); assert.equal(seen.length, 1);
  const broken = { analyze: async () => { throw new Error("quota"); } };
  const r = await layered(regexAnalyzer(), broken).analyze("fine");
  assert.equal(r.mood, "neutral"); assert.match(r.nearest ?? "", /failed: quota/);
  assert.match(format({ mood: "frustrated", score: 0.86, layer: "exemplars", nearest: "I give up" }), /^sentiment: frustrated 0.86 \(exemplars ≈ "I give up"\)$/);
});

test("comprehend layer: maps DetectSentiment to a mood (label NEGATIVE, or Negative ≥ tau); a fake client, no network", async () => {
  const calls: any[] = [];
  const fake = { send: async (cmd: any) => { calls.push(cmd.input); const t: string = cmd.input.Text;
    return t.includes("same thing") ? { Sentiment: "NEGATIVE", SentimentScore: { Positive: 0.01, Negative: 0.67, Neutral: 0.31, Mixed: 0.01 } }
         : t.includes("busy") ? { Sentiment: "NEUTRAL", SentimentScore: { Positive: 0.1, Negative: 0.62, Neutral: 0.2, Mixed: 0.08 } }
         : { Sentiment: "POSITIVE", SentimentScore: { Positive: 0.9, Negative: 0.02, Neutral: 0.08, Mixed: 0 } }; } };
  const a = comprehendAnalyzer({ client: fake, negativeTau: 0.7 });
  const r = await a.analyze("you keep asking me the same thing");
  assert.deepEqual(r, { mood: "frustrated", score: 0.67, layer: "comprehend", nearest: "negative" });   // the label wins even below tau
  assert.equal((await a.analyze("fine, just busy")).mood, "neutral");                                     // NEUTRAL label, 0.62 < 0.7
  assert.equal((await comprehendAnalyzer({ client: fake, negativeTau: 0.6 }).analyze("fine, just busy")).mood, "frustrated"); // tau decides
  assert.equal((await a.analyze("thanks, all good")).mood, "neutral");
  assert.equal(calls[0].LanguageCode, "en");
  // in the ladder it is only reached when the cheaper layers are silent
  const seen: string[] = []; const spy = { analyze: async (t: string) => { seen.push(t); return a.analyze(t); } };
  const ladder = layered(regexAnalyzer(), spy);
  await ladder.analyze("this is USELESS"); assert.equal(seen.length, 0);
  const fake2 = { send: async () => ({ Sentiment: "NEGATIVE", SentimentScore: { Positive: 0, Negative: 0.8, Neutral: 0.2, Mixed: 0 } }) };
  const ladder2 = layered(regexAnalyzer(), { analyze: async (t: string) => { seen.push(t); return comprehendAnalyzer({ client: fake2 }).analyze(t); } });
  assert.equal((await ladder2.analyze("I already told you no")).layer, "comprehend"); assert.equal(seen.length, 1);   // quiet phrase: regex silent
});
