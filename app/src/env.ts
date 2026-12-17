// Loads the repository-root .env (not the current working directory's), without overriding variables that are
// already set in the environment — the course convention: a key set system-wide wins over the file.
// Import this FIRST in any entry point (cli, doctor) so profile.ts and the MCP child process see the values.
import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(here, "../../.env");
const r = config({ path: rootEnv, override: false });
export const ENV_FILE = rootEnv;
export const ENV_LOADED = !r.error;
