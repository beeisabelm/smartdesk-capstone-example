// REPL entry point. One thread per session; handles the human-in-the-loop interrupt by printing the
// ticket summary and resuming the graph with the user's yes/no. Prints an audit line per turn.
// With several profiles loaded (SMARTDESK_PROFILE=auto) the graph routes each question; the label on every
// reply shows which profile answered, and "/use <profile>" pins one for the rest of the session.
import "./env.js";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { HumanMessage } from "@langchain/core/messages";
import { makeLlm } from "./llm.js";
import { profiles, serverEnv } from "./profile.js";
import { createMcpClient } from "./mcpClient.js";
import { makeTools } from "./tools.js";
import { buildGraph } from "./graph.js";

async function main() {
  const llm = await makeLlm();
  const clients = await Promise.all(profiles.map((p) => createMcpClient(serverEnv(p))));
  const rl = readline.createInterface({ input, output });
  try {
    const toolsByProfile = Object.fromEntries(profiles.map((p, i) => [p.name, makeTools(clients[i])]));
    const graph = buildGraph(llm, { profiles, toolsByProfile });
    const byName = Object.fromEntries(profiles.map((p) => [p.name, p]));
    let thread = randomUUID();
    let pinned: string | undefined;
    const label = (name?: string) => { const p = byName[name ?? ""] ?? profiles[0]; return profiles.length > 1 ? `${p.assistantName} [${p.name}]` : p.assistantName; };
    console.log(profiles.length > 1
      ? `Loaded profiles: ${profiles.map((p) => `${p.name} (${p.assistantName})`).join(", ")}. Questions are routed automatically; "/use <profile>" pins one, "/use auto" unpins. /new starts over, /quit exits.\n`
      : `${profiles[0].banner} Type /new to start over, /quit to exit.\n`);
    while (true) {
      const text = (await rl.question("you> ")).trim();
      if (!text) continue;
      if (text === "/quit") break;
      if (text === "/new") { thread = randomUUID(); console.log("(new session)\n"); continue; }
      if (text.startsWith("/use")) {
        const name = text.split(/\s+/)[1];
        if (!name || name === "auto") { pinned = undefined; console.log("(routing automatically)\n"); continue; }
        if (!byName[name]) { console.log(`(unknown profile "${name}"; loaded: ${profiles.map((p) => p.name).join(", ")})\n`); continue; }
        pinned = name; console.log(`(pinned to ${label(name)})\n`); continue;
      }
      const config = { configurable: { thread_id: thread } };
      try {
        const inputState: any = { messages: [new HumanMessage(text)] };
        if (pinned) { inputState.profile = pinned; inputState.pinned = true; } else inputState.pinned = false;
        let state = await graph.invoke(inputState, config);
        // Interrupt handling (ESC-2): the graph paused inside `confirm` waiting for the yes/no.
        let pending = (state as any).__interrupt__?.[0]?.value;
        while (pending) {
          console.log(`\n${label(state.profile)}> ${pending.question}`);
          const reply = (await rl.question("you> ")).trim();
          state = await graph.invoke(new Command({ resume: reply }), config);
          pending = (state as any).__interrupt__?.[0]?.value;
        }
        const last = state.messages[state.messages.length - 1];
        console.log(`\n${label(state.profile)}> ${last.content}\n`);
        const trace = (state.trace ?? []).slice(-5).join(" | ");
        if (process.env.SMARTDESK_QUIET !== "1") console.log(`  [audit] ${trace}\n`);
      } catch (e: any) {
        // A failed turn must not take the REPL down (OPS-2): report it and keep the session.
        console.error(`\n[error] ${e?.message ?? e}\n  The session is still open — try again, /new for a fresh thread, /quit to exit.\n`);
      }
    }
  } finally {
    rl.close();
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    // Give the MCP children's stdio a tick to close before exit (avoids a libuv "UV_HANDLE_CLOSING" assertion on Windows).
    await new Promise((r) => setTimeout(r, 150));
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e?.message ?? e); setTimeout(() => process.exit(1), 150); });
