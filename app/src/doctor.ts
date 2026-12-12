// Pre-demo checks (SPEC §8): env vars, KB index, model reachability, GitHub token scopes. Creates nothing.
import "dotenv/config";
import { createMcpClient } from "./mcpClient.js";
import { makeTools } from "./tools.js";
import { makeLlm } from "./llm.js";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const bad = (m: string) => { console.log(`  ✗ ${m}`); process.exitCode = 1; };

async function main() {
  console.log("SmartDesk doctor\n");
  const provider = process.env.LLM_PROVIDER ?? "anthropic";
  try { const llm = await makeLlm(); const r = await llm.invoke("Reply with the single word OK."); ok(`LLM (${provider}) responded: ${String(r.content).slice(0, 20)}`); }
  catch (e: any) { bad(`LLM (${provider}): ${e.message}`); }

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
  } else ok(`Tickets backend = memory (offline)`);

  const mcp = await createMcpClient();
  try {
    const t = makeTools(mcp);
    const cats = await t.listCategories();
    ok(`KB loaded: ${cats.length} categories, ${cats.reduce((a, c) => a + c.articles.length, 0)} articles`);
    const s = await t.searchKb("reset my password", 1);
    s.hits[0]?.path.includes("password") ? ok(`search_kb sanity: top hit ${s.hits[0].id}`) : bad(`search_kb sanity failed: ${JSON.stringify(s.hits[0])}`);
  } finally { await mcp.close().catch(() => {}); }
  console.log(process.exitCode ? "\nFix the ✗ items before the demo." : "\nAll good.");
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
