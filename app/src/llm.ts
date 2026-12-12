// LLM factory (ADR-0001). Provider chosen by LLM_PROVIDER; fails fast with the exact variables to set.
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

export async function makeLlm(env = process.env): Promise<BaseChatModel> {
  const provider = (env.LLM_PROVIDER ?? "anthropic").toLowerCase();
  if (provider === "anthropic") {
    if (!env.ANTHROPIC_API_KEY) throw new Error("Missing ANTHROPIC_API_KEY (or set LLM_PROVIDER=azure with AZURE_OPENAI_* variables). See .env.example.");
    const { ChatAnthropic } = await import("@langchain/anthropic");
    return new ChatAnthropic({ model: env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5", temperature: 0, maxRetries: 6, maxTokens: 1024 });
  }
  if (provider === "azure") {
    const missing = ["AZURE_OPENAI_API_KEY", "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_DEPLOYMENT"].filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing ${missing.join(", ")} for LLM_PROVIDER=azure. See .env.example.`);
    const { AzureChatOpenAI } = await import("@langchain/openai");
    return new AzureChatOpenAI({ temperature: 0, maxRetries: 6, azureOpenAIApiKey: env.AZURE_OPENAI_API_KEY, azureOpenAIEndpoint: env.AZURE_OPENAI_ENDPOINT, azureOpenAIApiDeploymentName: env.AZURE_OPENAI_DEPLOYMENT, azureOpenAIApiVersion: env.AZURE_OPENAI_API_VERSION ?? "2024-10-21" });
  }
  throw new Error(`Unknown LLM_PROVIDER=${provider}; use anthropic or azure.`);
}
