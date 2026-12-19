// Typed wrappers over the MCP tools. The graph calls these; nothing else touches the MCP client.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

export interface Hit { id: string; path: string; title: string; category: string; heading: string; score: number; snippet: string }
export interface ConfidenceInputs { topScore: number; secondScore: number; titleMatch: boolean; hits: number; queryTerms: number }
export interface Ticket { id: string; url: string; state: "open" | "closed"; summary: string; category: string; priority?: string; createdAt: string; lastComment?: string }
export class ToolError extends Error { constructor(public kind: string, message: string) { super(message); } }

function parse(result: any): any {
  const first = result?.content?.[0];
  const text = first?.type === "text" ? String(first.text) : JSON.stringify(result);
  const data = JSON.parse(text);
  if (result?.isError) throw new ToolError(data.error ?? "unavailable", data.message ?? text);
  return data;
}

export function makeTools(mcp: Client) {
  const call = async (name: string, args: Record<string, unknown>) => parse(await mcp.callTool({ name, arguments: args }));
  return {
    searchKb: (query: string, limit = 3) => call("search_kb", { query, limit }) as Promise<{ hits: Hit[]; confidence: ConfidenceInputs; mode?: string }>,
    getArticle: (path: string) => call("get_article", { path }) as Promise<{ title: string; category: string; text: string }>,
    listCategories: () => call("list_categories", {}) as Promise<{ category: string; articles: string[] }[]>,
    createTicket: (t: { email: string; summary: string; description: string; category: string; priority?: string }) => call("create_ticket", t) as Promise<Ticket>,
    listTickets: (email: string) => call("list_tickets", { email }) as Promise<Ticket[]>,
    listAllTickets: () => call("list_tickets", {}) as Promise<Ticket[]>,
    reloadKb: () => call("reload_kb", {}) as Promise<{ chunks: number; articles: number }>,
    getTicket: (id: string) => call("get_ticket", { id }) as Promise<Ticket | null>,
  };
}
export type Tools = ReturnType<typeof makeTools>;
