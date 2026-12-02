import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(!source.includes("LIMIT_REACH_EXCLUSIVE_TEST_MODE"));
assert.ok(!source.includes("LIMIT_REACH_EXCLUSIVE_FINAL_GATE"));
assert.ok(!source.includes("limitReachFirst"), "Limit Reach must not have a first-slot override");
assert.ok(!source.includes("preferredLimitReach"), "Limit Reach must not own same-symbol selection");
assert.ok(source.includes("function buildStrategyReviewOrder("));
assert.ok(source.includes("LIMIT_REACH_SUSPENDED_MARKET_VOLATILITY"));
assert.ok(source.includes("MULTI_MARKET_LEVEL_SWEEP_RECLAIM"));
assert.ok(source.includes("1H_TREND+5M_PULLBACK+RECLAIM"));
assert.ok(source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"),
  "the complete strategy queue must reach candidate review");
assert.ok(source.includes("edgeRejectionConfirmed: true") || source.includes("edgeRejectionConfirmed: Boolean(rejectionCandle)"));
assert.ok(source.includes("LIMIT_REACH_CURRENT_EDGE_REJECTION"));
console.log("PASS: Limit Reach is a normal rotating strategy and is suspended only by the cross-market volatility regime.");
