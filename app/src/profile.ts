// Profiles = the domains the assistant can serve: name, scope, ticket categories, knowledge-base folder, ticket file.
// Files live in ../profiles/*.json. SMARTDESK_PROFILE selects them:
//   "auto" (default) — every profile in the folder; the graph's router picks one per question
//   "capstone"       — pin one profile (no routing)
//   "nimbus,copilot" — a comma-separated subset, routed
// KB_DIR / TICKET_CATEGORIES / TICKETS_FILE in the environment still override the profile's values when exactly one profile is active.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Profile {
  name: string; assistantName: string; orgName: string; domain: string; audience: string; team: string;
  scope: string; ticketNoun: string; categories: string[]; kbDir: string; ticketsFile: string; emailPrompt: string; banner: string;
  /** Short line the router shows the model when retrieval is inconclusive. */
  routeHint?: string;
  /** Optional gate-1 retrieval-confidence threshold for this profile (default: CONFIDENCE_THRESHOLD env / 0.45). */
  threshold?: number;
  /** Quick questions the web chat offers on an empty conversation. */
  suggestions?: string[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
const DIR = path.join(ROOT, "profiles");

export function listProfileNames(): string[] {
  return fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

function read(name: string): Profile {
  const file = path.join(DIR, `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`Unknown profile "${name}" — expected ${file} (available: ${listProfileNames().join(", ")})`);
  const p = JSON.parse(fs.readFileSync(file, "utf8")) as Profile;
  p.kbDir = path.resolve(ROOT, p.kbDir);
  p.ticketsFile = path.resolve(ROOT, p.ticketsFile ?? `./data/tickets-${p.name}.json`);
  return p;
}

export function loadProfiles(spec = process.env.SMARTDESK_PROFILE ?? "auto"): Profile[] {
  const names = spec.trim().toLowerCase() === "auto" ? listProfileNames() : spec.split(",").map((s) => s.trim()).filter(Boolean);
  const ps = names.map(read);
  if (ps.length === 1) { // single-profile mode honours the plain env overrides
    if (process.env.KB_DIR) ps[0].kbDir = path.resolve(ROOT, process.env.KB_DIR);
    if (process.env.TICKET_CATEGORIES) ps[0].categories = process.env.TICKET_CATEGORIES.split(",").map((s) => s.trim()).filter(Boolean);
    if (process.env.TICKETS_FILE) ps[0].ticketsFile = path.resolve(ROOT, process.env.TICKETS_FILE);
  }
  return ps;
}

/** Environment for a profile's MCP server process. */
export function serverEnv(p: Profile): Record<string, string> {
  return { ...(process.env as Record<string, string>), KB_DIR: p.kbDir, TICKET_CATEGORIES: p.categories.join(","), TICKETS_FILE: p.ticketsFile };
}

export const profiles: Profile[] = loadProfiles();
/** The first (or only) profile — the default before the router has spoken. */
export const profile: Profile = profiles[0];
