---
title: 2026 reality check: retired models, deprecated libraries, services
category: project
tags: [retired, deprecated, gpt-4, dall-e, gemini 2.0, groq, llama, create_react_agent, langgraph-supervisor, chroma, chainlit, langsmith, tavily, 2026]
updated: 2026-12-12
---
# 2026 reality check: retired models, deprecated libraries, services

The project briefs were written for an older stack. Checked Dec 2 and Dec 12, 2026.

## Models named in the briefs that are gone
GPT-4 and gpt-4-turbo-preview are retired. gpt-4o and gpt-4o-mini retire on Jan 14, 2027 (they cover this course; keep the name in config). DALL-E 2 and 3 are gone; gpt-image-1 is gone and gpt-image-2.x needs an org-verified account. Gemini 2.0 Flash is shut down; the current free-tier Gemini allows only about 20 requests a day. Groq retired llama-3.3-70b; the free openai/gpt-oss-120b is the usable replacement. Nova Canvas on AWS is retired (use Stability on Bedrock).

## Libraries
LangGraph `create_react_agent` is deprecated in favour of `create_agent`; `langgraph-supervisor` is unmaintained — build your supervisor as a node you understand. Gradio is 6.x now; the reference repos pin 5.29. Chainlit is archived; use Gradio or Streamlit.

## Services
Chroma Cloud is shutting down (reads end Dec 22) — local Chroma and FAISS are fine. Jira API tokens now expire within a year. Notion's hosted MCP requires OAuth. Trello needs a Power-Up. GitHub Issues, ClickUp and Linear are low-friction. Tavily gives 1,000 free credits; Exa $10 free with no card; SerpAPI 250 a month. Alpha Vantage: 25 requests a day. LangSmith's Developer plan gives 5,000 traces. Hosted LangGraph deployment is not free. All nine HuggingFace datasets named in the #5 brief still exist; the Chinook database download is live.
