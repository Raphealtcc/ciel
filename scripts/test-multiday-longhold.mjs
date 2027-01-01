import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {
  evaluateAdaptiveMarketPosition,
  evaluatePositivePositionHandler,
  evaluateNegativePositionHandler,
  resolveAdaptivePositionProfile,
  resolveAdaptivePositionSampling,
} from "../src/adaptive-market-position.js";

const worker = await readFile("production/ciel2.worker.js", "utf8");
const coordinator = await readFile("src/leverup-coordinator.js", "utf8");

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
  { sampleLimit: 168, sampleIntervalMs: 60 * 60_000 },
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
assert.ok(coordinator.includes("resolveAdaptivePositionSampling"));
assert.ok(coordinator.includes("liveSampling.sampleLimit"));
assert.ok(coordinator.includes("liveSampling.sampleIntervalMs"));
assert.ok(coordinator.includes('liveTrailProfile !== "STRUCTURE" && fixedAction.maxHoldReached === true'),
  "live structural expiry is a review checkpoint, not an automatic close");
assert.ok(worker.includes("function evaluatePositivePositionHandler2("));
assert.ok(worker.includes("function evaluateNegativePositionHandler2("));
assert.ok(worker.includes("MULTIDAY_DAILY_STRUCTURAL_PIVOT_UNAVAILABLE"));
assert.ok(worker.includes('stopSource:"DAILY_SWING_PLUS_1H_AND_5M_PIVOT"'));
assert.ok(worker.includes("MULTIDAY_TREND_ORDER_FLOW_STALE"));
assert.ok(worker.includes("minimumHistory = multiDay ? 48 : 36"),
  "structural negative exits require a full multi-hour evidence window");
assert.ok(worker.includes("minimumStreak = multiDay ? 8 : 12"),
  "structural negative exits require sustained adverse movement, not a short price wiggle");
assert.ok(worker.includes('const prioritySymbolOrder = ["ETH", "BTC", "SOL", "MON"];'));
assert.ok(worker.includes("function rankTradeCandidatesByQuality("));
assert.ok(!worker.includes("analyzeTrendPullbackEntry(sym, candles.one, candles.five"),
  "the short-term 1m/5m pullback strategy must not run in the actionable scanner");
assert.ok(!worker.includes("analyzeMarketBreadthImpulse(sym, candles?.one"),
  "the short-term market-breadth impulse strategy must not run in the actionable scanner");
assert.ok(!worker.includes("analyzeLimitReach(sym, monHistory"),
  "Limit Reach must be inactive rather than merely filtered after generating a candidate");
assert.ok(worker.includes("const trendWindowSize = structureProfile ? Math.max(8, Math.min(168, Number(sampleLimit) || 24)) : 8;"),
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
  __name: fn => fn,
  __name2: fn => fn,
});
vm.runInContext(
  worker.slice(helperStart, evaluatorEnd) +
  "\nglobalThis.resolveSampling = resolveTrendPositionSampling2;" +
  "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;",
  context,
);
const rankStart = worker.indexOf("function rankTradeCandidatesByQuality(");
const rankEnd = worker.indexOf("\n__name(rankTradeCandidatesByQuality", rankStart);
assert.ok(rankStart >= 0 && rankEnd > rankStart);
vm.runInContext(worker.slice(rankStart, rankEnd) +
  "\nglobalThis.rankCandidates = rankTradeCandidatesByQuality;", context);
const ranked = context.rankCandidates([
  { symbol: "BTC", strategy: "1H_TREND+5M_PULLBACK+RECLAIM", adaptiveScore: 0.90 },
  { symbol: "ETH", strategy: "1H_TREND+5M_PULLBACK+RECLAIM", adaptiveScore: 0.90 },
  { symbol: "DOGE", strategy: "MULTIDAY_TREND_FOLLOWING", adaptiveScore: 0.95 },
], ["ETH", "BTC", "SOL", "MON"]);
assert.deepEqual(JSON.parse(JSON.stringify(ranked.map(row => row.symbol))), ["DOGE", "ETH", "BTC"],
  "quality score outranks symbol preference; ETH wins equal-score ties over BTC");
assert.deepEqual(
  JSON.parse(JSON.stringify(context.resolveSampling({ strategy: "MULTIDAY_TREND_FOLLOWING", profile: "STRUCTURE" }))),
  { sampleLimit: 168, sampleIntervalMs: 3_600_000 },
);
assert.deepEqual(
  JSON.parse(JSON.stringify(context.resolveSampling({ strategy: "1H_TREND+5M_PULLBACK+RECLAIM", profile: "STRUCTURE" }))),
  { sampleLimit: 72, sampleIntervalMs: 300_000 },
);

// Existing fast-cadence history is thinned before structural decisions are made.
const base = 1_800_000_000_000;
const fastHistory = Array.from({ length: 1000 }, (_, i) => ({
  at: base + i * 60_000,
  price: 100 + i * 0.001,
}));
const resampled = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 101, stopPrice: 90,
  trailProfile: "STRUCTURE", sampleLimit: 168, sampleIntervalMs: 60 * 60_000,
  state: { history: fastHistory }, now: base + 1001 * 60_000,
});
const resampledTimes = resampled.state.history.map(row => row.at);
for (let i = 1; i < resampledTimes.length; i++) {
  assert.ok(resampledTimes[i] - resampledTimes[i - 1] >= 60 * 60_000,
    "legacy fast samples must not leak into the seven-day Multiday review window");
}

// A full-week Multiday trend calculation must use all 168 hourly samples.
const fullWeekHistory = Array.from({ length: 168 }, (_, i) => ({
  at: base + i * 60 * 60_000,
  price: 100 + i * 0.10,
}));
const fullWeek = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 116.8, stopPrice: 90,
  trailProfile: "STRUCTURE", sampleLimit: 168, sampleIntervalMs: 60 * 60_000,
  state: { history: fullWeekHistory, highWaterPrice: 116.7 },
  now: base + 168 * 60 * 60_000,
});
assert.ok(Number(fullWeek.trendPct) > 15,
  "Multiday trend metrics should cover the full seven-day sample window");

// A negative 8-sample wiggle is not enough to close a Multiday thesis.
const negativeHistory = Array.from({ length: 8 }, (_, i) => ({
  at: base + i * 60 * 60_000,
  price: 100 - i * 0.2,
}));
const negativeCounterfactual = context.evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 98.4, stopPrice: 85,
  trailProfile: "STRUCTURE", sampleLimit: 168, sampleIntervalMs: 60 * 60_000,
  state: { history: negativeHistory, highWaterPrice: 100 },
  now: base + 8 * 60 * 60_000,
});
assert.notEqual(negativeCounterfactual.action, "CLOSE");
assert.notEqual(negativeCounterfactual.reason, "NEGATIVE_COUNTERFACTUAL_FAILED_TRADE");

// A trend winner is not closed on a short sequence, but a sustained reversal can
// still close it after the longer structural evidence threshold is reached.
const makeDecline = count => Array.from({ length: count }, (_, i) => ({
  at: base + i * 60 * 60_000,
  price: 110 - i * 0.25,
}));
const shortDecline = context.evaluate({
  side: "LONG", entryPrice: 90, currentPrice: 100, stopPrice: 70,
  trailProfile: "STRUCTURE", sampleLimit: 168, sampleIntervalMs: 60 * 60_000,
  state: { history: makeDecline(10), highWaterPrice: 110 },
  now: base + 10 * 60 * 60_000,
});
assert.notEqual(shortDecline.action, "CLOSE",
  "less than 12 structural samples must not trigger a discretionary profit reversal");
const confirmedDecline = context.evaluate({
  side: "LONG", entryPrice: 90, currentPrice: 98, stopPrice: 70,
  trailProfile: "STRUCTURE", sampleLimit: 168, sampleIntervalMs: 60 * 60_000,
  state: { history: makeDecline(48), highWaterPrice: 110 },
  now: base + 48 * 60 * 60_000,
});
assert.equal(confirmedDecline.action, "CLOSE");
assert.equal(confirmedDecline.reason, "CONFIRMED_TRAILING_PROFIT_REVERSAL_EXIT");

const positiveStructuralExit = evaluatePositivePositionHandler({
  netProfitableNow: true, trendProfile: true, sampleIntervalMs: 60 * 60_000,
  historyLength: 48, peakFavourablePct: 5, profitArmPct: 1, givebackPct: 3,
  atrProxyPct: 0.1, closeScore: 4, adverseTrend: true, adverseMomentum: true,
  priceAgainstMean: true, structureAgainst: true, adverseStreak: 8,
});
assert.equal(positiveStructuralExit.reason, "STRUCTURAL_PROFIT_REVERSAL_CONFIRMED");
assert.equal(evaluatePositivePositionHandler({
  netProfitableNow: true, trendProfile: true, sampleIntervalMs: 60 * 60_000,
  historyLength: 47, peakFavourablePct: 5, profitArmPct: 1, givebackPct: 3,
  atrProxyPct: 0.1, closeScore: 4, adverseTrend: true, adverseMomentum: true,
  priceAgainstMean: true, structureAgainst: true, adverseStreak: 8,
}), null, "positive manager waits for a complete multi-day evidence window");
const briefNegativeThesis = evaluateNegativePositionHandler({
  currentNetProfitPct: -8, trendProfile: true, sampleIntervalMs: 60 * 60_000,
  historyLength: 47, stopDistancePct: 15, atrProxyPct: 0.28, adverseMovePct: 13.5,
  closeScore: 4, adverseTrend: true, adverseMomentum: true, priceAgainstMean: true,
  structureAgainst: true, adverseStreak: 12,
});
assert.equal(briefNegativeThesis, null,
  "a negative position must not be closed before the multi-day handler has its full evidence window");
const invalidatedNegativeThesis = evaluateNegativePositionHandler({
  currentNetProfitPct: -13.5, trendProfile: true, sampleIntervalMs: 60 * 60_000,
  historyLength: 48, stopDistancePct: 15, atrProxyPct: 0.28, adverseMovePct: 13.5,
  closeScore: 4, adverseTrend: true, adverseMomentum: true, priceAgainstMean: true,
  structureAgainst: true, adverseStreak: 12,
});
assert.equal(invalidatedNegativeThesis.reason, "STRUCTURAL_THESIS_INVALIDATED");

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
