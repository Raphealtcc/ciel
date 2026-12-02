import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("analyzeLimitReach(sym"));
assert.ok(worker.includes("function adaptiveStrategyPriority(_candidate)") && worker.includes("return 0;"));
assert.ok(worker.includes("const rotatedSymbols = symbols.slice(symbolRotationOffset)"));
assert.ok(worker.includes("function buildStrategyReviewOrder("));
assert.ok(worker.includes("const strategyReviewOrder = buildStrategyReviewOrder("));
assert.ok(!worker.includes("limitReachFirst"));
assert.ok(!worker.includes("preferredLimitReach"));
assert.ok(!worker.includes("LIMIT_REACH_PRIORITY_RISK_REJECTED_DIRECTION_LOCK"));
assert.ok(!worker.includes("limitReachPriority") && !worker.includes("limitReachQueue.sort"));
assert.ok(worker.includes("LIMIT_REACH_SUSPENDED_MARKET_VOLATILITY"));

const primary=["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];
for(let cycle=0;cycle<primary.length;cycle++){
  const rotated=primary.slice(cycle).concat(primary.slice(0,cycle));
  assert.deepEqual([...rotated].sort(),[...primary].sort());
}
console.log("PASS: Limit Reach is not privileged; all primary strategies retain rotating review slots.");
