// Ticket backends (ADR-0004). The MCP server owns the token; the agent never sees it.
// `MemoryBackend` keeps tests offline; `FileBackend` persists tickets in a local JSON file (no GitHub needed); `GitHubBackend` is the real integration.

export type Category = string;
/** Ticket categories come from TICKET_CATEGORIES (comma-separated; default "it,hr") so the same code serves other domains (see profiles/). */
export function categories(env = process.env): string[] {
  return (env.TICKET_CATEGORIES ?? "it,hr").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export type Priority = "low" | "medium" | "high" | "critical";

export interface TicketInput {
  email: string;
  summary: string;
  description: string;
  category: Category;
  priority?: Priority;
}

export interface Ticket {
  id: string;            // "#42" for GitHub, "MEM-1" for memory
  url: string;
  state: "open" | "closed";
  summary: string;
  category: Category;
  priority?: Priority;
  createdAt: string;
  lastComment?: string;
}

export interface TicketBackend {
  create(input: TicketInput): Promise<Ticket>;
  listByEmail(email: string): Promise<Ticket[]>;
  /** Every ticket, newest first (the board and the KB Studio); backends that cannot list everything may omit it. */
  listAll?(): Promise<(Ticket & { email: string })[]>;
  get(id: string): Promise<Ticket | null>;
}

export class TicketError extends Error {
  constructor(message: string, public readonly kind: "auth" | "unavailable" | "validation" | "not_found") { super(message); }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateInput(i: TicketInput): void {
  if (!EMAIL.test(i.email)) throw new TicketError("A valid employee email is required.", "validation");
  if (!i.summary?.trim() || i.summary.length > 120) throw new TicketError("Summary is required (max 120 chars).", "validation");
  if (!i.description?.trim()) throw new TicketError("Description is required.", "validation");
  const cats = categories();
  if (!cats.includes(i.category)) throw new TicketError(`Category must be one of: ${cats.join(", ")}.`, "validation");
}

/** In-memory backend. Set MEMORY_FAIL=1 to simulate an outage (OPS-2 tests, the demo failure scenario). */
export class MemoryBackend implements TicketBackend {
  private seq = 0;
  private tickets: (Ticket & { email: string })[] = [];
  constructor(private readonly failures = process.env.MEMORY_FAIL === "1") {}
  async create(input: TicketInput): Promise<Ticket> {
    validateInput(input);
    if (this.failures) throw new TicketError("Ticketing system unavailable (simulated).", "unavailable");
    const t = { id: `MEM-${++this.seq}`, url: `memory://tickets/${this.seq}`, state: "open" as const, summary: input.summary, category: input.category, priority: input.priority, createdAt: new Date().toISOString(), email: input.email.toLowerCase() };
    this.tickets.push(t);
    return strip(t);
  }
  async listByEmail(email: string): Promise<Ticket[]> {
    if (this.failures) throw new TicketError("Ticketing system unavailable (simulated).", "unavailable");
    return this.tickets.filter((t) => t.email === email.toLowerCase()).map(strip);
  }
  async get(id: string): Promise<Ticket | null> {
    const t = this.tickets.find((x) => x.id === id);
    return t ? strip(t) : null;
  }
  /** Test helper: add a comment to simulate the help desk responding. */
  comment(id: string, text: string) { const t = this.tickets.find((x) => x.id === id); if (t) t.lastComment = text; }
  async listAll(): Promise<(Ticket & { email: string })[]> { return this.tickets.slice().reverse(); }
}
const strip = ({ email: _e, ...t }: Ticket & { email: string }): Ticket => t;

/** Local file backend: tickets persist in a JSON file (default ./data/tickets.json). No network, no token.
 *  Good for rehearsal and for learners without a GitHub PAT; graded as a mock (partial marks) — the real tracker is GitHubBackend. */
export class FileBackend implements TicketBackend {
  constructor(private readonly path = process.env.TICKETS_FILE ?? "./data/tickets.json") {}
  private async load(): Promise<(Ticket & { email: string })[]> {
    const fs = await import("node:fs/promises");
    try { return JSON.parse(await fs.readFile(this.path, "utf8")); } catch (e: any) { if (e?.code === "ENOENT") return []; throw new TicketError(`Cannot read ${this.path}: ${e?.message ?? e}`, "unavailable"); }
  }
  private async save(all: (Ticket & { email: string })[]): Promise<void> {
    const fs = await import("node:fs/promises"); const path = await import("node:path");
    await fs.mkdir(path.dirname(this.path), { recursive: true });
    await fs.writeFile(this.path, JSON.stringify(all, null, 2));
  }
  async create(input: TicketInput): Promise<Ticket> {
    validateInput(input);
    const all = await this.load();
    const n = all.length + 1;
    const t = { id: `LOCAL-${n}`, url: `file://${this.path}#${n}`, state: "open" as const, summary: input.summary, category: input.category, priority: input.priority, createdAt: new Date().toISOString(), email: input.email.toLowerCase() };
    all.push(t); await this.save(all);
    return strip(t);
  }
  async listByEmail(email: string): Promise<Ticket[]> {
    return (await this.load()).filter((t) => t.email === email.toLowerCase()).map(strip);
  }
  async get(id: string): Promise<Ticket | null> {
    const t = (await this.load()).find((x) => x.id === id);
    return t ? strip(t) : null;
  }
  /** Add a comment to a ticket (the team responding). Used by the tickets web app (`npm run tickets-web`). */
  async comment(id: string, text: string): Promise<void> {
    const all = await this.load(); const t = all.find((x) => x.id === id);
    if (!t) throw new TicketError(`No ticket ${id}`, "not_found");
    t.lastComment = text; await this.save(all);
  }
  async setState(id: string, state: "open" | "closed"): Promise<void> {
    const all = await this.load(); const t = all.find((x) => x.id === id);
    if (!t) throw new TicketError(`No ticket ${id}`, "not_found");
    t.state = state; await this.save(all);
  }
  /** Everything, newest first (web app). */
  async listAll(): Promise<(Ticket & { email: string })[]> { return (await this.load()).slice().reverse(); }
}

/** GitHub Issues backend. Tickets are issues labelled `helpdesk` + category; the body starts with "Employee: <email>". */
/**
 * SQLite backend (node:sqlite, built into Node 22.13+; no package). Same interface as the file backend, but a real
 * database: concurrent writers are safe, and "move it to RDS" is the same class shape with a Postgres driver.
 * TICKETS_BACKEND=sqlite  TICKETS_DB=./data/tickets.sqlite
 */
export class SqliteBackend implements TicketBackend {
  private db: any;
  constructor(private readonly file = process.env.TICKETS_DB ?? "./data/tickets.sqlite") {}
  private async open() {
    if (this.db) return this.db;
    const { DatabaseSync } = await import("node:sqlite" as string);
    const fs = await import("node:fs"); const path = await import("node:path");
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    this.db.exec(`CREATE TABLE IF NOT EXISTS tickets (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, email TEXT, summary TEXT, category TEXT, priority TEXT, state TEXT, createdAt TEXT, lastComment TEXT)`);
    return this.db;
  }
  private row = (r: any): Ticket & { email: string } => ({ id: r.id, url: `sqlite://${this.file}#${r.id}`, state: r.state, summary: r.summary, category: r.category, priority: r.priority ?? undefined, createdAt: r.createdAt, email: r.email, ...(r.lastComment ? { lastComment: r.lastComment } : {}) });
  async create(input: TicketInput): Promise<Ticket> {
    validateInput(input);
    const db = await this.open();
    const n = (db.prepare("SELECT COALESCE(MAX(n),0)+1 AS n FROM tickets").get() as any).n;
    const t = { id: `DB-${n}`, email: input.email.toLowerCase(), summary: input.summary, category: input.category, priority: input.priority ?? null, state: "open", createdAt: new Date().toISOString() };
    db.prepare("INSERT INTO tickets (id,email,summary,category,priority,state,createdAt) VALUES (?,?,?,?,?,?,?)").run(t.id, t.email, t.summary, t.category, t.priority, t.state, t.createdAt);
    return strip(this.row(t));
  }
  async listByEmail(email: string): Promise<Ticket[]> { const db = await this.open(); return db.prepare("SELECT * FROM tickets WHERE email = ? ORDER BY n DESC").all(email.toLowerCase()).map((r: any) => strip(this.row(r))); }
  async get(id: string): Promise<Ticket | null> { const db = await this.open(); const r = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id); return r ? strip(this.row(r)) : null; }
  async comment(id: string, text: string): Promise<void> { const db = await this.open(); if (!db.prepare("UPDATE tickets SET lastComment = ? WHERE id = ?").run(text, id).changes) throw new TicketError(`No ticket ${id}`, "not_found"); }
  async setState(id: string, state: "open" | "closed"): Promise<void> { const db = await this.open(); if (!db.prepare("UPDATE tickets SET state = ? WHERE id = ?").run(state, id).changes) throw new TicketError(`No ticket ${id}`, "not_found"); }
  async listAll(): Promise<(Ticket & { email: string })[]> { const db = await this.open(); return db.prepare("SELECT * FROM tickets ORDER BY n DESC").all().map((r: any) => this.row(r)); }
}

export class GitHubBackend implements TicketBackend {
  private readonly base: string;
  constructor(private readonly repo: string, private readonly token: string, private readonly fetchImpl: typeof fetch = fetch) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new TicketError("TICKETS_REPO must be owner/name.", "validation");
    this.base = `https://api.github.com/repos/${repo}`;
  }
  private async call(path: string, init: RequestInit = {}, retry = true): Promise<any> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    if (res.status === 401 || res.status === 403) throw new TicketError(`GitHub rejected the token (${res.status}). Check GITHUB_TOKEN scopes: Issues read/write on ${this.repo}.`, "auth");
    if (res.status === 404) throw new TicketError(`Not found: ${this.repo}${path}`, "not_found");
    if (res.status >= 500 && retry) { await new Promise((r) => setTimeout(r, 800)); return this.call(path, init, false); }
    if (!res.ok) throw new TicketError(`GitHub error ${res.status}`, "unavailable");
    return res.json();
  }
  async create(input: TicketInput): Promise<Ticket> {
    validateInput(input);
    const body = `Employee: ${input.email.toLowerCase()}\nCategory: ${input.category.toUpperCase()}\nPriority: ${input.priority ?? "medium"}\n\n${input.description}\n\n_Filed by SmartDesk AI._`;
    const labels = ["helpdesk", input.category, ...(input.priority ? [`priority:${input.priority}`] : [])];
    const j = await this.call("/issues", { method: "POST", body: JSON.stringify({ title: input.summary, body, labels }) });
    return toTicket(j);
  }
  async listByEmail(email: string): Promise<Ticket[]> {
    const j: any[] = await this.call("/issues?labels=helpdesk&state=all&per_page=100&sort=created&direction=desc");
    const needle = `employee: ${email.toLowerCase()}`;
    const mine = j.filter((i) => !i.pull_request && String(i.body ?? "").toLowerCase().includes(needle));
    return Promise.all(mine.map(async (i) => ({ ...toTicket(i), lastComment: i.comments > 0 ? await this.lastComment(i.number) : undefined })));
  }
  async get(id: string): Promise<Ticket | null> {
    const n = id.replace(/^#/, "");
    try { const i = await this.call(`/issues/${n}`); return { ...toTicket(i), lastComment: i.comments > 0 ? await this.lastComment(i.number) : undefined }; }
    catch (e) { if (e instanceof TicketError && e.kind === "not_found") return null; throw e; }
  }
  private async lastComment(n: number): Promise<string | undefined> {
    const cs: any[] = await this.call(`/issues/${n}/comments?per_page=1&direction=desc`);
    return cs[0]?.body;
  }
}
const toTicket = (i: any): Ticket => ({
  id: `#${i.number}`, url: i.html_url, state: i.state === "closed" ? "closed" : "open", summary: i.title,
  category: (i.labels ?? []).map((l: any) => String(l.name ?? l)).find((n: string) => categories().includes(n)) ?? categories()[0],
  priority: ((i.labels ?? []).map((l: any) => l.name ?? l).find((n: string) => n.startsWith("priority:")) ?? "").replace("priority:", "") || undefined,
  createdAt: i.created_at,
});

export function backendFromEnv(env = process.env): TicketBackend {
  const kind = env.TICKETS_BACKEND ?? "github";
  if (kind === "memory") return new MemoryBackend();
  if (kind === "file") return new FileBackend(env.TICKETS_FILE);
  if (kind === "sqlite") return new SqliteBackend(env.TICKETS_DB);
  if (!env.TICKETS_REPO || !env.GITHUB_TOKEN) throw new TicketError("TICKETS_REPO and GITHUB_TOKEN are required for the github backend (or set TICKETS_BACKEND=file for a local JSON file, or memory).", "auth");
  return new GitHubBackend(env.TICKETS_REPO, env.GITHUB_TOKEN);
}
