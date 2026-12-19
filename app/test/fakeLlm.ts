// A keyword-driven stand-in for the model: enough to exercise every graph path (answer, escalate, confirm, status,
// smalltalk) without a key or network. Used by server.test.ts and by `npm run web:demo` (UI preview / rehearsal).
// It answers the structured-output calls by schema name, so it follows the graph's contract rather than the prompts.
import { FakeListChatModel } from "@langchain/core/utils/testing";

export function fakeLlm() {
  const m = new FakeListChatModel({ responses: ["ok"] });
  (m as any).withStructuredOutput = (_schema: unknown, opts?: { name?: string }) => ({
    invoke: async (messages: any[]) => {
      const last = String(messages[messages.length - 1]?.content ?? "");
      const human = [...messages].reverse().find((x) => x._getType?.() === "human")?.content?.toString() ?? last;
      const t = human.toLowerCase();
      switch (opts?.name) {
        case "route": return { profile: /capstone|demo|rubric|submit|pattern/.test(t) ? "capstone" : "nimbus", reason: "keywords" };
        case "classify":
          if (/ticket|status|update/.test(t)) return { intent: "ticket_status", email: null };
          if (/^(hi|hello|hey|thanks)/.test(t)) return { intent: "greeting", email: null };
          if (/weather|football|recipe/.test(t)) return { intent: "out_of_scope", email: null };
          return { intent: "question", email: null };
        case "answer": {
          // Pretend the context is insufficient for "paternity" (gate 2) — the DEMO_SCRIPT scenario.
          if (/paternity/.test(t)) return { answer: "", sufficient: false, source: "" };
          const ctx = last.match(/\[1\] (.+?) ›/)?.[1] ?? "the handbook";
          const snippet = last.split("\n").slice(4, 7).join(" ").replace(/\s+/g, " ").slice(0, 220);
          return { answer: `From **${ctx}**: ${snippet}…`, sufficient: true, source: ctx };
        }
        case "draft_ticket": return { summary: human.slice(0, 100), description: `User reported: "${human}". No matching article in the knowledge base.`, category: /capstone|rubric|submit/.test(t) ? "course" : /laptop|monitor|wifi|vpn|password/.test(t) ? "it" : "hr", priority: /urgent|down|broken/.test(t) ? "high" : "medium" };
        case "write_article": {
          // First draft deliberately thin (the critic sends it back once); the revision carries the team's reply.
          const revised = /Previous draft was rejected/.test(human);
          const m = human.match(/Ticket (\S+) \(([^)]+)\): (.+)\nTeam's reply: (.+)/);
          const summary = m?.[3] ?? "the question", reply = m?.[4] ?? "", category = m?.[2] ?? "hr";
          return { title: summary.replace(/[?.]$/, "").slice(0, 60), category, tags: summary.toLowerCase().split(/\W+/).filter((w: string) => w.length > 3).slice(0, 6),
            body: revised ? `${summary}\n\n## What the policy says\n${reply}\n\n## How to request it\nAsk HR through the portal; they confirm within two working days.` : `${summary}\n\n## Answer\nSee HR.` };
        }
        case "critic_verdict": {
          const thin = /## Answer\nSee HR\./.test(last);
          return thin ? { status: "NEEDS_REVISION", accuracy: 4, clarity: 3, format: 5, notes: "Too thin: include what the team actually said and a how-to section." }
                      : { status: "APPROVED", accuracy: 9, clarity: 8, format: 9, notes: "Accurate to the reply, clear sections." };
        }
        default: return {};
      }
    },
  });
  return m as any;
}
