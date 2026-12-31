import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {
  evaluateAdaptiveMarketPosition,
  resolveAdaptivePositionProfile,
  resolveAdaptivePositionSampling,
} from "../src/adaptive-market-position.js";

const worker = await readFile("production/ciel2.worker.js", "utf8");

// Only the intended higher-timeframe trend strategies can become actionable.
assert.ok(worker.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'));
assert.ok(worker.includes('const primaryStrategyOrder = ["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"];'));
assert.ok(worker.includes('reason: "TREND_FOLLOWING_ONLY_SHADOW"'));
assert.ok(worker.includes("LIMIT_REACH_SUSPENDED_BY_USER"));
assert.ok(!worker.includes("candidates.push(monLimitReach)"));
assert.match(worker, /holdMinutes:\s*10080/);
assert.match(worker, /holdMinutes:\s*180/);

// The two strategies use deliberate, different review cadences.
assert.equal(resolveAdaptivePositionProfile({ strategy: "MULTIDAY_TREND_FOLLOWING" }), "STRUCTURE");
assert.equal(resolveAdaptivePositionProfile({ strategy: "1H_TREND+5M_PULLBACK+RECLAIM" }), "STRUCTURE");
assert.deepEqual(
  resolveAdaptivePositionSampling({ strategy: "MULTIDAY_TREND_FOLLOWING", profile: "STRUCTURE" }),
  { sampleLimit: 96, sampleIntervalMs: 15 * 60_000 },
);
assert.deepEqual(
  resolveAdaptivePositionSampling({ strategy: "1H_TREND+5M_PULLBACK+RECLAIM", profile: "STRUCTURE" }),
  { sampleLimit: 72, sampleIntervalMs: 5 * 60_000 },
);
assert.deepEqual(
  resolveAdaptivePositionSampling({ strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM", profile: "REVERSAL" }),
  null,
);

// Paper, paper-AI review and live position management must all use the same
// strategy-aware samples, rather than reverting structural trades to 3-minute reviews.
assert.ok(worker.includes("trendSampling.sampleLimit"));
assert.ok(worker.includes("trendSampling.sampleIntervalMs"));
assert.ok(worker.includes("liveTrendSampling.sampleLimit"));
assert.ok(worker.includes("liveTrendSampling.sampleIntervalMs"));
assert.ok(worker.includes("!structureProfile && history.length >= 8"),
  "short-horizon counterfactual cuts must not close structural trend positions");
assert.ok(worker.includes("recent.length >= (structureProfile ? 12 : 6)"),
  "structural winners need a longer deterioration sequence before discretionary close");
assert.ok(worker.includes("const trendWindowSize = structureProfile ? Math.max(8, Math.min(96, Number(sampleLimit) || 24)) : 8;"),
  "structural trend analysis must use the complete configured sample history");

// Exercise the inlined production evaluator independently of the whole Worker.
const helperStart = worker.indexOf("function resolveTrendPositionSampling2(");
const helperEnd = worker.indexOf("\n__name(resolveTrendPositionSampling2", helperStart);
const evaluatorStart = worker.indexOf("function evaluateAdaptiveMarketPosition2(");
const evaluatorEnd = worker.indexOf("\n__name(evaluateAdaptiveMarketPosition2", evaluatorStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart);
assert.ok(evaluatorStart >= 0 && evaluatorEnd > evaluatorStart);
const context = vm.createContext({
  adaptiveMarketFinitePositive: value => Number.isFinite(Number(value)) && Number(value) > 0,
  adaptiveMarketClamp: (value, min, max) => Math.max(min, Math.min(max, value)),
});
vm.runInContext(
  worker.slice(helperStart, helperEnd) + "\n" +
  worker.slice(evaluatorStart, evaluatorEnd) +
  "\nglobalThis.resolveSampling = resolveTrendPositionSampling2;" +
  "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;",
  context,
);
assert.deepEqual(
  JSON.parse(JSON.stringify(context.resolveSampling({ strategy: "MULTIDAY_TREND_FOLLOWING", profile: "STRUCTURE" }))),
  { sampleLimit: 96, sampleIntervalMs: 900_000 },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(context.resolveSampling({ strategy: "1H_TREND+5M_PULLBACK+RECLAIM", profile: "STRUCTURE" }))),
  { sampleLimit: 72, sampleIntervalMs: 300_000 },
);

// Existing fast-cadence history is thinned before structural decisions are made.
const base = 1_800_000_000_000;
const fastHistory = Array.from({ length: 30 }, (_, i) => ({
  at: base + i * 60_000,
  price: 100 + i * 0.01,
}));
const resampled = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 100.31, stopPrice: 90,
  trailProfile: "STRUCTURE", sampleLimit: 96, sampleIntervalMs: 15 * 60_000,
  state: { history: fastHistory }, now: base + 31 * 60_000,
});
const resampledTimes = resampled.state.history.map(row => row.at);
for (let i = 1; i < resampledTimes.length; i++) {
  assert.ok(resampledTimes[i] - resampledTimes[i - 1] >= 15 * 60_000,
    "legacy fast samples must not leak into the long-hold review window");
}

// A full-day Multiday trend calculation must use all 96 quarter-hour samples.
const fullDayHistory = Array.from({ length: 96 }, (_, i) => ({
  at: base + i * 15 * 60_000,
  price: 100 + i * 0.10,
}));
const fullDay = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 109.6, stopPrice: 90,
  trailProfile: "STRUCTURE", sampleLimit: 96, sampleIntervalMs: 15 * 60_000,
  state: { history: fullDayHistory, highWaterPrice: 109.5 },
  now: base + 96 * 15 * 60_000,
});
assert.ok(Number(fullDay.trendPct) > 7,
  "Multiday trend metrics should cover the full 24-hour sample window, not only the last six hours");

// A negative 8-sample wiggle is not enough to close a Multiday thesis.
const negativeHistory = Array.from({ length: 8 }, (_, i) => ({
  at: base + i * 15 * 60_000,
  price: 100 - i * 0.2,
}));
const negativeCounterfactual = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 98.4, stopPrice: 85,
  trailProfile: "STRUCTURE", sampleLimit: 96, sampleIntervalMs: 15 * 60_000,
  state: { history: negativeHistory, highWaterPrice: 100 },
  now: base + 8 * 15 * 60_000,
});
assert.notEqual(negativeCounterfactual.action, "CLOSE");
assert.notEqual(negativeCounterfactual.reason, "NEGATIVE_COUNTERFACTUAL_FAILED_TRADE");

// A trend winner is not closed on a short sequence, but a sustained reversal can
// still close it after the longer structural evidence threshold is reached.
const makeDecline = count => Array.from({ length: count }, (_, i) => ({
  at: base + i * 15 * 60_000,
  price: 110 - i,
}));
const shortDecline = context.evaluate({
  side: "LONG", entryPrice: 90, currentPrice: 100, stopPrice: 70,
  trailProfile: "STRUCTURE", sampleLimit: 96, sampleIntervalMs: 15 * 60_000,
  state: { history: makeDecline(10), highWaterPrice: 110 },
  now: base + 10 * 15 * 60_000,
});
assert.notEqual(shortDecline.action, "CLOSE",
  "less than 12 structural samples must not trigger a discretionary profit reversal");
const confirmedDecline = context.evaluate({
  side: "LONG", entryPrice: 90, currentPrice: 98, stopPrice: 70,
  trailProfile: "STRUCTURE", sampleLimit: 96, sampleIntervalMs: 15 * 60_000,
  state: { history: makeDecline(12), highWaterPrice: 110 },
  now: base + 12 * 15 * 60_000,
});
assert.equal(confirmedDecline.action, "CLOSE");
assert.equal(confirmedDecline.reason, "CONFIRMED_TRAILING_PROFIT_REVERSAL_EXIT");

// Emergency hard stops remain absolute and immediate, including on Multiday trades.
const hardStop = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 94, stopPrice: 95,
  trailProfile: "STRUCTURE", state: {}, now: base,
});
assert.equal(hardStop.action, "CLOSE");
assert.equal(hardStop.reason, "HARD_STOP_TRIGGERED");

const sourceHardStop = evaluateAdaptiveMarketPosition({
  side: "SHORT", entryPrice: 100, currentPrice: 105, stopPrice: 104,
  trailProfile: "STRUCTURE", state: {}, now: base,
});
assert.equal(sourceHardStop.reason, "HARD_STOP_TRIGGERED");
assert.ok(worker.includes('const maxHoldAdverseClose = false;'),
  "the production Worker must treat the structural hold expiry as a review, not an automatic close");

console.log("PASS: Multiday and 1h+5m entries keep their longer thesis horizons; trend exits require sustained deterioration; emergency stops remain immediate.");
