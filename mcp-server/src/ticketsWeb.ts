// A tiny local "ticketing system" for demos: lists tickets from data/tickets.json, lets you file one from a
// form, add a comment (the team replying) and close it. Same file the agent writes to with TICKETS_BACKEND=file,
// so a ticket the agent creates appears here, and a comment you add here shows up in the agent's status check.
// No dependencies, no auth — localhost only when run on its own (`npm run tickets-web` → http://localhost:3344).
// `createTicketsHandler()` lets the web server (app/src/server.ts) mount the same board under /tickets/ — form actions
// are relative, so the board works at any prefix.
import http from "node:http";
import { FileBackend, SqliteBackend, TicketError, categories } from "./tickets.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const PORT = Number(process.env.TICKETS_WEB_PORT ?? 3344);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/**
 * Boards to serve: one per profile named by SMARTDESK_PROFILE ("auto" = all in profiles/). TICKETS_FILE replaces the
 * board only when exactly one profile is active — the same rule the agent uses (app/src/profile.ts), so the board
 * always reads the files the agent writes. (Bug fixed: with several profiles and TICKETS_FILE in .env the board showed
 * one empty file while the agent wrote tickets-<profile>.json.)
 */
function resolveBoards(): { name: string; file: string; categories: string[] }[] {
  const dir = path.join(ROOT, "profiles");
  const spec = (process.env.SMARTDESK_PROFILE ?? "auto").trim();
  const names = spec === "auto" ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort() : spec.split(",").map((s) => s.trim()).filter(Boolean);
  if (process.env.TICKETS_FILE && names.length === 1) return [{ name: names[0], file: path.resolve(ROOT, process.env.TICKETS_FILE), categories: categories() }];
  return names.map((name) => { const pf = path.join(dir, `${name}.json`); const p = fs.existsSync(pf) ? JSON.parse(fs.readFileSync(pf, "utf8")) : {}; return { name, file: path.resolve(ROOT, p.ticketsFile ?? `./data/tickets-${name}.json`), categories: p.categories ?? categories() }; });
}
// TICKETS_BACKEND=sqlite → one board over the one database (all profiles write to it); otherwise one JSON file per profile.
const SQLITE = process.env.TICKETS_BACKEND === "sqlite";
const boards = SQLITE
  ? [{ name: "sqlite", file: path.resolve(ROOT, process.env.TICKETS_DB ?? "./data/tickets.sqlite"), categories: [...new Set(resolveBoards().flatMap((b) => b.categories))] }]
  : resolveBoards();
const backends = Object.fromEntries(boards.map((b) => [b.name, SQLITE ? new SqliteBackend(b.file) : new FileBackend(b.file)]));
/** For the tests: which boards this process resolved. */
export const boardsForTest = () => boards;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

async function board(b: { name: string; file: string; categories: string[] }): Promise<string> {
  const all = await backends[b.name].listAll();
  const rows = all.map((t) => `<tr><td><b>${esc(t.id)}</b></td><td>${esc(t.state)}</td><td>${esc(t.category)}</td><td>${esc(t.summary)}<div class=small>${esc(t.email)} · ${esc(t.createdAt.slice(0, 16).replace("T", " "))}${t.priority ? " · " + esc(t.priority) : ""}</div>${t.lastComment ? `<div class=cmt>↩ ${esc(t.lastComment)}</div>` : ""}</td>
<td><form method=post action=comment class=inline><input type=hidden name=board value="${esc(b.name)}"><input type=hidden name=id value="${esc(t.id)}"><input name=text placeholder="Reply as the team…" size=28 required> <button>Comment</button></form>
<form method=post action=state class=inline><input type=hidden name=board value="${esc(b.name)}"><input type=hidden name=id value="${esc(t.id)}"><input type=hidden name=state value="${t.state === "open" ? "closed" : "open"}"><button>${t.state === "open" ? "Close" : "Reopen"}</button></form></td></tr>`).join("");
  return `<section><h2>${esc(b.name)} <span class=small>(${esc(path.relative(ROOT, b.file))})</span></h2>
<table><tr><th>Id</th><th>State</th><th>Category</th><th>Summary</th><th>Actions</th></tr>${rows || "<tr><td colspan=5>No tickets yet.</td></tr>"}</table>
<details><summary>File a new ticket in <b>${esc(b.name)}</b></summary><form method=post action=create><input type=hidden name=board value="${esc(b.name)}">
<label>Email <input type=text name=email required></label>
<label>Category <select name=category>${b.categories.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
 Priority <select name=priority><option value="">(none)</option><option>low</option><option>medium</option><option>high</option><option>critical</option></select></label>
<label>Summary (≤120 chars) <input type=text name=summary maxlength=120 required></label>
<label>Description <textarea name=description rows=3 required></textarea></label>
<button>Create ticket</button></form></details></section>`;
}

async function page(msg = ""): Promise<string> {
  const sections = (await Promise.all(boards.map(board))).join("\n");
  return `<!doctype html><meta charset=utf-8><title>Tickets (local)</title>
<style>body{font:14px/1.45 system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#1b1f24}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d9dee5;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f3f6fa}.small{color:#5b6470;font-size:12px;font-weight:normal}.cmt{background:#eaf7ee;padding:3px 6px;margin-top:4px;border-radius:3px}form.inline{display:inline-block;margin:0 0 4px}details{margin:8px 0 24px}label{display:block;margin:6px 0}input[type=text],textarea{width:100%}.msg{background:#fff6e0;padding:6px 10px;border-radius:3px}h2{margin:22px 0 6px;font-size:17px}</style>
<h1>Tickets <span class=small>— one board per profile (${esc(boards.map((b) => b.name).join(", "))}); set TICKETS_FILE for a single file</span></h1>
${msg ? `<p class=msg>${esc(msg)}</p>` : ""}
${sections}
<p class=small>The agent writes to the same files when <code>TICKETS_BACKEND=file</code>: a ticket it files appears in its profile's board after a refresh; a reply you type here shows up when the user asks for an update.</p>`;
}

function form(req: http.IncomingMessage): Promise<Record<string, string>> {
  return new Promise((res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => res(Object.fromEntries(new URLSearchParams(b)))); });
}

export function createTicketsHandler() {
  return async function handle(req: http.IncomingMessage, res: http.ServerResponse, prefix = "/"): Promise<void> {
    const send = (html: string, code = 200) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8" }); res.end(html); };
    const route = (req.url ?? "/").split("?")[0].slice(prefix.length - 1); // "/create" whatever the mount point
    try {
      if (req.method === "GET") return send(await page());
      const f = await form(req);
      const backend = backends[f.board]; if (!backend) return send(await page(`Unknown board "${f.board}".`), 400);
      process.env.TICKET_CATEGORIES = boards.find((b) => b.name === f.board)!.categories.join(","); // validateInput reads the env
      if (route === "/create") { const t = await backend.create({ email: f.email, summary: f.summary, description: f.description, category: f.category, priority: (f.priority || undefined) as any }); return send(await page(`Created ${t.id} in ${f.board}.`)); }
      if (route === "/comment") { await backend.comment(f.id, f.text); return send(await page(`Comment added to ${f.id} (${f.board}).`)); }
      if (route === "/state") { await backend.setState(f.id, f.state as "open" | "closed"); return send(await page(`${f.id} (${f.board}) is now ${f.state}.`)); }
      return send("Not found", 404);
    } catch (e: any) { return send(await page(e instanceof TicketError ? e.message : `Error: ${e?.message ?? e}`), 400); }
  };
}

// Standalone mode: `node mcp-server/dist/ticketsWeb.js` (what `npm run tickets-web` does).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const handle = createTicketsHandler();
  http.createServer((req, res) => { handle(req, res, "/"); }).listen(PORT, process.env.TICKETS_WEB_HOST ?? "127.0.0.1", () => console.log(`Tickets web app: http://localhost:${PORT}  boards: ${boards.map((b) => `${b.name} → ${path.relative(ROOT, b.file)}`).join(" · ")}`));
}
