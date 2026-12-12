// Offline evaluation (docs/EVALUATION.md): retrieval hit@1/hit@3 and gate-1 escalation behaviour on the labelled set.
// `--live` additionally runs the graph (needs a model key) for routing accuracy and the model gate.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, loadChunks, search } from "../mcp-server/dist/knowledgeBase.js";
import { computeConfidence, thresholdFromEnv } from "../app/src/confidence.js";

const here = path.dirname(fileURLToPath(import.meta.url));
type Q = { id: number; text: string; expected: string; article?: string; note?: string };
const qs: Q[] = readFileSync(path.join(here, "questions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

const index = buildIndex(await loadChunks(path.resolve(here, "..", "kb")));
const tau = thresholdFromEnv();
let hit1 = 0, hit3 = 0, answerable = 0, escRecall = 0, escTotal = 0, falseEsc = 0;
const rows: string[] = [];
for (const q of qs) {
  const { hits, confidence } = search(index, q.text, 3);
  const conf = computeConfidence(confidence);
  const paths = hits.map((h) => h.path);
  if (q.expected === "answer") {
    answerable++;
    if (paths[0] === q.article) hit1++;
    if (paths.includes(q.article!)) hit3++;
    if (conf < tau) falseEsc++;
  } else if (q.expected === "escalate" && !q.note) {
    escTotal++;
    if (conf < tau) escRecall++;
  }
  rows.push(`| ${q.id} | ${q.text} | ${q.expected} | ${paths[0] ?? "—"} | ${conf} | ${conf < tau ? "escalate" : "answer"} |`);
}
const md = `# Eval results (${new Date().toISOString().slice(0, 10)}, τ=${tau})

| Metric | Value | Target |
|---|---|---|
| Retrieval hit@1 | ${(hit1 / answerable).toFixed(2)} (${hit1}/${answerable}) | ≥ 0.75 |
| Retrieval hit@3 | ${(hit3 / answerable).toFixed(2)} (${hit3}/${answerable}) | ≥ 0.95 |
| Escalation recall (gate 1, 3 hard gaps) | ${(escRecall / escTotal).toFixed(2)} (${escRecall}/${escTotal}) | ≥ 0.90 |
| False escalation rate (gate 1) | ${(falseEsc / answerable).toFixed(2)} (${falseEsc}/${answerable}) | ≤ 0.10 |

Items 17 (monitor flicker) and 21 (paternity leave) are model-gate cases and are only measured with \`--live\`.

| # | Utterance | Expected | Top-1 | Confidence | Gate 1 |
|---|---|---|---|---|---|
${rows.join("\n")}
`;
writeFileSync(path.join(here, "results.md"), md);
console.log(md);
if (process.argv.includes("--live")) console.log("TODO(student): run the graph on items 17–25 for routing accuracy and the model gate; record in docs/EVALUATION.md §4.");
