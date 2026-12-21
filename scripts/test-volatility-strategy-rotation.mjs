import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing function: ${name}`);
  const end = source.indexOf("__name(" + name + ",", start);
  assert.notEqual(end, -1, `Missing end marker: ${name}`);
  return source.slice(start, end);
}
const classify = new Function(extractFunction("classifyLimitReachVolatility") + "; return classifyLimitReachVolatility;")();
const resolve = new Function(extractFunction("resolveLimitReachVolatilityMode") + "; return resolveLimitReachVolatilityMode;")();
const buildOrder = new Function(extractFunction("buildStrategyReviewOrder") + "; return buildStrategyReviewOrder;")();

const calm = Array.from({length:18}, (_,i) => 0.75 + (i%5)*0.08);
const volatile = Array.from({length:18}, (_,i) => 1.55 + (i%5)*0.12);
const mixed = Array.from({length:18}, (_,i) => i<8 ? 1.7 : 1.0);
assert.equal(classify(calm).volatile, false);
assert.equal(classify(volatile).volatile, true);
assert.equal(classify(volatile).sampleCount, 18);
assert.equal(classify(mixed).volatile, false);
assert.equal(classify([1.8,1.9,1.7]).ready, false);

const now = 1_800_000_000_000;
const activated = resolve(classify(volatile), null, now);
assert.equal(activated.active, true);
assert.equal(activated.activeUntilMs, now + 30*60*1000);
assert.equal(resolve(classify(calm), activated, now + 5*60*1000).active, true);
assert.equal(resolve(classify(calm), activated, now + 31*60*1000).active, false);
assert.equal(resolve(classify([1.8]), activated, now + 5*60*1000).active, true);

const MULTIDAY = "MULTIDAY_TREND_FOLLOWING";
const ONE_HOUR = "1H_TREND+5M_PULLBACK+RECLAIM";
const LIMIT = "LIMIT_REACH_RANGE_REVERSAL";
const SWEEP = "MULTI_MARKET_LEVEL_SWEEP_RECLAIM";
const queues = new Map([[MULTIDAY,[{strategy:MULTIDAY}]],[ONE_HOUR,[{strategy:ONE_HOUR}]],[LIMIT,[{strategy:LIMIT}]],[SWEEP,[{strategy:SWEEP}]]]);
const normal = buildOrder([ONE_HOUR,MULTIDAY], [], queues, false, now);
assert.equal(normal[0], ONE_HOUR);
assert.equal(normal.at(-1), SWEEP);
queues.get(ONE_HOUR)[0].trendTransitionConfirmedAtMs = now;
const transition = buildOrder([ONE_HOUR,MULTIDAY], [], queues, false, now);
assert.equal(transition[0], MULTIDAY);
assert.equal(transition.at(-1), SWEEP);
const stale = buildOrder([ONE_HOUR,MULTIDAY], [], queues, false, now + 6*60*1000);
assert.equal(stale[0], ONE_HOUR);
const volatileOrder = buildOrder([ONE_HOUR,MULTIDAY], [], queues, true, now + 6*60*1000);
assert.equal(volatileOrder[0], MULTIDAY);
assert.equal(volatileOrder.at(-1), SWEEP);

assert.ok(source.includes("limitReachRangeEligibleSymbols.add(sym)"));
assert.ok(source.includes('limitReachRegime.regime === "RANGE"'));
assert.ok(source.includes("!limitReachVolatilityMode.active && limitReachRangeEligibleSymbols.has(candidateSymbol)"));
assert.ok(source.includes("LIMIT_REACH_NOT_CURRENTLY_RANGE_ELIGIBLE"));
assert.ok(source.includes("LIMIT_REACH_SUSPENDED_MARKET_VOLATILITY"));
assert.ok(!source.includes("limitReachFirst"));
console.log("PASS: volatility classifier, timestamped Multiday priority, preserved rotation, and guarded Limit Reach eligibility.");
