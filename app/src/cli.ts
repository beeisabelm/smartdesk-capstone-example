// REPL entry point. One thread per session; handles the human-in-the-loop interrupt by printing the
// ticket summary and resuming the graph with the employee's yes/no. Prints an audit line per turn.
import "dotenv/config";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { makeLlm } from "./llm.js";
import { profile } from "./profile.js";
import { createMcpClient } from "./mcpClient.js";
import { makeTools } from "./tools.js";
import { buildGraph } from "./graph.js";

async function main() {
  const llm = await makeLlm();
  const mcp = await createMcpClient();
  const rl = readline.createInterface({ input, output });
  try {
    const graph = buildGraph(llm, makeTools(mcp));
    let thread = randomUUID();
    console.log(`${profile.banner} Type /new to start over, /quit to exit.\n`);
    while (true) {
      const text = (await rl.question("you> ")).trim();
      if (!text) continue;
      if (text === "/quit") break;
      if (text === "/new") { thread = randomUUID(); console.log("(new session)\n"); continue; }
      const config = { configurable: { thread_id: thread } };
      let state = await graph.invoke({ messages: [new HumanMessage(text)] }, config);
      // Interrupt handling (ESC-2): the graph paused inside `escalate` waiting for confirmation.
      let pending = (state as any).__interrupt__?.[0]?.value;
      while (pending) {
        console.log(`\nsmartdesk> ${pending.question}`);
        const reply = (await rl.question("you> ")).trim();
        state = await graph.invoke(new Command({ resume: reply }), config);
        pending = (state as any).__interrupt__?.[0]?.value;
      }
      const last = state.messages[state.messages.length - 1];
      console.log(`\nsmartdesk> ${last.content}\n`);
      const trace = (state.trace ?? []).slice(-4).join(" | ");
      if (process.env.SMARTDESK_QUIET !== "1") console.log(`  [audit] ${trace}\n`);
    }
  } finally {
    rl.close();
    await mcp.close().catch(() => {});
  }
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
