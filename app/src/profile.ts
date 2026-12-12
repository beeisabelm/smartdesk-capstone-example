// Profile = the domain the assistant serves (org name, scope, ticket categories, knowledge-base folder).
// Selected by SMARTDESK_PROFILE (default "nimbus"); files live in ../profiles/*.json. The profile only
// supplies defaults: KB_DIR and TICKET_CATEGORIES set in the environment still win (same rule as the keys).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface Profile {
  name: string; assistantName: string; orgName: string; domain: string; audience: string; team: string;
  scope: string; ticketNoun: string; categories: string[]; kbDir: string; emailPrompt: string; banner: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadProfile(name = process.env.SMARTDESK_PROFILE ?? "nimbus"): Profile {
  const file = path.resolve(here, "../../profiles", `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`Unknown SMARTDESK_PROFILE "${name}" — expected ${file}`);
  const p = JSON.parse(fs.readFileSync(file, "utf8")) as Profile;
  if (!process.env.KB_DIR) process.env.KB_DIR = path.resolve(here, "../..", p.kbDir);
  if (!process.env.TICKET_CATEGORIES) process.env.TICKET_CATEGORIES = p.categories.join(",");
  return p;
}

export const profile: Profile = loadProfile();
