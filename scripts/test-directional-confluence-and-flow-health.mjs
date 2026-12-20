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

// Exercise the actual signal-quality scorer with a sparse but fresh opposing
// trade stream. This is a penalty, not a new veto.
const qualityStart = worker.indexOf("function evaluateSignalQuality(");
const qualityEnd = worker.indexOf('__name(evaluateSignalQuality, "evaluateSignalQuality");', qualityStart);
assert.ok(qualityStart >= 0 && qualityEnd > qualityStart);
const finite3 = value => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const evaluateQuality = new Function(
  "finite3", "isCounterTrend", "limitReachEmpiricalGate", "structureEvidence",
  "regimeEvidence", "shadowHorizonMinutesForStrategy",
  worker.slice(qualityStart, qualityEnd) + "\nreturn evaluateSignalQuality;"
)(
  finite3,
  () => false,
  () => ({ allowed: true, reason: null, variant: "RANGE_EDGE", breadthReady: true, broadUp: false, broadDown: false, up5Pct: 50, up15Pct: 50 }),
  () => ({ score: 25, complete: true, detail: "complete", missing: [] }),
  () => ({ score: 5, allowed: true, reason: "OK" }),
  () => 180
);
const baseQualityInput = {
  candidate: { symbol: "ADA", side: "SHORT", strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "RANGE_SCALP", stopPct: 0.2, targetPct: 0.5, rangePositionEntryConfirmed: true },
  forecast: { components: { return5mPct: 0.04, return15mPct: 0.14, return60mPct: 0.30, trendProjection5mPct: 0.01 }, medianReturnPct: 0.04 },
  market: { spreadBps: 2, topDepthUsd: 10000, volume: 1000000, funding: 0, premiumBps: 0, oiChangePct: 0,
    marketBreadth: { up5Pct: 50, up15Pct: 50, n5: 18, n15: 18 },
    orderFlow: { status: "INSUFFICIENT", bookEvents: 0, tradeCount: 10, active10sBuckets: 0, tradeImbalance: 0.95, bookImbalance: null } }
};
const opposedQuality = evaluateQuality(baseQualityInput);
const alignedQuality = evaluateQuality({
  ...baseQualityInput,
  candidate: { ...baseQualityInput.candidate, side: "LONG" }
});
const staleQuality = evaluateQuality({
  ...baseQualityInput,
  market: { ...baseQualityInput.market, orderFlow: { ...baseQualityInput.market.orderFlow, status: "STALE" } }
});
assert.equal(opposedQuality.orderFlowContradictionPenalty, 4);
assert.equal(alignedQuality.orderFlowContradictionPenalty, 0);
assert.equal(staleQuality.orderFlowContradictionPenalty, 0);
assert.equal(opposedQuality.allowed, true, "opposing sparse flow should rank down the setup, not impose a new hard gate");

assert.ok(worker.includes("this.orderFlow[symbol] = appendBookFlowSnapshot(this.orderFlow[symbol]"));
assert.ok(worker.includes("orderFlowFallbackUpdated = true"));
assert.ok(worker.includes("if (orderFlowFallbackUpdated && now - Number(this.orderFlowLastPersistAt || 0) >= 1e4)"));
assert.ok(worker.includes("depth_bids: levels[0].slice(0, 20).map(parseLevel)"));
assert.ok(worker.includes("if (this.wsExpectedSubscriptions > 0 && this.wsSubscriptionAckCount >= this.wsExpectedSubscriptions)"));
assert.ok(worker.includes("const ranked = eligibleGroup.slice().sort((a, b) =>"));
assert.ok(worker.includes("(candidate === preferredExpansion ? 0.015 : 0)"));
assert.ok(!worker.includes("preferredExpansion ? [preferredExpansion, ...fallbackRanked]"),
  "confirmed range expansion must not bypass adaptive candidate ranking");
assert.ok(worker.includes("websocketDiagnostics: { channelCounts: { ...this.wsChannelCounts }"));
assert.ok(worker.includes("var CYCLE = 5 * 6e4;"), "five-minute advisor cadence must remain unchanged");
assert.ok(worker.includes("resolvePaperResearchDirection(researchSide, broadMarketRegime)"), "paper inversion must be controlled by the confirmed broad regime");
assert.ok(worker.includes("const initialRiskCandidates = candidates.slice()"));
assert.ok(worker.includes("candidate.adaptiveScore = Number(candidate.confidence) * candidate.adaptiveMultiplier + candidate.strategyPriority + feeEdgePriority + Number(candidate.directionalEvidenceAdjustment.adjustment || 0)"));

const stripped = worker.replace(/\nexport \{[\s\S]*?\n\};/, "");
new Function(stripped);

console.log("PASS: directional confluence ranks opposing setups lower, reversal bias remains distinct, stale flow is ignored, fallback book receipts are retained, health counters are exposed, and cadence/direction are preserved.");
