// Offline evaluation (docs/EVALUATION.md): retrieval hit@1/hit@3 and gate-1 escalation behaviour on the labelled set.
// `--live` additionally runs the graph (needs a model key) for routing accuracy and the model gate.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, loadChunks } from "../mcp-server/dist/knowledgeBase.js";
import { DEFAULT_RETRIEVER, buildVectorIndex, openAiEmbedder, retrieverModeFromEnv, searchWith, type EmbedFn, type VectorIndex } from "../mcp-server/dist/vectorIndex.js";
import { computeConfidence, thresholdFromEnv } from "../app/src/confidence.js";

const here = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(here, "..", ".env"), override: false }); // same rule as the app: environment wins over .env
type Q = { id: number; text: string; expected: string; article?: string; alt?: string[]; note?: string };
// One labelled set per profile: eval/questions-<profile>.jsonl. SMARTDESK_PROFILE=<name> runs one; "auto" (or a comma list)
// runs every profile that has a question set and prints a summary table.
import { existsSync } from "node:fs";
// Profile selection, Windows-friendly: `npm run eval:all` (--all) · `npm run eval -- --profile capstone` · else SMARTDESK_PROFILE from the env or .env.
const argv = process.argv.slice(2);
const flagProfile = argv.includes("--profile") ? argv[argv.indexOf("--profile") + 1] : undefined;
const spec = (argv.includes("--all") ? "auto" : flagProfile ?? process.env.SMARTDESK_PROFILE ?? "nimbus").trim();
const allNames = readdirSync(path.resolve(here, "..", "profiles")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
const names = (spec === "auto" ? allNames : spec.split(",").map((s) => s.trim())).filter((n) => existsSync(path.join(here, `questions-${n}.jsonl`)));
if (!names.length) { console.error(`No eval set for SMARTDESK_PROFILE=${spec} (looked for eval/questions-<profile>.jsonl)`); process.exit(1); }
const summary: string[] = [];
for (const name of names) {
const profile = JSON.parse(readFileSync(path.resolve(here, "..", "profiles", `${name}.json`), "utf8"));
const kbDir = path.resolve(here, "..", profile.kbDir);
if (!existsSync(kbDir)) { console.error(`[${name}] knowledge base not found at ${kbDir} — skipped`); continue; }
const qs: Q[] = readFileSync(path.join(here, `questions-${name}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));

const chunks = await loadChunks(kbDir);
const index = buildIndex(chunks);
// KB_RETRIEVER=bm25|vector|hybrid: same questions, different ranking → one results file per mode, so rows compare.
const mode = retrieverModeFromEnv();
let dense: { vindex: VectorIndex; embed: EmbedFn } | undefined;
if (mode !== DEFAULT_RETRIEVER) { const embed = openAiEmbedder(); dense = { vindex: await buildVectorIndex(chunks, { embed, cacheFile: path.join(kbDir, ".index.json") }), embed }; }
const tau = profile.threshold ?? thresholdFromEnv();
let hit1 = 0, hit3 = 0, answerable = 0, escRecall = 0, escTotal = 0, falseEsc = 0;
const rows: string[] = [];
for (const q of qs) {
  const { hits, confidence } = await searchWith(mode, index, q.text, 3, dense);
  const conf = computeConfidence(confidence);
  const paths = hits.map((h) => h.path);
  if (q.expected === "answer") {
    answerable++;
    const accepted = [q.article!, ...(q.alt ?? [])]; // an answer that lives in two articles accepts either
    if (accepted.includes(paths[0])) hit1++;
    if (paths.some((p) => accepted.includes(p))) hit3++;
    if (conf < tau) falseEsc++;
  } else if (q.expected === "escalate" && !q.note) {
    escTotal++;
    if (conf < tau) escRecall++;
  }
  rows.push(`| ${q.id} | ${q.text} | ${q.expected} | ${paths[0] ?? "—"} | ${conf} | ${conf < tau ? "escalate" : "answer"} |`);
}
const md = `# Eval results — profile ${name} (${new Date().toISOString().slice(0, 10)}, τ=${tau}, retriever=${mode})

| Metric | Value | Target |
|---|---|---|
| Retrieval hit@1 | ${(hit1 / answerable).toFixed(2)} (${hit1}/${answerable}) | ≥ 0.75 |
| Retrieval hit@3 | ${(hit3 / answerable).toFixed(2)} (${hit3}/${answerable}) | ≥ 0.95 |
| Escalation recall (gate 1, hard gaps) | ${(escRecall / escTotal).toFixed(2)} (${escRecall}/${escTotal}) | ≥ 0.90 |
| False escalation rate (gate 1) | ${(falseEsc / answerable).toFixed(2)} (${falseEsc}/${answerable}) | ≤ 0.10 |

Items with a note are model-gate cases (retrieval finds something adjacent; the model must say "insufficient") and are only measured with \`--live\`.

| # | Utterance | Expected | Top-1 | Confidence | Gate 1 |
|---|---|---|---|---|---|
${rows.join("\n")}
`;
const outFile = `results-${name}${mode === DEFAULT_RETRIEVER ? "" : `-${mode}`}.md`;
writeFileSync(path.join(here, outFile), md);
if (names.length === 1) console.log(md); else console.log(`[${name}] ${qs.length} items → eval/${outFile}`);
summary.push(`| ${name} (${mode}) | ${(hit1 / answerable).toFixed(2)} (${hit1}/${answerable}) | ${(hit3 / answerable).toFixed(2)} | ${escTotal ? (escRecall / escTotal).toFixed(2) + ` (${escRecall}/${escTotal})` : "—"} | ${(falseEsc / answerable).toFixed(2)} |`);
}
if (names.length > 1) console.log(`\n| Profile | hit@1 | hit@3 | escalation recall (gate 1) | false escalation |\n|---|---|---|---|---|\n${summary.join("\n")}\n`);
if (process.argv.includes("--live")) console.log("TODO(student): run the graph on the noted items for routing accuracy and the model gate; record in docs/EVALUATION.md §4.");
