// Retrieval confidence (ADR-0003, gate 1). Pure function; tuned on docs/EVALUATION.md.
// normalise(topScore / queryTerms) in [0,1) via 1 - exp(-x/K); +gap bonus when #1 clearly beats #2; +title bonus.
export interface ConfidenceInputs { topScore: number; secondScore: number; titleMatch: boolean; hits: number; queryTerms?: number }

export const K = 2.5; // per-query-term score for a good hit on this KB lands around 2–4

export function computeConfidence(c: ConfidenceInputs): number {
  if (!c.hits || c.topScore <= 0) return 0;
  const perTerm = c.topScore / Math.max(1, c.queryTerms ?? 1);   // single-word queries score low in absolute BM25
  const base = 1 - Math.exp(-perTerm / K);
  const gap = c.secondScore > 0 ? (c.topScore - c.secondScore) / c.topScore : 1;
  const gapBonus = gap > 0.3 ? 0.15 * Math.min(1, gap) : 0;
  const titleBonus = c.titleMatch ? 0.1 : 0;
  return Math.min(1, +(base + gapBonus + titleBonus).toFixed(3));
}

export function thresholdFromEnv(env = process.env): number {
  const t = Number(env.CONFIDENCE_THRESHOLD ?? 0.45);
  return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.45;
}
