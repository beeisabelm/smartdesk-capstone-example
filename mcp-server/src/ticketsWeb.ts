// A tiny local "ticketing system" for demos: lists tickets from data/tickets.json, lets you file one from a
// form, add a comment (the team replying) and close it. Same file the agent writes to with TICKETS_BACKEND=file,
// so a ticket the agent creates appears here, and a comment you add here shows up in the agent's status check.
// No dependencies, no auth — localhost only. Start: `npm run tickets-web` → http://localhost:3344
import http from "node:http";
import { FileBackend, TicketError, categories } from "./tickets.js";

const PORT = Number(process.env.TICKETS_WEB_PORT ?? 3344);
const file = process.env.TICKETS_FILE ?? "./data/tickets.json";
const backend = new FileBackend(file);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

async function page(msg = ""): Promise<string> {
  const all = await backend.listAll();
  const cats = categories();
  const rows = all.map((t) => `<tr><td><b>${esc(t.id)}</b></td><td>${esc(t.state)}</td><td>${esc(t.category)}</td><td>${esc(t.summary)}<div class=small>${esc(t.email)} · ${esc(t.createdAt.slice(0, 16).replace("T", " "))}${t.priority ? " · " + esc(t.priority) : ""}</div>${t.lastComment ? `<div class=cmt>↩ ${esc(t.lastComment)}</div>` : ""}</td>
<td><form method=post action=/comment class=inline><input type=hidden name=id value="${esc(t.id)}"><input name=text placeholder="Reply as the team…" size=28 required> <button>Comment</button></form>
<form method=post action=/state class=inline><input type=hidden name=id value="${esc(t.id)}"><input type=hidden name=state value="${t.state === "open" ? "closed" : "open"}"><button>${t.state === "open" ? "Close" : "Reopen"}</button></form></td></tr>`).join("");
  return `<!doctype html><meta charset=utf-8><title>Tickets (local)</title>
<style>body{font:14px/1.45 system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#1b1f24}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d9dee5;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f3f6fa}.small{color:#5b6470;font-size:12px}.cmt{background:#eaf7ee;padding:3px 6px;margin-top:4px;border-radius:3px}form.inline{display:inline-block;margin:0 0 4px}fieldset{border:1px solid #d9dee5;margin:16px 0}label{display:block;margin:6px 0}input[type=text],textarea{width:100%}.msg{background:#fff6e0;padding:6px 10px;border-radius:3px}</style>
<h1>Tickets <span class=small>(local file: ${esc(file)})</span></h1>
${msg ? `<p class=msg>${esc(msg)}</p>` : ""}
<table><tr><th>Id</th><th>State</th><th>Category</th><th>Summary</th><th>Actions</th></tr>${rows || "<tr><td colspan=5>No tickets yet.</td></tr>"}</table>
<fieldset><legend>File a new ticket</legend><form method=post action=/create>
<label>Email <input type=text name=email required></label>
<label>Category <select name=category>${cats.map((c) => `<option>${esc(c)}</option>`).join("")}</select>
 Priority <select name=priority><option value="">(none)</option><option>low</option><option>medium</option><option>high</option><option>critical</option></select></label>
<label>Summary (≤120 chars) <input type=text name=summary maxlength=120 required></label>
<label>Description <textarea name=description rows=3 required></textarea></label>
<button>Create ticket</button></form></fieldset>
<p class=small>The agent writes to the same file when <code>TICKETS_BACKEND=file</code>. Refresh after a chat turn to see its ticket; add a comment here and ask the agent "any update on my ticket?".</p>`;
}

function form(req: http.IncomingMessage): Promise<Record<string, string>> {
  return new Promise((res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => res(Object.fromEntries(new URLSearchParams(b)))); });
}

http.createServer(async (req, res) => {
  const send = (html: string, code = 200) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8" }); res.end(html); };
  try {
    if (req.method === "GET") return send(await page());
    const f = await form(req);
    if (req.url === "/create") { const t = await backend.create({ email: f.email, summary: f.summary, description: f.description, category: f.category, priority: (f.priority || undefined) as any }); return send(await page(`Created ${t.id}.`)); }
    if (req.url === "/comment") { await backend.comment(f.id, f.text); return send(await page(`Comment added to ${f.id}.`)); }
    if (req.url === "/state") { await backend.setState(f.id, f.state as "open" | "closed"); return send(await page(`${f.id} is now ${f.state}.`)); }
    return send("Not found", 404);
  } catch (e: any) { return send(await page(e instanceof TicketError ? e.message : `Error: ${e?.message ?? e}`), 400); }
}).listen(PORT, "127.0.0.1", () => console.log(`Tickets web app: http://localhost:${PORT}  (file ${file}, categories ${categories().join(", ")})`));
