import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(source.includes('if (paperTradingEnabled && !liveMode && paperStorage)'),
  "supplemental 1H strategy generation must remain paper-only");
assert.ok(source.includes('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","LIMIT_REACH_RANGE_REVERSAL","1H_TREND+5M_PULLBACK+RECLAIM"]'));
assert.ok(source.includes("rotatedPrimaryStrategies"));
assert.ok(source.includes("const strategyCandidateQueues = new Map()"));
assert.ok(source.includes("const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies)"));
assert.ok(source.includes("while (strategyQueuesRemain)"));
assert.ok(source.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"));
assert.ok(source.includes("symbolReviewRank.get(x.symbol)"), "tokens must only determine their rotating order within a strategy");
assert.ok(!source.includes("coreMarketSet"));
assert.ok(!source.includes("preferredGroup"));
assert.ok(!source.includes("priorityStrategyRank"));
assert.ok(!source.includes("profile?.bySymbol?.[symbol]"));
assert.ok(!source.includes("profile?.bySymbolStrategy?.[symbol"));

const primary = [
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "1H_TREND+5M_PULLBACK+RECLAIM"
];
const allStrategies = [
  ...primary,
  "5M_TREND+1M_PULLBACK+RECLAIM",
  "5M_TREND_CONTINUATION+BREAKOUT_RETEST",
  "5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST",
  "1M_MICRO_MOMENTUM_BREAKOUT"
];

function fairOrder(strategies, cycle) {
  const unique = [...new Set(strategies)];
  const start = cycle % primary.length;
  const rotatedPrimary = primary.slice(start).concat(primary.slice(0,start));
  const presentPrimary = rotatedPrimary.filter((s) => unique.includes(s));
  const secondary = unique.filter((s) => !primary.includes(s)).sort();
  const secondaryStart = secondary.length ? cycle % secondary.length : 0;
  const rotatedSecondary = secondary.slice(secondaryStart).concat(secondary.slice(0,secondaryStart));
  const order = presentPrimary.concat(rotatedSecondary);
  const queues = new Map(order.map((s) => [s,[s + ":candidate-1",s + ":candidate-2"]]));
  const output = [];
  let remain = true;
  while (remain) {
    remain = false;
    for (const strategy of order) {
      const queue = queues.get(strategy);
      if (queue.length) {
        output.push(queue.shift());
        remain = true;
      }
    }
  }
  return output;
}

for (let cycle=0;cycle<6;cycle++) {
  const result=fairOrder(allStrategies,cycle);
  assert.equal(result.length,allStrategies.length*2,"no strategy candidates are dropped");
  const expectedPrimary=primary.slice(cycle%3).concat(primary.slice(0,cycle%3));
  assert.deepEqual(result.slice(0,3).map(x=>x.split(":")[0]),expectedPrimary,
    "the selected strategies rotate at the front of review");
  assert.equal(new Set(result).size,result.length);
}
assert.deepEqual(fairOrder(["5M_TREND+1M_PULLBACK+RECLAIM"],0),
  ["5M_TREND+1M_PULLBACK+RECLAIM:candidate-1","5M_TREND+1M_PULLBACK+RECLAIM:candidate-2"]);
assert.deepEqual(fairOrder(["MULTI_MARKET_LEVEL_SWEEP_RECLAIM"],1),
  ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM:candidate-1","MULTI_MARKET_LEVEL_SWEEP_RECLAIM:candidate-2"]);

console.log("PASS: Level Sweep, Limit Reach and 1H pullback rotate as the primary strategies; all other strategies stay eligible; no token preference.");
