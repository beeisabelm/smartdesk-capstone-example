// helpdesk-mcp-server — stdio MCP server that owns the knowledge base and the ticketing credential.
// The agent (app/) is a client; clients are untrusted: every argument is validated and clamped here.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import path from "node:path";
import { buildIndex, getArticle, listCategories, loadChunks, search, type Index } from "./knowledgeBase.js";
import { backendFromEnv, TicketError, type TicketBackend, type TicketInput, categories } from "./tickets.js";

const KB_DIR = path.resolve(process.env.KB_DIR ?? path.join(process.cwd(), "..", "kb"));
const MAX_LIMIT = 10;

function clampLimit(v: unknown, dflt = 3): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(n))) : dflt;
}
const str = (v: unknown, name: string, max = 2000): string => {
  if (typeof v !== "string" || !v.trim()) throw new TicketError(`${name} is required.`, "validation");
  return v.slice(0, max);
};
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const fail = (e: unknown) => {
  const te = e instanceof TicketError ? e : new TicketError(e instanceof Error ? e.message : String(e), "unavailable");
  return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: te.kind, message: te.message }) }] };
};

export const TOOLS = [
  { name: "search_kb", description: "Keyword search over the knowledge base. Returns ranked chunks with scores plus confidence inputs (topScore, secondScore, titleMatch, hits).",
    inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT } }, required: ["query"] } },
  { name: "get_article", description: "Fetch a whole article by its path (e.g. 'it/vpn-setup.md') as returned by search_kb.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "list_categories", description: "List knowledge-base categories and article titles. Use to tell the user what the assistant can answer.",
    inputSchema: { type: "object", properties: {} } },
  { name: "create_ticket", description: "Create a help-desk ticket in the ticketing system. Call ONLY after the user has explicitly confirmed the summary. Returns id and url.",
    inputSchema: { type: "object", properties: { email: { type: "string" }, summary: { type: "string" }, description: { type: "string" }, category: { type: "string", enum: categories() }, priority: { type: "string", enum: ["low", "medium", "high", "critical"] } }, required: ["email", "summary", "description", "category"] } },
  { name: "list_tickets", description: "List tickets filed by a user email, newest first, with state and the latest comment from the team.",
    inputSchema: { type: "object", properties: { email: { type: "string" } }, required: ["email"] } },
  { name: "get_ticket", description: "Fetch one ticket by id (e.g. '#42').",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

export async function createServer(deps?: { index?: Index; tickets?: TicketBackend }) {
  const index = deps?.index ?? buildIndex(await loadChunks(KB_DIR));
  // Resolve the ticket backend lazily: a misconfigured backend must not take the whole server (and the KB tools) down.
  // The first ticket tool call then returns a clear TicketError, which the agent turns into "I couldn't reach the ticketing system".
  let ticketsCache: TicketBackend | undefined = deps?.tickets;
  const tickets = new Proxy({} as TicketBackend, { get(_t, prop) { ticketsCache ??= backendFromEnv(); return (ticketsCache as any)[prop]; } });
  if (!ticketsCache) { try { backendFromEnv(); } catch (e: any) { console.error(`[smartdesk-mcp] ticket backend not configured: ${e.message} — knowledge-base tools still work; ticket tools will report the error.`); } }
  const server = new Server({ name: "helpdesk-mcp-server", version: "0.1.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const a = (req.params.arguments ?? {}) as Record<string, unknown>;
    try {
      switch (req.params.name) {
        case "search_kb": return ok(search(index, str(a.query, "query", 500), clampLimit(a.limit)));
        case "get_article": { const art = getArticle(index, str(a.path, "path", 200)); return art ? ok(art) : fail(new TicketError("No such article.", "not_found")); }
        case "list_categories": return ok(listCategories(index));
        case "create_ticket": {
          const input: TicketInput = { email: str(a.email, "email", 200), summary: str(a.summary, "summary", 120), description: str(a.description, "description", 4000), category: str(a.category, "category", 40).toLowerCase(), priority: (["low", "medium", "high", "critical"] as const).find((p) => p === a.priority) };
          return ok(await tickets.create(input));
        }
        case "list_tickets": return ok(await tickets.listByEmail(str(a.email, "email", 200)));
        case "get_ticket": return ok(await tickets.get(str(a.id, "id", 50)));
        default: return fail(new TicketError(`Unknown tool ${req.params.name}`, "validation"));
      }
    } catch (e) { return fail(e); }
  });
  return { server, index, tickets };
}

// Entry point: only when run directly (tests import createServer instead).
if (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("dist", "index.js"))) {
  const { server, index } = await createServer();
  console.error(`[helpdesk-mcp-server] ${index.chunks.length} chunks from ${KB_DIR}; tickets backend=${process.env.TICKETS_BACKEND ?? "github"}`);
  await server.connect(new StdioServerTransport());
}
