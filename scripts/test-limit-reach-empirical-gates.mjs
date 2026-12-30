import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source = await readFile("production/ciel2.worker.js", "utf8");
assert.ok(source.includes("CIEL_LIMIT_REACH_EMPIRICAL_GATES_V1"));

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name}`);
  const end = source.indexOf(`\n__name(${name},`, start);
  assert.notEqual(end, -1, `Missing end marker for ${name}`);
  return source.slice(start, end);
}

const selectLimitReachCandidate = new Function(
  extractFunction("selectLimitReachCandidate") + "; return selectLimitReachCandidate;"
)();
const limitReachEmpiricalGate = new Function(
  extractFunction("limitReachEmpiricalGate") + "; return limitReachEmpiricalGate;"
)();

const baselineLong = { side: "LONG", entryVariant: "OUTER_RANGE_BASELINE" };
const baselineShort = { side: "SHORT", entryVariant: "OUTER_RANGE_BASELINE" };
const intradayLong = { side: "LONG", entryVariant: "INTRADAY_REPEATED_LEVEL" };
const intradayShort = { side: "SHORT", entryVariant: "INTRADAY_REPEATED_LEVEL" };
const broadDown = { status: "READY", n5: 17, n15: 17, up5Pct: 15, up15Pct: 18 };
const broadUp = { status: "READY", n5: 17, n15: 17, up5Pct: 92, up15Pct: 88 };
const mixed = { status: "READY", n5: 17, n15: 17, up5Pct: 50, up15Pct: 55 };

const fresh = (candidate) => ({
  ...candidate,
  edgeRejectionConfirmed: true,
  rangePositionEntryConfirmed: true,
  rejectionValidationStatus: "CONFIRMED"
});
const unconfirmedBaselineLong = {
  ...baselineLong, confidence: 0.95, stopPct: 0.4, targetPct: 1.2,
  edgeRejectionConfirmed: false, rangePositionEntryConfirmed: true,
  rejectionValidationStatus: "NOT_PRESENT"
};
const unconfirmedBaselineShort = {
  ...baselineShort, confidence: 0.95, stopPct: 0.4, targetPct: 1.2,
  edgeRejectionConfirmed: false, rangePositionEntryConfirmed: true,
  rejectionValidationStatus: "NOT_PRESENT"
};
const confirmedIntradayLong = fresh({
  ...intradayLong, confidence: 0.75, stopPct: 0.7, targetPct: 1.1,
  intradayLevelScore: 86, rejectionQualityScore: 0.8,
  repeatedTouches: { high: 3, low: 3 }
});
const confirmedIntradayShort = fresh({
  ...intradayShort, confidence: 0.75, stopPct: 0.7, targetPct: 1.1,
  intradayLevelScore: 86, rejectionQualityScore: 0.8,
  repeatedTouches: { high: 3, low: 3 }
});

// A confirmed live edge rejection outranks an unconfirmed range-position
// candidate, regardless of LONG/SHORT direction.
assert.equal(selectLimitReachCandidate(unconfirmedBaselineLong, confirmedIntradayShort), confirmedIntradayShort);
assert.equal(selectLimitReachCandidate(unconfirmedBaselineShort, confirmedIntradayLong), confirmedIntradayLong);
assert.equal(selectLimitReachCandidate(null, confirmedIntradayShort), confirmedIntradayShort);
assert.equal(selectLimitReachCandidate(unconfirmedBaselineShort, null), unconfirmedBaselineShort);
assert.equal(selectLimitReachCandidate(null, null), null);

// When both candidates are confirmed, score confidence, fee-adjusted R:R,
// and repeated-level evidence without a side-specific preference.
const strongBaselineLong = fresh({
  ...baselineLong, confidence: 0.96, stopPct: 0.25, targetPct: 1.4,
  repeatedTouches: { high: 3, low: 3 }
});
const weakIntradayShort = fresh({
  ...intradayShort, confidence: 0.72, stopPct: 0.8, targetPct: 0.9,
  intradayLevelScore: 35, rejectionQualityScore: 0.4
});
assert.equal(selectLimitReachCandidate(strongBaselineLong, weakIntradayShort), strongBaselineLong);
const weakBaselineShort = fresh({
  ...baselineShort, confidence: 0.72, stopPct: 0.8, targetPct: 0.9
});
const strongIntradayLong = fresh({
  ...intradayLong, confidence: 0.90, stopPct: 0.25, targetPct: 1.2,
  intradayLevelScore: 92, rejectionQualityScore: 0.95,
  repeatedTouches: { high: 4, low: 4 }
});
assert.equal(selectLimitReachCandidate(weakBaselineShort, strongIntradayLong), strongIntradayLong);
const tiedBaseline = fresh({
  ...baselineLong, confidence: 0.8, stopPct: 0.4, targetPct: 0.8
});
const tiedIntraday = fresh({
  ...intradayShort, confidence: 0.8, stopPct: 0.4, targetPct: 0.8
});
assert.equal(selectLimitReachCandidate(tiedBaseline, tiedIntraday), tiedIntraday);

// The empirical gate is directional, not a hard-coded expectancy table by strategy variant.
assert.equal(limitReachEmpiricalGate(baselineLong, broadDown).reason,
  "LIMIT_REACH_LONG_OPPOSES_BROAD_DOWN_BREADTH");
assert.equal(limitReachEmpiricalGate(intradayLong, broadDown).reason,
  "LIMIT_REACH_LONG_OPPOSES_BROAD_DOWN_BREADTH");
assert.equal(limitReachEmpiricalGate(baselineShort, broadDown).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayShort, broadDown).allowed, true);

assert.equal(limitReachEmpiricalGate(baselineShort, broadUp).reason,
  "LIMIT_REACH_SHORT_OPPOSES_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(intradayShort, broadUp).reason,
  "LIMIT_REACH_SHORT_OPPOSES_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(baselineLong, broadUp).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayLong, broadUp).allowed, true);

assert.equal(limitReachEmpiricalGate(baselineLong, mixed).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayShort, mixed).allowed, true);
const confirmedSymbolRange = { regime: "RANGE", observationWindowMinutes: 1440 };
assert.equal(limitReachEmpiricalGate({ ...baselineLong, symbolLimitReachRegime: confirmedSymbolRange }, broadDown).allowed, true,
  "a confirmed per-symbol range must not be vetoed solely by opposite global breadth");
assert.equal(limitReachEmpiricalGate({ ...intradayShort, limitReachLocalRegime: confirmedSymbolRange }, broadUp).allowed, true,
  "a confirmed per-symbol post-impulse range must remain eligible against broad bullish breadth");

const missing = limitReachEmpiricalGate(intradayShort, null);
assert.equal(missing.allowed, true);
assert.equal(missing.breadthReady, false);
const insufficient = limitReachEmpiricalGate(intradayLong, { ...broadDown, n5: 3 });
assert.equal(insufficient.allowed, true);
assert.equal(insufficient.breadthReady, false);

const entryMarketRegimeStrategyDecision = new Function(
  extractFunction("entryMarketRegimeStrategyDecision") + "; return entryMarketRegimeStrategyDecision;"
)();
const localRange = { regime: "RANGE", observationWindowMinutes: 240 };
const unconfirmedBaselineDecision = entryMarketRegimeStrategyDecision({
  ...unconfirmedBaselineLong,
  strategy: "LIMIT_REACH_RANGE_REVERSAL",
  limitReachLocalRegime: localRange
}, { state: "MIXED", direction: "MIXED" });
assert.equal(unconfirmedBaselineDecision.allowed, false);
assert.equal(unconfirmedBaselineDecision.reason, "LIMIT_REACH_REQUIRES_FRESH_EDGE_REJECTION");
const confirmedIntradayDecision = entryMarketRegimeStrategyDecision({
  ...confirmedIntradayShort,
  strategy: "LIMIT_REACH_RANGE_REVERSAL",
  limitReachLocalRegime: localRange
}, { state: "MIXED", direction: "MIXED" });
assert.equal(confirmedIntradayDecision.allowed, true);

console.log("CIEL Limit Reach candidate-selection and directional-breadth regression tests passed.");
