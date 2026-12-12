// Pre-demo checks (SPEC §8): env vars, KB index, model reachability, GitHub token scopes. Creates nothing.
import "dotenv/config";
import { profile } from "./profile.js";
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
    const f = process.env.TICKETS_FILE ?? "./data/tickets.json";
    ok(`Tickets backend = file (local JSON at ${f}; no GitHub needed — graded as a mock, use github for full marks)`);
  } else ok(`Tickets backend = memory (offline)`);

  const mcp = await createMcpClient();
  try {
    const t = makeTools(mcp);
    const cats = await t.listCategories();
    ok(`Profile = ${profile.name} (${profile.assistantName}; KB ${process.env.KB_DIR})`);
    ok(`KB loaded: ${cats.length} categories, ${cats.reduce((a, c) => a + c.articles.length, 0)} articles`);
    const s = await t.searchKb("reset my password", 1);
    s.hits[0]?.path.includes("password") ? ok(`search_kb sanity: top hit ${s.hits[0].id}`) : bad(`search_kb sanity failed: ${JSON.stringify(s.hits[0])}`);
  } finally { await mcp.close().catch(() => {}); }
  console.log(process.exitCode ? "\nFix the ✗ items before the demo." : "\nAll good.");
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
