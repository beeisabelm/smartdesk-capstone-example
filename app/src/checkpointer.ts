// Where conversation state lives (ADR-0005 step 1).
//   CHECKPOINT_DB unset  → MemorySaver: state dies with the process (fine for the REPL and tests)
//   CHECKPOINT_DB=./data/checkpoints.sqlite → SqliteSaver: every thread survives a restart of the server
// Same graph, same thread ids; only this one object changes. PostgresSaver (RDS) is the same one-line swap.
import { MemorySaver, type BaseCheckpointSaver } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import fs from "node:fs";
import path from "node:path";

export function checkpointerFromEnv(env = process.env): { saver: BaseCheckpointSaver; where: string } {
  const file = env.CHECKPOINT_DB;
  if (!file) return { saver: new MemorySaver(), where: "memory (lost on restart)" };
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  return { saver: SqliteSaver.fromConnString(abs), where: abs };
}
