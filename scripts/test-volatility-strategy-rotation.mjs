import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing function: ${name}`);
  const end = source.indexOf(`\n__name(${name},`, start);
  assert.notEqual(end, -1, `Missing end marker: ${name}`);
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

const primary=["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];
const secondary=["5M_TREND_CONTINUATION+BREAKOUT_RETEST"];
const queues=new Map([...primary,"MULTIDAY_TREND_FOLLOWING",...secondary].map(k=>[k,[]]));
const normalOrder=order(["1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","MULTI_MARKET_LEVEL_SWEEP_RECLAIM"],secondary,queues,false);
assert.deepEqual(normalOrder.slice(0,3),["1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND_CONTINUATION+BREAKOUT_RETEST"],
  "stable/normal mode reviews qualified hourly and Limit Reach candidates before secondary continuation");
assert.equal(normalOrder.at(-1),"MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "the loss-making level-sweep strategy remains last");
const volatileOrder=order(primary.slice().reverse(),secondary,queues,true);
assert.deepEqual(volatileOrder.slice(0,3),["MULTIDAY_TREND_FOLLOWING","5M_TREND+1M_PULLBACK+RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM"],
  "volatile directional mode prioritizes Multiday, then momentum, then hourly setups");
assert.equal(volatileOrder.at(-1),"MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "the loss-making level-sweep strategy remains last");
assert.ok(volatileOrder.includes("LIMIT_REACH_RANGE_REVERSAL"),
  "Limit Reach remains in the strategy catalog but its candidate generation is separately suspended in volatility");

assert.ok(source.includes("LIMIT_REACH_SUSPENDED_MARKET_VOLATILITY"));
assert.ok(source.includes("measureMarketAtrExpansion(coreScalpData, trendEntrySymbols, now)"));
assert.ok(!source.includes("limitReachFirst"));
assert.ok(!source.includes("preferredLimitReach"));
assert.ok(!source.includes("SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK"));
assert.ok(source.includes("const ranked = eligibleGroup.slice().sort((a, b) => {"),
  "same-symbol ranking must compare all eligible strategies before selection");
assert.ok(source.includes("(candidate === preferredExpansion ? 0.015 : 0)"),
  "a confirmed expansion may only receive a small tie-break, not override ranking");

console.log("PASS: CIEL volatility routing prioritizes Multiday in directional regimes, Limit Reach plus hourly setups in normal conditions, and keeps level sweeps last.");
