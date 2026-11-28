import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM", "1H_TREND+5M_PULLBACK+RECLAIM", "LIMIT_REACH_RANGE_REVERSAL", "5M_TREND+1M_PULLBACK+RECLAIM"];'));
assert.ok(source.includes("rotatedPrimaryStrategies"));
assert.ok(source.includes("const strategyCandidateQueues = /* @__PURE__ */ new Map();") ||
  source.includes("const strategyCandidateQueues = new Map()"));
assert.ok(source.includes('const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];'));
assert.ok(source.includes("const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies)"));
assert.ok(source.includes('const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL")'), "Limit Reach must receive first review when it has candidates");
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
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "5M_TREND+1M_PULLBACK+RECLAIM"
];
const allStrategies = [
  ...cyclePrimary,
  "5M_TREND_CONTINUATION+BREAKOUT_RETEST",
  "5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST",
  "1M_MICRO_MOMENTUM_BREAKOUT"
];

function fairReviewOrder(strategies, cycle) {
  const unique = [...new Set(strategies)];
  const start = cycle % cyclePrimary.length;
  const rotatedPrimary = cyclePrimary.slice(start).concat(cyclePrimary.slice(0,start)).filter((s)=>unique.includes(s));
  const primary = unique.includes("LIMIT_REACH_RANGE_REVERSAL")
    ? ["LIMIT_REACH_RANGE_REVERSAL", ...rotatedPrimary.filter((s)=>s!=="LIMIT_REACH_RANGE_REVERSAL")]
    : rotatedPrimary;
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

for(let cycle=0;cycle<8;cycle++){
  const ordered=fairReviewOrder(allStrategies,cycle);
  const expected=cyclePrimary.slice(cycle%4).concat(cyclePrimary.slice(0,cycle%4));
  assert.deepEqual(ordered.slice(0,4).map(x=>x.split(":")[0]),["LIMIT_REACH_RANGE_REVERSAL", ...expected.filter(s=>s!=="LIMIT_REACH_RANGE_REVERSAL")]);
  assert.equal(ordered.length,allStrategies.length*2,"all strategies retain all candidates");
  assert.equal(new Set(ordered).size,ordered.length);
}
assert.deepEqual(fairReviewOrder(["5M_TREND+1M_PULLBACK+RECLAIM"],0),[
  "5M_TREND+1M_PULLBACK+RECLAIM:first","5M_TREND+1M_PULLBACK+RECLAIM:second"
]);

assert.match(source, /var CYCLE = 1\s*\*\s*6e4;/, "advisor scan cadence remains one minute");
assert.ok(source.includes("Math.min(30 * 6e4, setting(env.ADVISORY_TREND_REVIEW_COOLDOWN_MINUTES, 30, 10, 30) * 6e4);"),
  "trend review cooldown remains capped at 30 minutes");
assert.ok(source.includes("async function runAdvisorCycle("),
  "the shared advisor candidate-generation pipeline must remain available");

console.log("PASS: Limit Reach gets the first candidate slot every round when present; all other strategies remain eligible and rotate fairly.");
