import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");

function extractFunction(name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, "Missing function: " + name);
  const end = source.indexOf("\n__name(" + name + ",", start);
  assert.notEqual(end, -1, "Missing end marker: " + name);
  return source.slice(start, end);
}

const classify = new Function(extractFunction("classifyLimitReachVolatility") + "; return classifyLimitReachVolatility;")();
const resolve = new Function(extractFunction("resolveLimitReachVolatilityMode") + "; return resolveLimitReachVolatilityMode;")();
const order = new Function(extractFunction("buildStrategyReviewOrder") + "; return buildStrategyReviewOrder;")();

const calm = Array.from({length:18},(_,i)=>0.75+(i%5)*0.08);
const volatile = Array.from({length:18},(_,i)=>1.55+(i%5)*0.12);
const mixed = Array.from({length:18},(_,i)=>i<8?1.7:1.0);
assert.equal(classify(calm).volatile,false);
assert.equal(classify(volatile).volatile,true);
assert.equal(classify(volatile).sampleCount,18);
assert.equal(classify(mixed).volatile,false);
assert.equal(classify([1.8,1.9,1.7]).ready,false);

const now=1_800_000_000_000;
const activated=resolve(classify(volatile),null,now);
assert.equal(activated.active,true);
assert.equal(activated.activeUntilMs,now+30*60*1000);
assert.equal(resolve(classify(calm),activated,now+5*60*1000).active,true,
  "volatile mode holds for its cooldown after the expansion signal fades");
assert.equal(resolve(classify(calm),activated,now+31*60*1000).active,false);
assert.equal(resolve(classify([1.8]),activated,now+5*60*1000).active,true,
  "temporary missing volatility samples must not instantly re-enable Limit Reach");

const sweep = "MULTI_MARKET_LEVEL_SWEEP_RECLAIM";
const primary = [
  "MULTIDAY_TREND_FOLLOWING",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL"
];
const secondary = [
  "5M_TREND_CONTINUATION+BREAKOUT_RETEST"
];
const strategies = [
  ...primary,
  ...secondary,
  "5M_TREND+1M_PULLBACK+RECLAIM",
  sweep
];
const queues = new Map(strategies.map(key => [key,[]]));

const normalOrder=order(primary,secondary,queues,false);
assert.deepEqual(normalOrder.slice(0,3),[
  "MULTIDAY_TREND_FOLLOWING",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL"
],"normal regime retains the rotating multiday/hourly primary order; Limit Reach does not override it");
assert.equal(normalOrder.at(-1),sweep,
  "multi-market level sweeps remain behind trend and other secondary strategies");

const volatileOrder=order(primary,secondary,queues,true);
assert.deepEqual(volatileOrder.slice(0,3),[
  "MULTIDAY_TREND_FOLLOWING",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL"
],"volatile review keeps the three core strategies available while multiday has the first directional tie-break");
assert.ok(volatileOrder.includes("LIMIT_REACH_RANGE_REVERSAL"),
  "Limit Reach remains available for symbols whose own classifier still confirms a stable range");
assert.equal(volatileOrder.at(-1),sweep,
  "multi-market level sweeps are not promoted ahead of the trend strategies in volatile mode");

assert.ok(source.includes("LIMIT_REACH_LOCAL_RANGE_OVERRIDES_GLOBAL_VOLATILITY"));
assert.ok(source.includes("symbolLimitReachRegime = classifyLimitReachEntryRegime"),
  "every core symbol gets a local range classification rather than inheriting one broad market label");
assert.ok(source.includes("measureMarketAtrExpansion(coreScalpData, trendEntrySymbols, now)"));
assert.ok(!source.includes("limitReachFirst"));
assert.ok(!source.includes("preferredLimitReach"));
assert.ok(!source.includes("SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK"));
assert.ok(source.includes("const ranked = eligibleGroup.slice().sort((a, b) => {"),
  "all feasible same-symbol candidates enter one shared ranking");
assert.ok(source.includes("candidate.adaptiveScore ?? candidate.confidence"));
assert.ok(source.includes("candidateBreadthPriority(candidate, marketBreadth)"));
assert.ok(source.includes("candidate === preferredExpansion ? 0.015 : 0"),
  "confirmed expansion is only a small tie-break, not a selection override");
assert.ok(source.includes("SYMBOL_CANDIDATE_QUEUED_AS_QUALITY_FALLBACK"),
  "the runner-up strategy remains available if the top candidate fails final quality review");
assert.ok(source.includes("acceptedProposalSymbolsThisCycle"),
  "only one candidate per symbol may proceed to a proposal/open in a scan cycle");

console.log("PASS: volatility rotation suspends Limit Reach, preserves multiday/hourly trend priority, and keeps sweeps behind higher-priority trend reviews.");
