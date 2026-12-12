// LLM factory (ADR-0001). Follows the course convention: OPENAI_API_KEY is read from the environment first
// (.env never overrides a system-wide variable), optional OPENAI_CHAT_MODEL / OPENAI_EMBEDDING_MODEL overrides.
// Provider is chosen by LLM_PROVIDER, or auto-detected from whichever key is present. Fails fast with the
// exact variables to set.
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

export type Provider = "openai" | "anthropic" | "azure";

export function detectProvider(env = process.env): Provider {
  const p = env.LLM_PROVIDER?.toLowerCase();
  if (p === "openai" || p === "anthropic" || p === "azure") return p;
  if (env.OPENAI_API_KEY) return "openai";
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  if (env.AZURE_OPENAI_API_KEY) return "azure";
  throw new Error("No model credentials found. Set OPENAI_API_KEY (the program-provided key), or ANTHROPIC_API_KEY, or the AZURE_OPENAI_* variables. See .env.example.");
}

export async function makeLlm(env = process.env): Promise<BaseChatModel> {
  const provider = detectProvider(env);
  if (provider === "openai") {
    if (!env.OPENAI_API_KEY) throw new Error("Missing OPENAI_API_KEY. See .env.example.");
    const { ChatOpenAI } = await import("@langchain/openai");
    // The Interview Kickstart key serves an allowlist (gpt-4o-mini, gpt-4o, embeddings, whisper-1, tts-1 as of Sep 2026).
    // gpt-4o-mini is the sensible default; override with OPENAI_CHAT_MODEL. Never hardcode a model name in code.
    return new ChatOpenAI({ model: env.OPENAI_CHAT_MODEL ?? "gpt-4o-mini", temperature: 0, maxRetries: 6, timeout: 60_000 });
  }
  if (provider === "anthropic") {
    if (!env.ANTHROPIC_API_KEY) throw new Error("Missing ANTHROPIC_API_KEY. See .env.example.");
    const { ChatAnthropic } = await import("@langchain/anthropic");
    return new ChatAnthropic({ model: env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5", temperature: 0, maxRetries: 6, maxTokens: 1024 });
  }
  const missing = ["AZURE_OPENAI_API_KEY", "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_DEPLOYMENT"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing ${missing.join(", ")} for LLM_PROVIDER=azure. See .env.example.`);
  const { AzureChatOpenAI } = await import("@langchain/openai");
  return new AzureChatOpenAI({ temperature: 0, maxRetries: 6, azureOpenAIApiKey: env.AZURE_OPENAI_API_KEY, azureOpenAIEndpoint: env.AZURE_OPENAI_ENDPOINT, azureOpenAIApiDeploymentName: env.AZURE_OPENAI_DEPLOYMENT, azureOpenAIApiVersion: env.AZURE_OPENAI_API_VERSION ?? "2024-10-21" });
}
