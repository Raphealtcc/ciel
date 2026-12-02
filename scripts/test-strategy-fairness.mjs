import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes("function buildStrategyReviewOrder("));
assert.ok(source.includes("const strategyReviewOrder = buildStrategyReviewOrder("));
assert.ok(source.includes("rotatedPrimaryStrategies"));
assert.ok(source.includes("strategyCandidateQueues"));
assert.ok(source.includes("while (strategyQueuesRemain)"));
assert.ok(source.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"));
assert.ok(!source.includes("limitReachFirst"), "Limit Reach must not receive a permanent first-slot override");
assert.ok(!source.includes("preferredLimitReach"), "Limit Reach must not be preferred in same-symbol ranking");
assert.ok(source.includes("LIMIT_REACH_SUSPENDED_MARKET_VOLATILITY"));
assert.ok(source.includes("measureMarketAtrExpansion(coreScalpData, trendEntrySymbols, now)"));

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf(`\n__name(${name},`, start);
  assert.ok(start >= 0 && end > start, `Missing function ${name}`);
  return source.slice(start, end);
}
const buildOrder = new Function(extractFunction("buildStrategyReviewOrder") + "; return buildStrategyReviewOrder;")();
const primary = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];
const secondary = ["5M_TREND_CONTINUATION+BREAKOUT_RETEST"];
const queues = new Map([...primary,...secondary].map((s)=>[s,[]]));
const normal = buildOrder(["1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","MULTI_MARKET_LEVEL_SWEEP_RECLAIM"],secondary,queues,false);
assert.deepEqual(normal.slice(0,3),["1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","MULTI_MARKET_LEVEL_SWEEP_RECLAIM"]);
const volatile = buildOrder(primary.slice().reverse(),secondary,queues,true);
assert.deepEqual(volatile.slice(0,3),["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","5M_TREND+1M_PULLBACK+RECLAIM"]);
assert.ok(volatile.includes("LIMIT_REACH_RANGE_REVERSAL"));

const cyclePrimary = primary;
for(let cycle=0;cycle<8;cycle++){
  const offset=cycle%cyclePrimary.length;
  const rotated=cyclePrimary.slice(offset).concat(cyclePrimary.slice(0,offset));
  const order=buildOrder(rotated,secondary,queues,false);
  assert.deepEqual(order.slice(0,4),rotated);
}
console.log("PASS: round-robin strategy fairness and volatile-mode sweep/trend scheduling.");
