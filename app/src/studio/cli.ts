// KB Studio on the terminal:  npm run studio -- <profile> [ticketId]
//   without a ticket id: lists the gaps (answered tickets the KB cannot answer)
//   with one: drafts the article, shows the critic's verdict, asks yes/no, publishes on yes
import "../env.js";
import readline from "node:readline/promises";
import { Command } from "@langchain/langgraph";
import { makeLlm } from "../llm.js";
import { profiles, serverEnv } from "../profile.js";
import { createMcpClient } from "../mcpClient.js";
import { makeTools } from "../tools.js";
import { buildStudio, findGaps, studioView } from "./kbStudio.js";

const [name = profiles[0].name, ticketId] = process.argv.slice(2);
const profile = profiles.find((p) => p.name === name);
if (!profile) { console.error(`No profile "${name}". Profiles: ${profiles.map((p) => p.name).join(", ")}`); process.exit(1); }
const client = await createMcpClient(serverEnv(profile));
const tools = makeTools(client);
try {
  if (!ticketId) {
    const gaps = await findGaps(tools, profile);
    console.log(gaps.length ? `Gaps in the ${profile.name} knowledge base (tickets the team answered, confidence below τ):` : `No gaps: every answered ticket is covered by the ${profile.name} knowledge base.`);
    for (const g of gaps) console.log(`  ${g.ticket.id.padEnd(9)} conf ${g.confidence.toFixed(2)}  ${g.ticket.summary}\n            team: ${g.ticket.lastComment}`);
    if (gaps.length) console.log(`\nDraft one:  npm run studio -- ${profile.name} ${gaps[0].ticket.id}`);
  } else {
    const studio = buildStudio(await makeLlm(), tools, profile);
    const config = { configurable: { thread_id: `studio-cli-${Date.now()}` } };
    let view = studioView(await studio.invoke({ ticketId }, config), config.configurable.thread_id);
    for (const t of view.trace) console.log(`  ${t}`);
    console.log(`\n--- ${view.draft?.title} (${view.draft?.category}; tags: ${view.draft?.tags.join(", ")})\n${view.draft?.body}\n---\nCritic: ${view.verdict?.status} — ${view.verdict?.notes}`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`\nPublish to ${profile.name}/${view.draft?.category}? (yes/no) `); rl.close();
    view = studioView(await studio.invoke(new Command({ resume: answer }), config), config.configurable.thread_id);
    console.log(view.publishedPath ? `Published ${view.publishedPath} — ask the assistant the question now; it answers from the new article.` : "Not published.");
  }
} finally { await client.close().catch(() => {}); setTimeout(() => process.exit(0), 150); }
