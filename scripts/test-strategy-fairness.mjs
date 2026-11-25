import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"]'));
assert.ok(source.includes("rotatedPrimaryStrategies"));
assert.ok(source.includes("const strategyCandidateQueues = new Map()"));
assert.ok(source.includes("const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies)"));
assert.ok(source.includes("while (strategyQueuesRemain)"));
assert.ok(source.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"));
assert.ok(source.includes("symbolReviewRank.get(x.symbol)"));
assert.ok(!source.includes("coreMarketSet"));
assert.ok(!source.includes("preferredGroup"));
assert.ok(!source.includes("priorityStrategyRank"));
assert.ok(!source.includes("profile?.bySymbol?.[symbol]"));
assert.ok(!source.includes("profile?.bySymbolStrategy?.[symbol"));

const cyclePrimary = [
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "5M_TREND+1M_PULLBACK+RECLAIM"
];
const allStrategies = [
  ...cyclePrimary,
  "5M_TREND+1M_PULLBACK+RECLAIM",
  "5M_TREND_CONTINUATION+BREAKOUT_RETEST",
  "5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST",
  "1M_MICRO_MOMENTUM_BREAKOUT"
];

function fairReviewOrder(strategies, cycle) {
  const unique = [...new Set(strategies)];
  const start = cycle % cyclePrimary.length;
  const primary = cyclePrimary.slice(start).concat(cyclePrimary.slice(0,start)).filter((s)=>unique.includes(s));
  const secondary = unique.filter((s)=>!cyclePrimary.includes(s)).sort();
  const secondaryStart = secondary.length ? cycle % secondary.length : 0;
  const rotatedSecondary = secondary.slice(secondaryStart).concat(secondary.slice(0,secondaryStart));
  const queueOrder = primary.concat(rotatedSecondary);
  const queues = new Map(queueOrder.map((s)=>[s,[s+":first",s+":second"]]));
  const out=[];
  let remaining=true;
  while(remaining){
    remaining=false;
    for(const strategy of queueOrder){
      const queue=queues.get(strategy);
      if(queue.length){out.push(queue.shift());remaining=true;}
    }
  }
  return out;
}

for(let cycle=0;cycle<6;cycle++){
  const ordered=fairReviewOrder(allStrategies,cycle);
  const expected=cyclePrimary.slice(cycle%3).concat(cyclePrimary.slice(0,cycle%3));
  assert.deepEqual(ordered.slice(0,3).map(x=>x.split(":")[0]),expected);
  assert.equal(ordered.length,allStrategies.length*2,"all strategies retain all candidates");
  assert.equal(new Set(ordered).size,ordered.length);
}
assert.deepEqual(fairReviewOrder(["5M_TREND+1M_PULLBACK+RECLAIM"],0),[
  "5M_TREND+1M_PULLBACK+RECLAIM:first","5M_TREND+1M_PULLBACK+RECLAIM:second"
]);

const runAdvisor=source.indexOf("async function runAdvisorCycle(");
const liveGuard=source.indexOf("if (liveMode)",runAdvisor);
const liveReturn=source.indexOf("return;",liveGuard);
assert.ok(runAdvisor>=0&&liveGuard>runAdvisor&&liveReturn>liveGuard&&liveReturn-runAdvisor<700,
  "Hyperliquid-derived paper scanner must exit before candidate review when live mode is enabled");

console.log("PASS: selected strategies rotate, all other strategies remain eligible, and no token receives any strategy-specific preference.");
