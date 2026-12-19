// Pre-demo checks (SPEC §8): env vars, KB index, model reachability, GitHub token scopes. Creates nothing.
import { ENV_FILE, ENV_LOADED } from "./env.js";
import { profiles, serverEnv } from "./profile.js";
import fs from "node:fs";
import { createMcpClient } from "./mcpClient.js";
import { makeTools } from "./tools.js";
import { makeLlm, detectProvider } from "./llm.js";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const bad = (m: string) => { console.log(`  ✗ ${m}`); process.exitCode = 1; };

async function main() {
  console.log("SmartDesk doctor\n");
  let provider = "none";
  try { provider = detectProvider(); } catch (e: any) { bad(e.message); }
  if (provider !== "none") {
    try { const llm = await makeLlm(); const r = await llm.invoke("Reply with the single word OK."); ok(`LLM (${provider}, model ${process.env.OPENAI_CHAT_MODEL ?? process.env.ANTHROPIC_MODEL ?? process.env.AZURE_OPENAI_DEPLOYMENT ?? "default"}) responded: ${String(r.content).slice(0, 20)}`); }
    catch (e: any) {
      const m = String(e.message ?? e);
      if (/401|AuthenticationError|invalid_api_key/i.test(m)) bad(`LLM (${provider}): key rejected (401). Program key? Contact IK Ops.`);
      else if (/model_not_found|does not exist|not allowed|403/i.test(m)) bad(`LLM (${provider}): model not available on this key — the IK key serves gpt-4o-mini / gpt-4o; set OPENAI_CHAT_MODEL accordingly.`);
      else if (/429|rate limit|quota/i.test(m)) bad(`LLM (${provider}): rate-limited (shared course key) — wait 5–10 minutes and retry; the key has credit.`);
      else bad(`LLM (${provider}): ${m}`);
    }
    // Dense retrieval (KB_RETRIEVER=vector|hybrid) needs an embedding model on the same key.
    const mode = process.env.KB_RETRIEVER ?? "bm25";
    if (provider === "openai") {
      const model = process.env.EMBEDDING_MODEL ?? "text-embedding-3-small";
      try {
        const res = await fetch(`${(process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/embeddings`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify({ model, input: ["ping"] }) });
        res.ok ? ok(`Embeddings (${model}) available — KB_RETRIEVER=${mode}${mode === "bm25" ? " (set vector or hybrid to use them)" : ""}`) : bad(`Embeddings (${model}): HTTP ${res.status} — KB_RETRIEVER=vector|hybrid will fall back to bm25`);
      } catch (e: any) { bad(`Embeddings (${model}): ${e?.message ?? e}`); }
    } else if (mode !== "bm25") bad(`KB_RETRIEVER=${mode} needs OPENAI_API_KEY for embeddings (provider is ${provider}) — will fall back to bm25`);
  }

  const backend = process.env.TICKETS_BACKEND ?? "github";
  if (backend === "github") {
    const repo = process.env.TICKETS_REPO, token = process.env.GITHUB_TOKEN;
    if (!repo || !token) bad("TICKETS_REPO / GITHUB_TOKEN not set");
    else {
      const h = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
      const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: h });
      if (!r.ok) bad(`GitHub repo ${repo}: ${r.status} (token valid? repo exists?)`);
      else { const j: any = await r.json(); ok(`GitHub repo ${repo} reachable (issues ${j.has_issues ? "enabled" : "DISABLED — enable in repo settings"})`); if (!j.permissions?.push && !j.permissions?.admin) bad("Token appears read-only; it needs Issues: read & write (fine-grained PAT) or repo scope (classic)."); else ok("Token has write access"); }
    }
  } else if (backend === "file") {
    ok(`Tickets backend = file (local JSON per profile under data/; no GitHub needed — graded as a mock, use github for full marks)`);
  } else ok(`Tickets backend = memory (offline)`);

  (ENV_LOADED ? ok : bad)(ENV_LOADED ? `.env loaded from ${ENV_FILE} (environment variables already set still win)` : `.env not found at ${ENV_FILE} — copy .env.example there (or rely on environment variables)`);
  ok(`Profiles = ${profiles.map((p) => p.name).join(", ")} (SMARTDESK_PROFILE=${process.env.SMARTDESK_PROFILE ?? "auto"}${profiles.length > 1 ? "; questions are routed per profile" : ""})`);
  for (const p of profiles) {
    if (!fs.existsSync(p.kbDir)) { bad(`[${p.name}] KB folder missing: ${p.kbDir}${p.name === "copilot" ? " — clone https://github.com/beeisabelm/copilot-cli-knowledge-agents next to this repo, or pin other profiles with SMARTDESK_PROFILE=nimbus,capstone" : ""}`); continue; }
    const mcp = await createMcpClient(serverEnv(p));
    try {
      const t = makeTools(mcp);
      const cats = await t.listCategories();
      ok(`[${p.name}] ${p.assistantName}: ${cats.length} categories, ${cats.reduce((a, c) => a + c.articles.length, 0)} articles from ${p.kbDir}${backend === "file" ? `; tickets → ${p.ticketsFile}` : ""}`);
      // Search sanity: the first article title of the first category must come back as a hit for its own title.
      const probe = cats[0]?.articles[0];
      const s = probe ? await t.searchKb(probe, 1) : { hits: [] as any[] };
      s.hits[0] ? ok(`[${p.name}] search_kb sanity: "${probe}" → ${s.hits[0].id}`) : bad(`[${p.name}] search_kb sanity failed: no hit for "${probe}"`);
    } finally { await mcp.close().catch(() => {}); }
  }
  console.log(process.exitCode ? "\nFix the ✗ items before the demo." : "\nAll good.");
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
