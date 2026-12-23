import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source = await readFile("production/ciel2.worker.js", "utf8");
assert.ok(source.includes("CIEL_LIMIT_REACH_EMPIRICAL_GATES_V1"));
assert.ok(source.includes("CIEL_MARKET_REGIME_ROUTER_V1"));
assert.ok(source.includes("LIMIT_REACH_REQUIRES_STABLE_GLOBAL_REGIME"));
assert.ok(source.includes("MULTIDAY_DISABLED_DURING_STABLE_REGIME"));
assert.ok(source.includes("FOUR_HOUR_TWO_SIDED_RANGE_CONFIRMED"));

const helperAliases = [...new Set([...source.matchAll(/\b__name\d*\b/g)].map((match) => match[0]))];
const noName = (target) => target;
function extractBetween(startText, endText) {
  const start = source.indexOf(startText);
  assert.notEqual(start, -1, "Missing helper: " + startText);
  const end = source.indexOf(endText, start + startText.length);
  assert.ok(end > start, "Missing end marker for: " + startText);
  return source.slice(start, end);
}
function loadHelper(startText, endText, name) {
  const body = extractBetween(startText, endText);
  return new Function(...helperAliases, body + "\nreturn " + name + ";")(...helperAliases.map(() => noName));
}

const classifyGlobalMarketRegime = loadHelper(
  "function classifyGlobalMarketRegime(", "function marketRegimeStrategyDecision(", "classifyGlobalMarketRegime"
);
const marketRegimeStrategyDecision = loadHelper(
  "function marketRegimeStrategyDecision(", "function shouldVetoAgainstBroadRegime(", "marketRegimeStrategyDecision"
);
const evaluateBroadMarketPositionBias = loadHelper(
  "function evaluateBroadMarketPositionBias(", "function buildContinuousMarketBreadth(", "evaluateBroadMarketPositionBias"
);
const classifyLimitReachEntryRegime = loadHelper(
  "function classifyLimitReachEntryRegime(", "function analyzeLimitReach(", "classifyLimitReachEntryRegime"
);
const limitReachEmpiricalGate = loadHelper(
  "function limitReachEmpiricalGate(", "\n\nfunction evaluateSignalQuality(", "limitReachEmpiricalGate"
);
const selectLimitReachCandidate = loadHelper(
  "function selectLimitReachCandidate(", "__name(selectLimitReachCandidate,", "selectLimitReachCandidate"
);

const now = Date.now();
const mixedFrames = {
  trendDirection: "MIXED",
  byTimeframe: {
    "15m": { direction: "MIXED", validCount: 18, medianReturnPct: 0.02 },
    "1h": { direction: "MIXED", validCount: 18, medianReturnPct: -0.03 },
    "4h": { direction: "MIXED", validCount: 18, medianReturnPct: 0.04 },
  },
};
const dailyMixed = new Map(Array.from({ length: 18 }, (_, index) => [
  "S" + index, { direction: "MIXED", strength: 0.05, availableHorizons: 5 },
]));
const dailyDirectional = (direction) => new Map(Array.from({ length: 18 }, (_, index) => [
  "S" + index, { direction, strength: 0.7, availableHorizons: 7 },
]));
const directionalRegime = (direction) => classifyGlobalMarketRegime({
  breadthRegime: { direction, confirmed: true, earlyConfirmed: false },
  multiTimeframeComparison: {
    trendDirection: direction,
    byTimeframe: Object.fromEntries(["15m", "1h", "4h"].map((key) => [
      key, { direction, validCount: 18, medianReturnPct: direction === "LONG" ? 1 : -1 },
    ])),
  },
  multiDayTrendBySymbol: dailyDirectional(direction),
  volatilitySnapshot: { ready: true, volatile: true, medianAtrExpansionRatio: 1.6 },
  expectedMarketCount: 18,
  now,
});

const stable = classifyGlobalMarketRegime({
  breadthRegime: { direction: "MIXED", confirmed: false, earlyConfirmed: false },
  multiTimeframeComparison: mixedFrames,
  multiDayTrendBySymbol: dailyMixed,
  volatilitySnapshot: { ready: true, volatile: false, medianAtrExpansionRatio: 1.08 },
  expectedMarketCount: 18,
  now,
});
const bullish = directionalRegime("LONG");
const bearish = directionalRegime("SHORT");
const mixed = classifyGlobalMarketRegime({
  breadthRegime: { direction: "LONG", confirmed: true, earlyConfirmed: false },
  multiTimeframeComparison: mixedFrames,
  multiDayTrendBySymbol: dailyMixed,
  volatilitySnapshot: { ready: true, volatile: false, medianAtrExpansionRatio: 1.08 },
  expectedMarketCount: 18,
  now,
});

assert.equal(stable.state, "STABLE");
assert.equal(bullish.state, "BULLISH");
assert.equal(bearish.state, "BEARISH");
assert.equal(mixed.state, "MIXED", "conflicting market timeframes must not be labelled bullish");
assert.equal(classifyGlobalMarketRegime({
  breadthRegime: { direction: "MIXED" }, multiTimeframeComparison: mixedFrames,
  multiDayTrendBySymbol: dailyMixed, volatilitySnapshot: { ready: false, volatile: false },
  expectedMarketCount: 18, now,
}).state, "MIXED", "missing volatility evidence must not be called stable");

assert.equal(marketRegimeStrategyDecision("LIMIT_REACH_RANGE_REVERSAL", "SHORT", stable).allowed, true);
assert.equal(marketRegimeStrategyDecision("1H_TREND+5M_PULLBACK+RECLAIM", "LONG", stable).allowed, true);
assert.equal(marketRegimeStrategyDecision("MULTIDAY_TREND_FOLLOWING", "LONG", stable).reason,
  "MULTIDAY_DISABLED_DURING_STABLE_REGIME");
assert.equal(marketRegimeStrategyDecision("MULTIDAY_TREND_FOLLOWING", "LONG", bullish).allowed, true);
assert.equal(marketRegimeStrategyDecision("MULTIDAY_TREND_FOLLOWING", "SHORT", bullish).allowed, false);
assert.equal(marketRegimeStrategyDecision("LIMIT_REACH_RANGE_REVERSAL", "LONG", bullish).allowed, false);
assert.equal(marketRegimeStrategyDecision("MULTIDAY_TREND_FOLLOWING", "SHORT", bearish).allowed, true);
assert.equal(marketRegimeStrategyDecision("MULTIDAY_TREND_FOLLOWING", "LONG", mixed).allowed, false);

// The position supervisor now consumes the same global regime as entry routing.
const staleFastBearishContext = {
  at: now,
  marketBreadth: { bySymbol: { BTC: { oneMinuteDirection: "SHORT", direction: "SHORT" } } },
  regime: { confirmed: true, direction: "SHORT", earlyConfirmed: true, earlyDirection: "SHORT",
    oneMinute: { direction: "SHORT", breadthPct: 90 }, fifteenMinuteConflict: false },
  marketRegime: stable
};
assert.equal(evaluateBroadMarketPositionBias({
  side: "LONG", symbol: "BTC", entryPrice: 100, currentPrice: 99.8,
  adaptive: { trailProfile: "DEFAULT", action: "CLOSE", reason: "ADAPTIVE_ADVERSE_CUT", closeScore: 3 },
  context: staleFastBearishContext, now
}), null, "stable global conditions must suppress a conflicting legacy fast-breadth label");
const confirmedBearishExit = evaluateBroadMarketPositionBias({
  side: "LONG", symbol: "BTC", entryPrice: 100, currentPrice: 99.7,
  adaptive: { trailProfile: "STRUCTURE", action: "HOLD", reason: "ADVERSE_MARKET_WATCH", closeScore: 2 },
  context: { at: now, marketBreadth: {}, regime: {}, marketRegime: bearish }, now
});
assert.equal(confirmedBearishExit.action, "CLOSE");
assert.equal(confirmedBearishExit.reason, "BROAD_MARKET_CONFIRMED_REVERSAL_EXIT");
const alignedBullishHold = evaluateBroadMarketPositionBias({
  side: "LONG", symbol: "BTC", entryPrice: 100, currentPrice: 101,
  adaptive: { trailProfile: "STRUCTURE", action: "CLOSE", reason: "ADAPTIVE_PROFIT_REVERSAL", closeScore: 4 },
  context: {
    at: now,
    marketBreadth: { bySymbol: { BTC: { oneMinuteDirection: "LONG", direction: "LONG" } } },
    regime: {},
    marketRegime: bullish
  }, now
});
assert.equal(alignedBullishHold.action, "HOLD");
assert.equal(alignedBullishHold.reason, "BROAD_MARKET_SUPPORTS_POSITION");

const flat = Array.from({ length: 240 }, (_, index) => 100 + Math.sin(index * Math.PI * 2 / 40) * 0.5);
const uptrend = Array.from({ length: 240 }, (_, index) => 100 + index * 0.025);
function candles(values) {
  const step = 60_000;
  return values.map((close, index) => {
    const open = index ? values[index - 1] : close;
    return {
      open_ts_ms: now - (values.length - index) * step,
      close_ts_ms: now - (values.length - index - 1) * step,
      open_price: open,
      high_price: Math.max(open, close) + 0.03,
      low_price: Math.min(open, close) - 0.03,
      close_price: close,
    };
  });
}
const rangeResult = classifyLimitReachEntryRegime(candles(flat), [], now);
const trendResult = classifyLimitReachEntryRegime(candles(uptrend), [], now);
const shortHistoryResult = classifyLimitReachEntryRegime(candles(flat.slice(-90)), [], now);
assert.equal(rangeResult.regime, "RANGE");
assert.equal(rangeResult.observationWindowMinutes, 240);
assert.equal(trendResult.regime, "TREND_UP");
assert.equal(shortHistoryResult.regime, "NO_TRADE",
  "a 90-minute sample must not be mistaken for a confirmed four-hour range");

const poorOutcomes = {
  bySymbolSide: {},
  bySideBreadth15m: {
    "LONG|BULLISH": { measuredTrades: 15, averageNetR: -0.20 },
    "SHORT|BEARISH": { measuredTrades: 14, averageNetR: -0.10 },
    "LONG|BEARISH": { measuredTrades: 13, averageNetR: -0.08 },
  },
};
const positiveIntradayShortOutcomes = {
  bySymbolSide: {},
  bySideBreadth15m: { "SHORT|BEARISH": { measuredTrades: 14, averageNetR: 0.15 } },
};
const broadUp = { status: "READY", n5: 17, n15: 17, up5Pct: 90, up15Pct: 88 };
const broadDown = { status: "READY", n5: 17, n15: 17, up5Pct: 12, up15Pct: 18 };
const mixedBreadth = { status: "READY", n5: 17, n15: 17, up5Pct: 50, up15Pct: 52 };

assert.equal(limitReachEmpiricalGate(
  { symbol: "BTC", side: "LONG", entryVariant: "OUTER_RANGE_BASELINE" }, broadUp, poorOutcomes
).reason, "LIMIT_REACH_BASELINE_LONG_BLOCKED_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(
  { symbol: "BTC", side: "SHORT", entryVariant: "OUTER_RANGE_BASELINE" }, broadDown, poorOutcomes
).reason, "LIMIT_REACH_BASELINE_SHORT_NEGATIVE_PAPER_EXPECTANCY");
assert.equal(limitReachEmpiricalGate(
  { symbol: "ETH", side: "LONG", entryVariant: "INTRADAY_REPEATED_LEVEL" }, broadDown, poorOutcomes
).reason, "LIMIT_REACH_INTRADAY_LONG_NEGATIVE_PAPER_EXPECTANCY");
assert.equal(limitReachEmpiricalGate(
  { symbol: "ETH", side: "SHORT", entryVariant: "INTRADAY_REPEATED_LEVEL" }, broadDown, positiveIntradayShortOutcomes
).allowed, true);
assert.equal(limitReachEmpiricalGate(
  { symbol: "ETH", side: "SHORT", entryVariant: "INTRADAY_REPEATED_LEVEL" }, mixedBreadth, null
).allowed, true, "stable-range Limit Reach must not require a directional market");

const baselineLong = { side: "LONG", entryVariant: "OUTER_RANGE_BASELINE" };
const baselineShort = { side: "SHORT", entryVariant: "OUTER_RANGE_BASELINE" };
const intradayShort = { side: "SHORT", entryVariant: "INTRADAY_REPEATED_LEVEL" };
assert.equal(selectLimitReachCandidate(baselineLong, intradayShort), baselineLong);
assert.equal(selectLimitReachCandidate(baselineShort, intradayShort), intradayShort);
assert.equal(selectLimitReachCandidate(null, intradayShort), intradayShort);

console.log("PASS: four-state regime classification, four-hour range detection, regime-specific routing, and outcome-aware Limit Reach gates.");
