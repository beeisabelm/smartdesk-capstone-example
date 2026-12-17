// Spawns the helpdesk MCP server as a child process and returns a connected client (stdio transport, no ports).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export async function createMcpClient(env: Record<string, string> = process.env as Record<string, string>, serverCommand = "node", serverArgs = [path.resolve(here, "../../mcp-server/dist/index.js")]) {
  const transport = new StdioClientTransport({ command: serverCommand, args: serverArgs, env: { ...env }, stderr: "inherit" });
  const client = new Client({ name: "smartdesk-agent", version: "0.1.0" }, { capabilities: {} });
  await client.connect(transport);
  return client;
}
