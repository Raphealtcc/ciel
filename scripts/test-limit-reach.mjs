import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLimitReach } from "../src/limit-reach.js";
import { evaluateSignalQuality, shouldSuppressDuplicateSignal } from "../src/signal-quality.js";

const now = 1_800_000_000_000;
function candles(closes) {
  return closes.map((close, i) => {
    const open = i ? closes[i - 1] : close - 0.08;
    return {
      open_ts_ms: now - (18 - i) * 300_000,
      close_ts_ms: now - (17 - i) * 300_000,
      open_price: open,
      high_price: Math.max(open, close) + 0.05,
      low_price: Math.min(open, close) - 0.08,
      close_price: close,
      volume: 100,
    };
  });
}
const oscillation = [100,100.2,100.4,100.5,100.3,100,99.8,99.6,99.5,99.7,100,100.3,100.5,100.3,100,99.7,99.5,99.7];
const bursts = [100,100.1,100.2,100.15,100.25,100.3,100.35,100.45,100.55,100.50,100.60,100.65,100.70,100.8,100.9,100.82,100.85,100.98];

const rangeDiagnostics = [];
const range = analyzeLimitReach("BTC", candles(oscillation), now, rangeDiagnostics);
assert.ok(range, "90m recurring oscillation should create a candidate");
assert.equal(range.strategy, "LIMIT_REACH_RANGE_REVERSAL");
assert.equal(range.patternType, "OSCILLATION");
assert.equal(range.regime, "LIMIT_REACH_OSCILLATION");
assert.equal(range.observationMinutes, 90);
assert.equal(range.observationWindows, 3);
assert.equal(range.reassessmentMinutes, 30);
assert.equal(range.reentryPolicy, "REPEAT_VALID_OCCURRENCES");
assert.ok(range.scoreComponents.includes("LIMIT_REACH_HIGH_REPEATED_TOUCHES"));
assert.ok(range.scoreComponents.includes("LIMIT_REACH_LOW_REPEATED_TOUCHES"));
assert.ok(range.targetPct >= range.stopPct * 1.35);
assert.ok(range.stopPct <= 0.45);
assert.equal(rangeDiagnostics.length, 0);

const burst = analyzeLimitReach("ETH", candles(bursts), now);
assert.ok(burst, "repeated directional 30m bursts with a pullback should create a candidate");
assert.equal(burst.strategy, "LIMIT_REACH_DIRECTIONAL_BURST");
assert.equal(burst.patternType, "DIRECTIONAL_BURST");
assert.equal(burst.regime, "LIMIT_REACH_BURST_TREND");
assert.ok(burst.scoreComponents.includes("REPEATED_DIRECTIONAL_30M_BURSTS"));
assert.ok(burst.scoreComponents.includes("INTERVENING_5M_PULLBACK"));
assert.ok(burst.targetPct >= burst.stopPct * 1.8);
assert.ok(burst.stopPct <= 0.45);

const incomplete = analyzeLimitReach("BTC", candles(oscillation).slice(-12), now, []);
assert.equal(incomplete, null, "less than 90 minutes must not establish a pattern");
const stale = analyzeLimitReach("BTC", candles(oscillation).map((row) => ({
  ...row, close_ts_ms: row.close_ts_ms - 20 * 60_000
})), now, []);
assert.equal(stale, null, "stale candles must not produce a signal");

const market = { spreadBps: 3, topDepthUsd: 8000, volume: 5_000_000,
  funding: 0.00001, premiumBps: 2, oiChangePct: 4 };
const quality = (candidate, medianReturnPct, returns) => evaluateSignalQuality({
  candidate,
  forecast: { available: true, medianReturnPct, lowerReturnPct: -0.02,
    upperReturnPct: 0.03, components: returns },
  market, eventIntel: { marketImpact: "NEUTRAL" },
});
const rangeQuality = quality(range, 0.01, {
  return5mPct: 0.01, return15mPct: 0.05, return60mPct: -0.50, trendProjection5mPct: -0.10,
});
assert.equal(rangeQuality.threshold, 76);
assert.equal(rangeQuality.allowed, true, "range reversal with complete evidence should pass the shared gate");
const burstQuality = quality(burst, 0.35, {
  return5mPct: 0.10, return15mPct: 0.20, return60mPct: 0.35, trendProjection5mPct: 0.15,
});
assert.equal(burstQuality.allowed, true, "directional burst should be reviewed as trend continuation");
const opposedRange = quality(range, -0.12, {
  return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40,
});
assert.equal(opposedRange.allowed, false, "a strongly opposing forecast must still veto the range reversal");
assert.ok(opposedRange.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));

const prior = { created_at_ms: now - 5 * 60_000, entry_price: 100 };
const narrowLimitReach = { symbol: "BTC", side: "LONG", entry: 100.10,
  stopPct: 0.25, strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD" };
assert.equal(shouldSuppressDuplicateSignal({ candidate: narrowLimitReach, priorSignal: prior, now }).suppress, true,
  "a near-identical Limit Reach setup must still be deduplicated");
const repeatedLimitReach = { ...narrowLimitReach, entry: 100.20 };
assert.equal(shouldSuppressDuplicateSignal({ candidate: repeatedLimitReach, priorSignal: prior, now }).suppress, false,
  "Limit Reach can re-arm after a meaningful 0.20% movement within the same pattern");
const ordinaryTrend = { ...repeatedLimitReach, strategy: "5M_TREND+1M_PULLBACK+RECLAIM" };
assert.equal(shouldSuppressDuplicateSignal({ candidate: ordinaryTrend, priorSignal: prior, now }).suppress, true,
  "the narrower re-arm rule must not loosen other strategies");

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes('import { analyzeLimitReach, analyzeLimitReachDaily } from "../src/limit-reach.js"'));
assert.ok(/analyzeLimitReach\(sym,\s*candles\.five,\s*now,\s*scanDiagnostics\)/.test(worker), "Limit Reach must remain connected before the daily-state wrapper is applied");
assert.ok(worker.includes("candles.five.length < 18"), "Limit Reach must not wait for the separate 40-candle trend buffer");
assert.ok(worker.includes('const isLimitReachCandidate = String(candidate.strategy || "").toUpperCase().includes("LIMIT_REACH");'));
assert.ok(worker.includes('const reviewCooldownKey = isLimitReachCandidate ? "ciel:advisor:review:limit-reach:" + candidate.symbol + ":" + candidate.side :'));
assert.ok(worker.includes('this.coreScalpCandles = values[23] || {};'));
assert.ok(worker.includes('this.coreTrendCandles = values[24] || {};'));
assert.ok(worker.includes('this.historyBootstrapDone = values[27] === true;'));
assert.ok(worker.includes('this.lastHistoryBootstrapAt = Number(values[28]) || 0;'));
const moduleSource = await readFile("src/limit-reach.js", "utf8");
assert.ok(!moduleSource.includes("env.DB") && !moduleSource.includes("fetch("),
  "Limit Reach must use existing cached candles without new API calls or D1 reads");
console.log("PASS: 90m oscillation and directional-burst recognition, repeat policy, stale-data rejection, stop caps, risk-quality integration and isolated cooldown.");
