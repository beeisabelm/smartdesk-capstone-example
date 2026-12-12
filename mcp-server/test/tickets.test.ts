import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryBackend, GitHubBackend, TicketError, validateInput } from "../src/tickets.js";

const input = { email: "jane@nimbusworks.example", summary: "Monitor flickering", description: "Flickers for two days", category: "it" as const };

test("validateInput rejects bad email, empty summary, bad category", () => {
  assert.throws(() => validateInput({ ...input, email: "nope" }), TicketError);
  assert.throws(() => validateInput({ ...input, summary: " " }), TicketError);
  assert.throws(() => validateInput({ ...input, category: "ops" as any }), TicketError);
});

test("MemoryBackend create/list/get round-trip, scoped by email, case-insensitive", async () => {
  const b = new MemoryBackend(false);
  const t = await b.create(input);
  assert.equal(t.id, "MEM-1");
  assert.equal((await b.listByEmail("JANE@nimbusworks.example")).length, 1);
  assert.equal((await b.listByEmail("bob@nimbusworks.example")).length, 0);
  b.comment("MEM-1", "Replacement ordered");
  assert.equal((await b.get("MEM-1"))!.lastComment, "Replacement ordered");
  assert.equal(await b.get("MEM-9"), null);
});

test("MemoryBackend failure injection surfaces a typed 'unavailable' error (OPS-2)", async () => {
  const b = new MemoryBackend(true);
  await assert.rejects(b.create(input), (e: any) => e instanceof TicketError && e.kind === "unavailable");
});

test("GitHubBackend builds the right request and maps the issue; 401 → auth error", async () => {
  const calls: any[] = [];
  const fakeFetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    if (init.method === "POST") return new Response(JSON.stringify({ number: 42, html_url: "https://github.com/o/r/issues/42", state: "open", title: input.summary, labels: [{ name: "helpdesk" }, { name: "it" }], created_at: "2026-12-12T00:00:00Z", comments: 0 }), { status: 201 });
    return new Response(JSON.stringify([{ number: 42, html_url: "u", state: "open", title: "t", labels: [{ name: "hr" }], created_at: "x", comments: 0, body: "Employee: jane@nimbusworks.example\n..." }, { number: 43, html_url: "u", state: "open", title: "t2", labels: [], created_at: "x", comments: 0, body: "Employee: bob@x.example" }]), { status: 200 });
  }) as unknown as typeof fetch;
  const b = new GitHubBackend("o/r", "tok", fakeFetch);
  const t = await b.create(input);
  assert.equal(t.id, "#42");
  const body = JSON.parse(calls[0].init.body);
  assert.match(body.body, /^Employee: jane@nimbusworks\.example/);
  assert.deepEqual(body.labels, ["helpdesk", "it"]);
  assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
  const mine = await b.listByEmail("jane@nimbusworks.example");
  assert.equal(mine.length, 1); assert.equal(mine[0].category, "hr");

  const denied = new GitHubBackend("o/r", "bad", (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch);
  await assert.rejects(denied.create(input), (e: any) => e instanceof TicketError && e.kind === "auth");
  assert.throws(() => new GitHubBackend("not-a-repo", "t"), TicketError);
});

test("FileBackend persists tickets across instances and supports status + comments", async () => {
  const os = await import("node:os"); const path = await import("node:path"); const fs = await import("node:fs/promises");
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "sd-")), "tickets.json");
  const { FileBackend } = await import("../src/tickets.js");
  const a = new FileBackend(file);
  const t = await a.create({ email: "Pat@nimbus.example", summary: "Monitor flickers", description: "Every few minutes", category: "it" });
  assert.equal(t.id, "LOCAL-1");
  await a.comment("LOCAL-1", "Replacement cable on its way");
  const b = new FileBackend(file); // fresh instance = new process
  const mine = await b.listByEmail("pat@nimbus.example");
  assert.equal(mine.length, 1); assert.equal(mine[0].lastComment, "Replacement cable on its way");
  assert.equal(await b.get("LOCAL-9"), null);
  assert.equal((await b.listByEmail("other@nimbus.example")).length, 0);
});
