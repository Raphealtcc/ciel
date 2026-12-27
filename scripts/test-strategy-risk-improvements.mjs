import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source=await readFile("production/ciel2.worker.js","utf8");
assert.ok(source.includes('reason: "EXPANDED_10_SHADOW_ONLY"'));
assert.ok(!source.includes("candidates.push(monLimitReach)"));
assert.ok(source.includes('const primaryStrategyOrder = ["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"];'),
  "normal strategy rotation keeps multiday and hourly trend strategies in its primary cycle");
assert.ok(source.includes('"MULTIDAY_TREND_FOLLOWING",\\n    "5M_TREND+1M_PULLBACK+RECLAIM",\\n    "1H_TREND+5M_PULLBACK+RECLAIM",\\n    "LIMIT_REACH_RANGE_REVERSAL"'),
  "volatile review order prioritizes multiday, 5m pullback, then hourly trend");
assert.ok(source.includes("BROAD_15M_CONFLICT_REQUIRES_ADDITIONAL_EVIDENCE"));
assert.ok(source.includes("lastManagementReviewAtMs"));
assert.ok(source.includes("lastManagementReview: t.lastManagementReview || null"));
console.log("PASS: expanded Limit Reach is shadow-only, sweep strategy is demoted, 15m conflict and review telemetry are active.");

import vm from "node:vm";
const orderStart=source.indexOf("function buildStrategyReviewOrder(");
const orderEnd=source.indexOf("__name(buildStrategyReviewOrder",orderStart);
const orderContext=vm.createContext({});
vm.runInContext(source.slice(orderStart,orderEnd)+";globalThis.buildOrder=buildStrategyReviewOrder;",orderContext);
const strategies=["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","5M_TREND+1M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL"];
const queues=new Map(strategies.map(x=>[x,[]]));
for(const volatile of [false,true]){
 const result=orderContext.buildOrder(strategies,strategies,queues,volatile);
 assert.equal(result.at(-1),"MULTI_MARKET_LEVEL_SWEEP_RECLAIM","sweep strategy must be last in every regime");
 assert.equal(new Set(result).size,result.length,"strategy order must not duplicate a strategy");
}
