# ADR-0003: Escalate on (retrieval confidence < τ) OR (model self-check says insufficient)

**Status:** accepted · **Date:** 2026-12-12

## Context
The brief calls this "the critical design decision" (§2.1.3). Options: retrieval-score threshold, LLM self-assessment, no-retrieval fallback, or a combination with human confirmation.

## Decision
Two gates, either of which escalates:
1. **Retrieval gate.** `confidence = normalise(topScore / queryTerms) + gapBonus + titleBonus`; escalate when `confidence < τ` (τ = 0.45 after tuning on the eval set — see EVALUATION.md §4 for the 0.35 baseline and why per-query-term normalisation was needed) or when no chunk matched.
2. **Model gate.** The answer prompt asks for structured output `{answer, sufficient: boolean, source}`; `sufficient=false` escalates even when retrieval looked fine (handles "the article exists but doesn't cover this sub-question").

Escalation always goes through the human-in-the-loop confirmation (ESC-2); the agent never files a ticket on its own.

## Alternatives considered
- **Threshold only** — fast and cheap, but a keyword hit on "leave" answers a question about *parental* leave with the *sick* leave article.
- **Self-check only** — models are over-confident with plausible context; and it costs a call even when retrieval returned nothing.
- **Always ask the employee "did this help?"** — honest, but turns every answer into two turns and hides whether the system knew.

## Consequences
- Two tunables (τ, prompt wording). Both are measured by `EVALUATION.md`: target ≥90% of unanswerable queries escalate and ≤10% of answerable ones are wrongly escalated.
- The eval table is the artifact that proves the policy works; without the deliberate KB gaps there is nothing to measure.
