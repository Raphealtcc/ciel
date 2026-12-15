import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");

// The actual bundled helper is evaluated so the numerical direction weighting
// is covered, not merely searched for as text.
const helperStart = worker.indexOf("function candidateDirectionalEvidenceAdjustment(");
const helperEnd = worker.indexOf('__name(candidateDirectionalEvidenceAdjustment, "candidateDirectionalEvidenceAdjustment");', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, "directional evidence helper must exist");
const helperSource = worker.slice(helperStart, helperEnd);
const score = new Function(helperSource + "\nreturn candidateDirectionalEvidenceAdjustment;")();

const bullishMarket = {
  marketBreadth: { n5: 18, n15: 18, up5Pct: 82, up15Pct: 76 },
  orderFlow: {
    status: "INSUFFICIENT",
    tradeCount: 12,
    tradeImbalance: 0.92,
    bookEvents: 0,
    active10sBuckets: 0,
    bookImbalance: null
  }
};
const bullishForecast = {
  components: { return5mPct: 0.22, return15mPct: 0.42, return60mPct: 0.80 }
};
const shortContinuation = score(
  { side: "SHORT", strategy: "MULTIDAY_TREND_FOLLOWING" },
  bullishMarket,
  bullishForecast
);
const longContinuation = score(
  { side: "LONG", strategy: "MULTIDAY_TREND_FOLLOWING" },
  bullishMarket,
  bullishForecast
);
assert.ok(shortContinuation.adjustment < -0.04,
  "a continuation short should be ranked down when trend, breadth and fresh trade flow are bullish");
assert.ok(longContinuation.adjustment > 0.04,
  "a continuation long should benefit from aligned direction evidence");

// Reversal candidates should be less dominated by the broad trend, but direct
// opposing trade pressure must still count even when the book is unavailable.
const shortReversal = score(
  { side: "SHORT", strategy: "LIMIT_REACH_RANGE_REVERSAL" },
  bullishMarket,
  bullishForecast
);
assert.ok(shortReversal.adjustment < 0,
  "a reversal short should still be penalised by directly opposing fresh trade pressure");
assert.ok(Math.abs(shortReversal.adjustment) < Math.abs(shortContinuation.adjustment),
  "a reversal candidate must not receive the same trend-following penalty as a continuation candidate");

// Missing or stale microstructure must not be interpreted as a contrary signal.
const staleMarket = {
  marketBreadth: { n5: 18, n15: 18, up5Pct: 50, up15Pct: 50 },
  orderFlow: { status: "STALE", tradeCount: 200, tradeImbalance: -1, bookEvents: 0, active10sBuckets: 0, bookImbalance: -1 }
};
const stale = score({ side: "LONG", strategy: "MULTIDAY_TREND_FOLLOWING" }, staleMarket, {});
assert.equal(stale.adjustment, 0, "stale order flow must not influence candidate direction");

const breadthStart = worker.indexOf("function candidateBreadthPriority(");
const breadthEnd = worker.indexOf('__name(candidateBreadthPriority, "candidateBreadthPriority");', breadthStart);
assert.ok(breadthStart >= 0 && breadthEnd > breadthStart);
const breadthSource = worker.slice(breadthStart, breadthEnd);
const breadthPriority = new Function(breadthSource + "\nreturn candidateBreadthPriority;")();
const confirmedBull = { direction: "LONG", isConfirmed: true, isAccelerating: true };
const trendBoost = breadthPriority({ side: "LONG", strategy: "MULTIDAY_TREND_FOLLOWING" }, confirmedBull);
const reversalBoost = breadthPriority({ side: "LONG", strategy: "LIMIT_REACH_RANGE_REVERSAL" }, confirmedBull);
assert.ok(trendBoost > reversalBoost, "broad trend priority should be damped for reversal strategies");

assert.ok(worker.includes("orderFlowContradictionPenalty += signedTradePressure <= -0.65 ? 4 : 2"));
assert.ok(worker.includes("orderFlowContradictionPenalty += signedBookPressure <= -0.25 ? 3 : 2"));
assert.ok(worker.includes("this.orderFlow[symbol] = appendBookFlowSnapshot(this.orderFlow[symbol]"));
assert.ok(worker.includes("websocketDiagnostics: { channelCounts: { ...this.wsChannelCounts }"));
assert.ok(worker.includes("var CYCLE = 1 * 6e4;"), "one-minute advisor cadence must remain unchanged");
assert.ok(worker.includes("const paperSide = researchSide"), "research direction must not be inverted");
assert.ok(worker.includes("const initialRiskCandidates = candidates.slice()"));
assert.ok(worker.includes("candidate.adaptiveScore = Number(candidate.confidence) * candidate.adaptiveMultiplier + candidate.strategyPriority + feeEdgePriority + Number(candidate.directionalEvidenceAdjustment.adjustment || 0)"));

const stripped = worker.replace(/\nexport \{[\s\S]*?\n\};/, "");
new Function(stripped);

console.log("PASS: directional confluence ranks opposing setups lower, reversal bias remains distinct, stale flow is ignored, fallback book receipts are retained, health counters are exposed, and cadence/direction are preserved.");
