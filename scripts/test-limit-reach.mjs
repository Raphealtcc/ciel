import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLimitReach } from "../src/limit-reach.js";

const now = 1_800_000_000_000;

function fixture5m(side = "SHORT", supportReactionCount = 5, supportPrice = 99.5) {
  const rows = [];
  const highs = new Set([30, 80, 130, 180, 230]);
  const lows = new Set([55, 105, 155, 205, 255].slice(0, supportReactionCount));
  for (let i = 0; i < 288; i++) {
    let open = 100.25, high = 100.35, low = 100.15, close = 100.25;
    if (highs.has(i)) { open = 100.42; high = 100.5; low = 100.26; close = 100.3; }
    if (lows.has(i)) { open = supportPrice + 0.12; high = supportPrice + 0.24; low = supportPrice; close = supportPrice + 0.20; }
    rows.push({
      open_ts_ms: now - (288 - i) * 300_000,
      close_ts_ms: now - (287 - i) * 300_000 - 30_000,
      open_price: open, high_price: high, low_price: low, close_price: close, volume: 100,
    });
  }
  const last = rows[rows.length - 1];
  if (side === "SHORT") Object.assign(last, { open_price: 100.48, high_price: 100.55, low_price: 100.35, close_price: 100.4 });
  else Object.assign(last, { open_price: 99.52, high_price: 99.65, low_price: 99.45, close_price: 99.6 });
  return rows;
}

function fixture1m(side = "SHORT", delayedTouch = false, supportReactionCount = 5, supportPrice = 99.5) {
  const rows = [];
  const highs = new Set([20, 60, 100, 140, 180, 220]);
  const lows = new Set([40, 80, 120, 160, 200].slice(0, supportReactionCount));
  const interiorLows = new Set([30, 70, 110, 150, 190, 230]);
  for (let i = 0; i < 240; i++) {
    let open = 100.25, high = 100.32, low = 100.18, close = 100.25;
    if (highs.has(i)) { open = 100.42; high = 100.5; low = 100.26; close = 100.3; }
    if (lows.has(i)) { open = supportPrice + 0.12; high = supportPrice + 0.24; low = supportPrice; close = supportPrice + 0.20; }
    // Frequent interior lows must not displace the outer repeated range floor.
    if (interiorLows.has(i)) { open = 100.05; high = 100.12; low = 99.95; close = 100.04; }
    rows.push({
      open_ts_ms: now - (240 - i) * 60_000,
      close_ts_ms: now - (239 - i) * 60_000 - 30_000,
      open_price: open, high_price: high, low_price: low, close_price: close, volume: 10,
    });
  }
  const last = rows.at(-1);
  if (side === "SHORT" && delayedTouch) {
    Object.assign(rows.at(-3), { open_price: 100.4, high_price: 100.56, low_price: 100.28, close_price: 100.48 });
    Object.assign(rows.at(-2), { open_price: 100.48, high_price: 100.51, low_price: 100.34, close_price: 100.44 });
    Object.assign(last, { open_price: 100.44, high_price: 100.46, low_price: 100.3, close_price: 100.38 });
  } else if (side === "SHORT") {
    Object.assign(last, { open_price: 100.48, high_price: 100.55, low_price: 100.35, close_price: 100.4 });
  } else {
    Object.assign(last, { open_price: 99.52, high_price: 99.65, low_price: 99.45, close_price: 99.6 });
  }
  return rows;
}

const minuteShortDiagnostics = [];
const minuteShort = analyzeLimitReach("ETH", fixture5m("SHORT"), now, minuteShortDiagnostics, fixture1m("SHORT"));
assert.ok(minuteShort, "a repeated 1m resistance rejection should produce a SHORT without waiting for the next 5m close");
assert.equal(minuteShort.side, "SHORT");
assert.equal(minuteShort.entryTimeframe, "1m");
assert.equal(minuteShort.edgeRejectionConfirmed, true, "the analyzer must explicitly expose confirmed edge rejection evidence");
assert.equal(minuteShort.zoneTimeframe, "5m", "fresh 5m structure must define the paired range while 1m candles time the entry");
assert.equal(minuteShort.scoreModel, "limit-reach-paired-range-rejection-v9");
assert.ok(minuteShort.stopPrice > fixture1m("SHORT").at(-1).high_price, "SHORT stop must sit beyond the 1m rejection wick");
assert.ok(minuteShort.targetPct / minuteShort.stopPct >= 1.45);
assert.ok(minuteShort.rangeGapPct >= 0.005, "selected range edges must be materially separated");
assert.ok(minuteShort.zones.support.level <= 99.7, "outer repeated support must be selected instead of the frequent interior 99.95 pivots");
assert.equal(minuteShort.targetSource, "OPPOSING_REPEATED_RANGE_EDGE");
assert.equal(minuteShortDiagnostics.length, 0);

const expectedHistoricalProfiles = [
  ["BTC", 74, 0.20000], ["ETH", 75, 0.22855], ["SOL", 78, 0.25270],
  ["XRP", 78, 0.23800], ["AAVE", 83, 0.33355], ["HYPE", 88, 0.35945],
];
for (const [symbol, holdMinutes, minimumTargetPct] of expectedHistoricalProfiles) {
  const diagnostics = [];
  const setup = analyzeLimitReach(symbol, fixture5m("SHORT"), now, diagnostics, fixture1m("SHORT"));
  assert.ok(setup, symbol + " should retain a valid profiled five-minute range setup");
  assert.equal(setup.side, "SHORT");
  assert.equal(setup.holdMinutes, holdMinutes);
  assert.ok(setup.targetPct >= minimumTargetPct);
  assert.equal(setup.zoneTimeframe, "5m");
  assert.equal(setup.historicalProfile.observationWindowDays, 7);
  assert.equal(diagnostics.length, 0);
}


// Entry edge can have stronger evidence than its opposing target edge.
const sparseTargetDiagnostics = [];
const sparseTarget = analyzeLimitReach("ETH", fixture5m("SHORT", 2), now, sparseTargetDiagnostics, fixture1m("SHORT", false, 2));
assert.ok(sparseTarget, "three-plus resistance reactions with two opposing support reactions should remain actionable");
assert.equal(sparseTarget.side, "SHORT");
assert.ok(sparseTarget.repeatedTouches.high >= 3);
assert.equal(sparseTarget.repeatedTouches.low, 2);
assert.equal(sparseTargetDiagnostics.length, 0);

// Do not reject a sound wider rotation solely because its range exceeds 1.5%.
const wideRangeDiagnostics = [];
const wideRange = analyzeLimitReach("ETH", fixture5m("SHORT", 2, 98.5), now, wideRangeDiagnostics, fixture1m("SHORT", false, 2, 98.5));
assert.ok(wideRange, "a repeated resistance rejection may target a wider opposing edge");
assert.ok(wideRange.rangeGapPct > 0.015);
assert.ok(wideRange.targetPct <= 4.0);
assert.equal(wideRange.targetSource, "OPPOSING_REPEATED_RANGE_EDGE");
assert.equal(wideRangeDiagnostics.length, 0);

const delayedTouchDiagnostics = [];
const delayedTouch = analyzeLimitReach("ETH", fixture5m("SHORT"), now, delayedTouchDiagnostics, fixture1m("SHORT", true));
assert.ok(delayedTouch, "an edge touch in the previous three closed 1m candles followed by rejection should be actionable");
assert.equal(delayedTouch.side, "SHORT");
assert.equal(delayedTouch.entryTimeframe, "1m");
assert.equal(delayedTouchDiagnostics.length, 0);

const minuteLongDiagnostics = [];
const minuteLong = analyzeLimitReach("ETH", fixture5m("LONG"), now, minuteLongDiagnostics, fixture1m("LONG"));
assert.ok(minuteLong, "a repeated 1m support rejection should produce a LONG");
assert.equal(minuteLong.side, "LONG");
assert.equal(minuteLong.entryTimeframe, "1m");
assert.equal(minuteLong.zoneTimeframe, "5m", "fresh 5m structure must define the paired range while 1m candles time the entry");
assert.ok(minuteLong.stopPrice < fixture1m("LONG").at(-1).low_price, "LONG stop must sit beyond the 1m rejection wick");
assert.equal(minuteLongDiagnostics.length, 0);

const fallbackDiagnostics = [];
const fallback = analyzeLimitReach("BTC", fixture5m("SHORT"), now, fallbackDiagnostics);
assert.ok(fallback, "the original 5m-only path remains as a fallback");
assert.equal(fallback.entryTimeframe, "5m");

const staleMinute = fixture1m("SHORT").map(row => ({...row,open_ts_ms:row.open_ts_ms-10*60_000,close_ts_ms:row.close_ts_ms-10*60_000}));
const staleDiagnostics = [];
const staleResult = analyzeLimitReach("ETH", fixture5m("SHORT"), now, staleDiagnostics, staleMinute);
assert.ok(staleResult, "stale 1m history should safely fall back to the valid 5m path");
assert.equal(staleResult.entryTimeframe, "5m");


// Regression: a resistance slightly overshot by the current quote must remain
// the active edge. A stale support touch cannot turn that upper-edge test LONG.
const upperEdgeDrift = fixture1m("LONG");
for (let i = 0; i < upperEdgeDrift.length; i++) {
  if (i % 40 === 20) Object.assign(upperEdgeDrift[i], {
    open_price: 100.42, high_price: 100.56, low_price: 100.26, close_price: 100.30,
  });
}
Object.assign(upperEdgeDrift.at(-3), {open_price:100.48,high_price:100.58,low_price:100.34,close_price:100.46});
Object.assign(upperEdgeDrift.at(-2), {open_price:100.46,high_price:100.53,low_price:100.31,close_price:100.39});
Object.assign(upperEdgeDrift.at(-1), {open_price:100.39,high_price:100.47,low_price:100.28,close_price:100.34});
const upperEdgeDiagnostics = [];
const upperEdgeResult = analyzeLimitReach("ETH", fixture5m("LONG"), now, upperEdgeDiagnostics, upperEdgeDrift);
assert.ok(!upperEdgeResult || upperEdgeResult.side === "SHORT",
  "an upper resistance test must never produce a LONG from an earlier support touch");

// A support touch followed by a move toward the middle/upper range is stale;
// no LONG should be entered merely because support was touched in the lookback.
const chasedLong = fixture1m("LONG");
Object.assign(chasedLong.at(-3), {open_price:99.52,high_price:99.65,low_price:99.45,close_price:99.60});
Object.assign(chasedLong.at(-2), {open_price:99.90,high_price:100.12,low_price:99.88,close_price:100.08});
Object.assign(chasedLong.at(-1), {open_price:100.08,high_price:100.22,low_price:100.02,close_price:100.18});
const chasedDiagnostics = [];
const chasedResult = analyzeLimitReach("ETH", fixture5m("LONG"), now, chasedDiagnostics, chasedLong);
assert.ok(!chasedResult || chasedResult.side !== "LONG",
  "a support touch followed by a chased entry must not produce a LONG");

const latestSupportAfterResistance = fixture1m("SHORT");
Object.assign(latestSupportAfterResistance.at(-3), {
  open_price: 100.48, high_price: 100.56, low_price: 100.30, close_price: 100.36,
});
Object.assign(latestSupportAfterResistance.at(-2), {
  open_price: 99.68, high_price: 99.76, low_price: 99.45, close_price: 99.61,
});
Object.assign(latestSupportAfterResistance.at(-1), {
  open_price: 99.52, high_price: 99.65, low_price: 99.45, close_price: 99.60,
});
const latestSupportDiagnostics = [];
const latestSupportResult = analyzeLimitReach("SOL", fixture5m("LONG"), now, latestSupportDiagnostics, latestSupportAfterResistance);
assert.ok(!latestSupportResult || latestSupportResult.side === "LONG",
  "the latest support test must win over an older resistance touch");

const bothEdgesSameCandle = fixture1m("SHORT");
Object.assign(bothEdgesSameCandle.at(-1), {
  open_price: 100.0, high_price: 100.56, low_price: 99.45, close_price: 100.0,
});
const bothEdgesDiagnostics = [];
const bothEdgesResult = analyzeLimitReach("BTC", fixture5m("SHORT"), now, bothEdgesDiagnostics, bothEdgesSameCandle);
assert.ok(!bothEdgesResult,
  "a candle touching both paired range edges is ambiguous and cannot trigger an entry");

const quality = await import("../src/signal-quality.js");
const longQuality = quality.evaluateSignalQuality({
  candidate: {
    symbol: "ETH", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
    edgeRejectionConfirmed: true,
  },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(longQuality.threshold, 76);
assert.equal(longQuality.allowed, true);
assert.ok(!longQuality.vetoes.includes("HIGHER_TIMEFRAME_FORECAST_DISAGREEMENT"));

const shortQuality = quality.evaluateSignalQuality({
  candidate: {
    symbol: "ETH", side: "SHORT", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_ATR_PROJECTION_TARGET"],
  },
  forecast: { available: true, medianReturnPct: -0.01, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(shortQuality.allowed, true);

const wrongEdgeQuality = quality.evaluateSignalQuality({
  candidate: {
    symbol: "ETH", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_ATR_PROJECTION_TARGET"],
  },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: 0.15, return15mPct: 0.15, return60mPct: 0.50, trendProjection5mPct: 0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.ok(wrongEdgeQuality.vetoes.some(item => item.startsWith("INCOMPLETE_STRATEGY_STRUCTURE:")));

const noEntry = fixture5m("SHORT");
Object.assign(noEntry.at(-1), {open_price:100,high_price:100.12,low_price:99.88,close_price:100});
const noEntryDiagnostics=[];
assert.equal(analyzeLimitReach("ETH",noEntry,now,noEntryDiagnostics),null,"mid-range 5m candles must not trigger entries");
assert.ok(noEntryDiagnostics.length>0);

const stale5m = fixture5m("SHORT").map(row=>({...row,open_ts_ms:row.open_ts_ms-20*60_000,close_ts_ms:row.close_ts_ms-20*60_000}));
const stale5mDiagnostics=[];
assert.equal(analyzeLimitReach("ETH",stale5m,now,stale5mDiagnostics),null,
  "stale 5m data without fresh 1m structure must still be rejected");

const staleFiveFreshMinuteDiagnostics = [];
const staleFiveFreshMinute = analyzeLimitReach("DOGE", stale5m, now, staleFiveFreshMinuteDiagnostics, fixture1m("SHORT"));
assert.equal(staleFiveFreshMinute, null,
  "a fresh 1m-only range still cannot bypass the minimum 1.45R requirement");
assert.equal(staleFiveFreshMinuteDiagnostics.at(-1)?.reason, "LIMIT_REACH_RANGE_TRADE_NOT_WORTH_TAKING");
assert.equal(staleFiveFreshMinuteDiagnostics.at(-1)?.entryTimeframe, "1m",
  "the 1m-only structure reached entry validation but was rejected for insufficient reward-to-risk");

const staleFiveShortMinute = fixture1m("SHORT").slice(-120);
const staleFiveShortMinuteDiagnostics = [];
assert.equal(analyzeLimitReach("DOGE", stale5m, now, staleFiveShortMinuteDiagnostics, staleFiveShortMinute), null,
  "less than three hours of 1m history must not replace stale 5m structure");

const strategySource = await readFile("src/limit-reach.js", "utf8");
assert.ok(!strategySource.includes("env.DB") && !strategySource.includes("fetch("));
console.log("PASS: Limit Reach v4 selects distinct local range edges, times 1m rejection across three closed bars, preserves 5m fallback and retains all quality/risk gates.");


// v6 regressions: preserve overshot edges, require a paired range and a true wick.
assert.ok(strategySource.includes("distanceToZone(zone) <= maxDistancePct"));
assert.ok(strategySource.includes("minimumReactions: 2"));
assert.ok(strategySource.includes("minimumAnchorReactions = Number(options.minimumAnchorReactions ?? 3)"));
assert.ok(strategySource.includes("minimumTargetReactions = Number(options.minimumTargetReactions ?? 2)"));
assert.ok(strategySource.includes("rejectionAtMs: rejectionCandle?.closeAt ?? last.closeAt"));
assert.ok(strategySource.includes('reason: "Limit Reach v9 confirmed a "'));
assert.ok(strategySource.includes("the opposing target edge at least two"));
assert.ok(strategySource.includes("oneMinuteStructureReady = useOneMinute && oneCandles.length >= 180"));
assert.ok(strategySource.includes("const fiveZones = fiveMinuteReady"));
assert.ok(strategySource.includes("LIMIT_REACH_NO_VALID_PAIRED_RANGE"));
assert.ok(!strategySource.includes("ATR_RISK_PROJECTION"));
assert.ok(!strategySource.includes("(useOneMinute && candle.close < candle.open)"));
assert.ok(!strategySource.includes("(useOneMinute && candle.close > candle.open)"));
assert.ok(strategySource.includes("LIMIT_REACH_OPPOSING_RANGE_EDGE_UNAVAILABLE"));
console.log("PASS: Limit Reach v9 preserves three entry-edge reactions, accepts two target-edge reactions, and keeps stop/target/R:R gates.");

assert.ok(strategySource.includes("const reactionEvidence = Math.min(0.08"));
assert.ok(strategySource.includes("const wickEvidence = clamp(rejectionWickStrength"));
assert.ok(strategySource.includes("const timeframeEvidence = useOneMinute ? 0.02 : 0"));
assert.ok(!strategySource.includes("0.76 + Math.min(0.08, (signalZone.reactions - 2)"));

assert.ok(strategySource.includes("support.upper < resistance.lower"),
  "a structural range must have distinct, non-overlapping support and resistance bands");
assert.ok(strategySource.includes("const structuralCandidates = []"),
  "the strategy must select one coherent timeframe pair rather than merge unrelated 1m/5m zones");
assert.ok(!strategySource.includes('shortRejection = selectedRange.anchorSide === "RESISTANCE"'),
  "a short must be determined by an actual rejection at resistance, not a distance heuristic");
assert.ok(!strategySource.includes('longRejection = selectedRange.anchorSide === "SUPPORT"'),
  "a long must be determined by an actual rejection at support, not a distance heuristic");
assert.ok(strategySource.includes("Do not silently resolve a midpoint/tie as resistance."),
  "equal-distance boundaries must not default to SHORT");
console.log("PASS: Limit Reach v9 requires coherent non-overlapping range boundaries and derives direction from the latest rejected edge.");
