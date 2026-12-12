# ADR-0002: Sparse keyword retrieval first; dense/hybrid as a measured upgrade

**Status:** accepted · **Date:** 2026-12-12

## Context
The KB is 15 articles (30–50 in a full submission), chunked by heading into roughly 60–150 chunks. Queries are short employee questions. The marking scheme rewards retrieval quality (A.3) and gives bonus marks for hybrid search "with demonstrable improvement".

## Decision
Start with a sparse scorer: BM25-style term weighting over lower-cased tokens with title and tag boosts, implemented in `mcp-server/src/knowledgeBase.ts` (the base scaffold used raw term frequency; BM25 adds length normalisation and IDF, which matters once articles differ in length). No embeddings, no keys, deterministic.

Confidence inputs exported to the agent: top score, gap between #1 and #2, and whether any term matched the title.

## Alternatives considered
- **Dense retrieval (embeddings + cosine)** — better on paraphrases ("I forgot my login" → password reset), but requires an embedding provider (OpenAI embeddings are paid; local MiniLM needs a Python sidecar or ONNX in Node) and makes unit tests non-deterministic.
- **Hybrid with reciprocal-rank fusion** — the right end state; the bonus marks require showing the improvement, which needs the eval set first.

## Consequences
- Paraphrase recall is the known weakness; the eval set includes 4 paraphrased queries to measure it.
- Upgrade path: add `denseSearch()` behind the same `search_kb` tool, fuse with RRF, re-run `EVALUATION.md`, keep whichever wins. Nothing in the agent changes.
