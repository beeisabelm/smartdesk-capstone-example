// Preview the web chat without a model key: `npm run web:demo` → http://localhost:8080
// Same server, same MCP servers and knowledge bases, same graph — only the model is the keyword stand-in from fakeLlm.ts.
// Handy for rehearsing the UI or checking a deployment before the key is in place.
import "../src/env.js";
import { profiles, serverEnv } from "../src/profile.js";
import { createMcpClient } from "../src/mcpClient.js";
import { makeTools } from "../src/tools.js";
import { buildGraph } from "../src/graph.js";
import { createServer } from "../src/server.js";
import { fakeLlm } from "./fakeLlm.js";
import { checkpointerFromEnv } from "../src/checkpointer.js";
import { TurnLog } from "../src/ops.js";

const clients = await Promise.all(profiles.map((p) => createMcpClient(serverEnv(p))));
const toolsByProfile = Object.fromEntries(profiles.map((p, i) => [p.name, makeTools(clients[i])]));
const cp = checkpointerFromEnv();
const llm = fakeLlm();
const graph = buildGraph(llm, { profiles, toolsByProfile }, { checkpointer: cp.saver });
const mod = await import("../../mcp-server/dist/ticketsWeb.js");
const port = Number(process.env.PORT ?? 8080);
createServer({ graph, profiles, ticketsHandler: mod.createTicketsHandler(), turnLog: new TurnLog(), studio: { llm, toolsByProfile, checkpointer: cp.saver } }).listen(port, process.env.HOST ?? "0.0.0.0", () =>
  console.log(`SmartDesk web (DEMO MODEL — no key used): http://localhost:${port}  profiles: ${profiles.map((p) => p.name).join(", ")}  checkpoints: ${cp.where}`));
