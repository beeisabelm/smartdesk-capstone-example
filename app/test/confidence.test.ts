import { test } from "node:test";
import assert from "node:assert/strict";
import { computeConfidence, thresholdFromEnv } from "../src/confidence.js";

test("no hits → 0; strong unique title hit → high; weak ambiguous hit → below default τ", () => {
  assert.equal(computeConfidence({ topScore: 0, secondScore: 0, titleMatch: false, hits: 0, queryTerms: 2 }), 0);
  assert.ok(computeConfidence({ topScore: 9, secondScore: 3, titleMatch: true, hits: 5, queryTerms: 3 }) > 0.8);
  assert.ok(computeConfidence({ topScore: 1.2, secondScore: 1.1, titleMatch: false, hits: 2, queryTerms: 2 }) < 0.45);
});

test("monotonic in topScore; gap bonus only when #1 clearly beats #2", () => {
  const a = computeConfidence({ topScore: 4, secondScore: 3.9, titleMatch: false, hits: 3, queryTerms: 2 });
  const b = computeConfidence({ topScore: 4, secondScore: 1, titleMatch: false, hits: 3, queryTerms: 2 });
  const c = computeConfidence({ topScore: 8, secondScore: 1, titleMatch: false, hits: 3, queryTerms: 2 });
  assert.ok(b > a && c > b);
});

test("thresholdFromEnv clamps and defaults", () => {
  assert.equal(thresholdFromEnv({}), 0.45);
  assert.equal(thresholdFromEnv({ CONFIDENCE_THRESHOLD: "2" }), 1);
  assert.equal(thresholdFromEnv({ CONFIDENCE_THRESHOLD: "abc" }), 0.45);
});
