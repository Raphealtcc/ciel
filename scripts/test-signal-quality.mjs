import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateSignalQuality, shouldSuppressDuplicateSignal } from "../src/signal-quality.js";

const base = {
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "5M_TREND_CONTINUATION+BREAKOUT_RETEST", mode: "TREND_HOLD", holdMinutes: 180, regime: "TREND_UP",
    scoreComponents: ["5M_EMA_TREND","5M_RANGE_BREAKOUT","5M_BREAKOUT_RETEST","VOLUME_CONFIRMATION"],
  },
  forecast: { available: true, medianReturnPct: 0.22, components: { return5mPct: 0.15, return15mPct: 0.22, return60mPct: 0.35 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
};

const feeNegative = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, stopPct: 0.25, targetPct: 0.20 },
});
assert.equal(feeNegative.allowed, false, "a setup whose net reward is below net risk must not pass");
assert.ok(feeNegative.vetoes.includes("NET_REWARD_TO_RISK_BELOW_1R"));
const feeCovered = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, stopPct: 0.25, targetPct: 0.50 },
});
assert.equal(feeCovered.allowed, true, "a setup with sufficient net reward after fees should remain eligible");

const momentumQuality = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, strategy: "5M_TREND_MOMENTUM_BREAKOUT",
    scoreComponents: ["5M_EMA_TREND","5M_RANGE_EXPANSION","5M_MOMENTUM_CLOSE","RELATIVE_VOLUME_CONFIRMATION"] },
});
const momentumStructure = momentumQuality.components.find((item) => item.key === "PRICE_STRUCTURE");
assert.equal(momentumStructure.score,25,"5m momentum receives full structure credit for its own four checks");
assert.equal(momentumStructure.max,25);
assert.equal(momentumStructure.detail,"4/4 required structure checks");
assert.ok(!momentumQuality.vetoes.includes("INCOMPLETE_STRATEGY_STRUCTURE"));

const oneMinuteMomentumQuality = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, strategy: "1M_TREND_MOMENTUM_CONTINUATION",
    scoreComponents: ["5M_TREND_FILTER","1M_RANGE_EXPANSION","1M_MOMENTUM_CLOSE","1M_VOLUME_CONFIRMATION"] },
});
const oneMinuteMomentumStructure = oneMinuteMomentumQuality.components.find((item) => item.key === "PRICE_STRUCTURE");
assert.equal(oneMinuteMomentumStructure.score,25,"1m momentum receives full structure credit for its own four checks");
assert.equal(oneMinuteMomentumStructure.detail,"4/4 required structure checks");
assert.ok(!oneMinuteMomentumQuality.vetoes.includes("INCOMPLETE_STRATEGY_STRUCTURE"));

const chartConfluence = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate,
    strategy: "5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST",
    scoreComponents: ["5M_EMA_TREND","5M_HIGHER_HIGHS_HIGHER_LOWS","5M_MACD_MOMENTUM","5M_RSI_MOMENTUM","5M_BREAKOUT_RETEST","5M_VOLUME_CONFIRMATION"],
  },
});
const chartStructure = chartConfluence.components.find((item) => item.key === "PRICE_STRUCTURE");
assert.equal(chartStructure.score, 25, "chart-confluence strategy must receive full credit for its six actual required components");
assert.equal(chartStructure.max, 25);

const good = evaluateSignalQuality(base);
assert.equal(good.allowed, true);
assert.ok(good.score >= good.threshold);
assert.match(good.interpretation, /not a win probability/i);

const opposedPremium = evaluateSignalQuality({ ...base, market: { ...base.market, premiumBps: -8 } });
assert.equal(opposedPremium.score, good.score - 9, "premium opposing the trade side loses 5 component points plus a 4-point direction penalty");
assert.equal(opposedPremium.premiumDirectionPenalty, 4);
const neutralPremium = evaluateSignalQuality({ ...base, market: { ...base.market, premiumBps: 0.5 } });
assert.equal(neutralPremium.score, good.score - 2, "a near-zero premium is not directionally penalised");
assert.equal(neutralPremium.premiumDirectionPenalty, 0);
assert.ok(!opposedPremium.vetoes.includes("DIRECTIONAL_DERIVATIVES_CROWDING"), "opposed premium is a score penalty, not a veto");
const alignedWidePremium = evaluateSignalQuality({ ...base, market: { ...base.market, premiumBps: 12, funding: 0.00001 } });
assert.equal(alignedWidePremium.score, good.score, "aligned premium is not penalised for being wider than 5 bps");

const trendHoldPullback = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, mode: "TREND_HOLD", holdMinutes: 180 },
  forecast: {
    available: true,
    medianReturnPct: -0.1026,
    lowerReturnPct: -0.3458,
    upperReturnPct: 0.1407,
    components: { return5mPct: -0.1591, return15mPct: -0.3263, return60mPct: 0.2352, trendProjection5mPct: -0.0734 },
  },
});
assert.equal(trendHoldPullback.allowed, true, "a short pullback must not veto TREND_HOLD if the 60m direction remains aligned");
assert.ok(!trendHoldPullback.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));
assert.ok(trendHoldPullback.forecastPenalty >= 3, "short-horizon opposition must still lower confidence");

const trendHoldHourlyConflict = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, mode: "TREND_HOLD", holdMinutes: 180 },
  forecast: {
    available: true,
    medianReturnPct: 0.12,
    lowerReturnPct: -0.1,
    upperReturnPct: 0.25,
    components: { return5mPct: -0.15, return15mPct: -0.2, return60mPct: -0.30, trendProjection5mPct: -0.1 },
  },
});
assert.equal(trendHoldHourlyConflict.allowed, false, "a materially opposing 60m projection must still veto TREND_HOLD");
assert.ok(trendHoldHourlyConflict.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));

const missingForecast = evaluateSignalQuality({ ...base, forecast: { available: false, medianReturnPct: null } });
assert.equal(missingForecast.allowed, true, "a missing statistical forecast should reduce confidence, not suppress a valid technical setup");
assert.ok(missingForecast.score < good.score);
assert.ok(missingForecast.threshold < good.threshold, "missing forecast lowers the score and compensates with a modest threshold reduction");

const missingDerivatives = evaluateSignalQuality({ ...base, market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000 } });
assert.equal(missingDerivatives.allowed, true, "missing derivatives context should be a score penalty, not an automatic rejection");

const uncertainForecast = evaluateSignalQuality({ ...base, forecast: { ...base.forecast, lowerReturnPct: -0.12, upperReturnPct: 0.35 } });
assert.equal(uncertainForecast.allowed, true, "a forecast interval crossing zero is uncertainty, not a veto");
assert.ok(uncertainForecast.forecastPenalty >= 4);

const opposingForecast = evaluateSignalQuality({ ...base, forecast: { available: true, medianReturnPct: -0.3 } });
assert.equal(opposingForecast.allowed, false);
assert.ok(opposingForecast.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));

const losingStrategyHistory = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, holdMinutes: 180 },
  strategyStats: { "5M_TREND_CONTINUATION+BREAKOUT_RETEST": { sampleCount: 30, expectancyR: 0.04, winRate: 0.31, horizonMinutes: 180 } },
});
assert.equal(losingStrategyHistory.allowed, true, "weak historical expectancy must rank a strategy lower, not disable it wholesale");
assert.ok(losingStrategyHistory.score < good.score);
assert.equal(losingStrategyHistory.vetoes.includes("STRATEGY_SHADOW_EXPECTANCY_NOT_POSITIVE"), false);

const shortHorizonShadowDoesNotVetoTrendHold = evaluateSignalQuality({
  ...base,
  candidate: {
    ...base.candidate, holdMinutes: 180, regime: "LEVEL_REVERSAL",
    strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
    scoreComponents: ["LEVEL_RECLAIM","3M_REVERSAL","5M_CONFIRMATION"],
  },
  strategyStats: { "MULTI_MARKET_LEVEL_SWEEP_RECLAIM": { sampleCount: 625, expectancyR: 0.061, winRate: 0.5248, horizonMinutes: 12 } },
});
assert.equal(shortHorizonShadowDoesNotVetoTrendHold.allowed, true);
assert.ok(!shortHorizonShadowDoesNotVetoTrendHold.vetoes.includes("STRATEGY_SHADOW_EXPECTANCY_NOT_POSITIVE"));
const matching180mWeakShadow = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, holdMinutes: 180, regime: "LEVEL_REVERSAL",
    strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
    scoreComponents: ["LEVEL_RECLAIM","3M_REVERSAL","5M_CONFIRMATION"] },
  strategyStats: { "MULTI_MARKET_LEVEL_SWEEP_RECLAIM": { sampleCount: 625, expectancyR: 0.061, winRate: 0.5248, horizonMinutes: 180 } },
});
assert.equal(matching180mWeakShadow.allowed, true, "matching-horizon shadow weakness must not hard-disable all setups");
assert.ok(matching180mWeakShadow.score < shortHorizonShadowDoesNotVetoTrendHold.score);
const pullbackShortHorizonShadow = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, strategy: "5M_TREND+1M_PULLBACK+RECLAIM", holdMinutes: 240 },
  strategyStats: { "5M_TREND+1M_PULLBACK+RECLAIM": { sampleCount: 40, expectancyR: -0.2, winRate: 0.25, horizonMinutes: 180 } },
});
assert.equal(pullbackShortHorizonShadow.shadowPenalty, 0, "180-minute pullback outcomes must not be applied to a 240-minute trend hold");
const pullbackMatchingHorizon = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, strategy: "5M_TREND+1M_PULLBACK+RECLAIM", holdMinutes: 240 },
  strategyStats: { "5M_TREND+1M_PULLBACK+RECLAIM": { sampleCount: 40, expectancyR: -0.2, winRate: 0.25, horizonMinutes: 240 } },
});
assert.equal(pullbackMatchingHorizon.shadowPenalty, 5, "matching 240-minute pullback outcomes should inform the ranking score");


const weakTrendForecast = evaluateSignalQuality({ ...base, forecast: { available: true, medianReturnPct: 0.03 } });
assert.equal(weakTrendForecast.allowed, true, "neutral forecast should not erase independent trend structure");
assert.ok(weakTrendForecast.score < good.score);


const neutralContinuationForecast = evaluateSignalQuality({
  ...base,
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: 0, return15mPct: -0.01, return60mPct: -0.30, trendProjection5mPct: 0 } },
});
assert.equal(neutralContinuationForecast.allowed, true, "a neutral short-horizon forecast must not veto independent trend structure");
assert.ok(!neutralContinuationForecast.vetoes.includes("HIGHER_TIMEFRAME_FORECAST_DISAGREEMENT"));

const neutralReversalForecast = evaluateSignalQuality({
  ...base,
  candidate: { symbol: "ETH", side: "LONG", entry: 100, stopPct: 0.2, targetPct: 0.4, strategy: "1M_SWING_REVERSAL+RECLAIM", mode: "CORE_PULLBACK_SCALP", regime: "COUNTER_TREND_REVERSAL", scoreComponents: ["1M_SWING_EXHAUSTION","1M_PIVOT_RECLAIM","1M_RSI_TURN","1M_VOLUME_CONFIRMATION","5M_REVERSAL_CONFIRMATION"] },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: 0, return15mPct: -0.01, return60mPct: -0.10 } },
});
assert.equal(neutralReversalForecast.allowed, true, "neutral 5m/15m forecast evidence must not veto a structurally confirmed reversal");
assert.ok(!neutralReversalForecast.vetoes.includes("REVERSAL_LACKS_MULTI_HORIZON_CONFIRMATION"));
const crowded = evaluateSignalQuality({ ...base, market: { ...base.market, funding: 0.00008, premiumBps: 14 } });
assert.equal(crowded.allowed, false);
assert.ok(crowded.vetoes.includes("DIRECTIONAL_DERIVATIVES_CROWDING"));

const hypeCountertrend = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, side: "SHORT", stopPct: 0.40, targetPct: 0.64,
    strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM", mode: "TREND_HOLD", regime: "LEVEL_REVERSAL",
    scoreComponents: ["LEVEL_RECLAIM","3M_REVERSAL","5M_CONFIRMATION"] },
  forecast: { available: true, medianReturnPct: -0.0815, lowerReturnPct: -0.2915, upperReturnPct: 0.1285,
    components: { return5mPct: -0.2423, return15mPct: -0.1091, return60mPct: 0.0313, trendProjection5mPct: 0.1206 } },
  market: { ...base.market, orderFlow: { status: "INSUFFICIENT", tradeCount: 52, tradeImbalance: -0.293 } },
});
assert.equal(hypeCountertrend.allowed, false, "other independent quality gates may still reject the setup");
assert.ok(!hypeCountertrend.vetoes.includes("COUNTERTREND_REVERSAL_LACKS_60M_TREND_BREAK"), "a small 60m drift and modest fitted slope must not independently veto the reversal");

const btcFlowConflict = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, side: "SHORT", stopPct: 0.38, targetPct: 0.61,
    strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM", mode: "TREND_HOLD", regime: "LEVEL_REVERSAL",
    scoreComponents: ["LEVEL_RECLAIM","3M_REVERSAL","5M_CONFIRMATION"] },
  forecast: { available: true, medianReturnPct: -0.0535, lowerReturnPct: -0.164, upperReturnPct: 0.057,
    components: { return5mPct: -0.1376, return15mPct: -0.0292, return60mPct: -0.1864, trendProjection5mPct: 0.0317 } },
  market: { ...base.market, orderFlow: { status: "INSUFFICIENT", tradeCount: 70, tradeImbalance: 0.9322 } },
});
assert.equal(btcFlowConflict.allowed, false);
assert.ok(btcFlowConflict.vetoes.includes("SIGNED_TRADE_FLOW_STRONGLY_OPPOSES_ENTRY"));

const bnbAlignedDespiteSparseFlow = evaluateSignalQuality({
  ...base,
  candidate: { ...base.candidate, symbol: "BNB", side: "LONG" },
  forecast: { available: true, medianReturnPct: 0.0829, lowerReturnPct: -0.0228, upperReturnPct: 0.1886,
    components: { return5mPct: 0.1238, return15mPct: 0.2193, return60mPct: 0.5424, trendProjection5mPct: 0.0415 } },
  market: { ...base.market, orderFlow: { status: "INSUFFICIENT", tradeCount: 1, tradeImbalance: 1 } },
});
assert.equal(bnbAlignedDespiteSparseFlow.allowed, true,
  "sparse order-flow must not block a setup whose independent trend evidence aligns");

const poorExecution = evaluateSignalQuality({ ...base, market: { ...base.market, spreadBps: 19, topDepthUsd: 510, volume: 260000 } });
assert.ok(poorExecution.score < good.score);

const missingStructure = evaluateSignalQuality({ ...base, candidate: { ...base.candidate, scoreComponents: ["1M_MOMENTUM"] } });
assert.equal(missingStructure.allowed, false);
assert.ok(missingStructure.vetoes.some((v) => v.startsWith("INCOMPLETE_STRATEGY_STRUCTURE")));

const duplicate = shouldSuppressDuplicateSignal({
  candidate: { ...base.candidate, entry: 100.1, stopPct: 0.25 },
  priorSignal: { created_at_ms: 1_000_000, entry_price: 100 },
  now: 1_000_000 + 10 * 60_000,
});
assert.equal(duplicate.suppress, true);
assert.equal(duplicate.reason, "SAME_SETUP_STILL_ACTIVE");

const rearmed = shouldSuppressDuplicateSignal({
  candidate: { ...base.candidate, entry: 100.7, stopPct: 0.25 },
  priorSignal: { created_at_ms: 1_000_000, entry_price: 100 },
  now: 1_000_000 + 10 * 60_000,
});
assert.equal(rearmed.suppress, false);

const limitReachSameCandle = shouldSuppressDuplicateSignal({
  candidate: { ...base.candidate, strategy:"LIMIT_REACH_RANGE_REVERSAL", entry:100.1, rejectionAtMs:1_050_000 },
  priorSignal: { created_at_ms:1_000_000, entry_price:100.1, rejection_at_ms:1_050_000 },
  now:1_060_000,
});
assert.equal(limitReachSameCandle.suppress,true);
assert.equal(limitReachSameCandle.reason,"SAME_LIMIT_REACH_REJECTION_CANDLE");

const limitReachFreshCandle = shouldSuppressDuplicateSignal({
  candidate: { ...base.candidate, strategy:"LIMIT_REACH_RANGE_REVERSAL", entry:100.1, rejectionAtMs:1_110_000 },
  priorSignal: { created_at_ms:1_000_000, entry_price:100.1, rejection_at_ms:1_050_000 },
  now:1_120_000,
});
assert.equal(limitReachFreshCandle.suppress,false);
assert.equal(limitReachFreshCandle.reason,"NEW_LIMIT_REACH_REJECTION_CANDLE");

const legacyPriorFreshCandle = shouldSuppressDuplicateSignal({
  candidate: { ...base.candidate, strategy:"LIMIT_REACH_RANGE_REVERSAL", entry:100.1, rejectionAtMs:1_110_000 },
  priorSignal: { created_at_ms:1_000_000, entry_price:100.1 },
  now:1_120_000,
});
assert.equal(legacyPriorFreshCandle.suppress,false);

const swing = evaluateSignalQuality({
  ...base,
  candidate: {
    symbol: "ETH", side: "LONG", entry: 100, stopPct: 0.2, targetPct: 0.4,
    strategy: "1M_SWING_REVERSAL+RECLAIM", mode: "CORE_PULLBACK_SCALP", regime: "COUNTER_TREND_REVERSAL",
    scoreComponents: ["1M_SWING_EXHAUSTION","1M_PIVOT_RECLAIM","1M_RSI_TURN","1M_VOLUME_CONFIRMATION","5M_REVERSAL_CONFIRMATION"],
  },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: 0.04, return15mPct: 0.08, return60mPct: -0.25 } },
});
assert.equal(swing.allowed, true);

const worker = await readFile(new URL("../reconstructed/patched-worker.js", import.meta.url), "utf8");
assert.ok(worker.includes("evaluateSignalQuality({candidate,forecast:forecastForReview,market:reviewerMarket,eventIntel,strategyStats:strategyShadowStats})"));
assert.ok(worker.includes("primaryHorizonMinutes: 60"));
assert.ok(worker.includes("Forecast 60m: "));
assert.ok(worker.includes("REPEATED_SETUP_SUPPRESSED"));
assert.ok(worker.includes("rejection_at_ms: Number(candidate.rejectionAtMs) || null"));
assert.ok(worker.includes("ciel:advisor:duplicate:v1:"));
assert.ok(worker.includes("pullbackDirectionSubmittedThisCycle"));
assert.ok(worker.includes("CORRELATED_PULLBACK_DIRECTION_ALREADY_SUBMITTED_THIS_CYCLE"));
assert.ok(worker.includes('env.CIEL_STATE.get(duplicateSignalKey, "json")'));
assert.ok(worker.includes("env.CIEL_STATE.put(duplicateSignalKey"));
assert.ok(!worker.includes("SELECT created_at_ms,entry_price FROM advisor_positions WHERE symbol=? AND side=? AND strategy=?"), "duplicate suppression must not query D1 per candidate");
assert.ok(worker.includes("5M_REVERSAL_CONFIRMATION"));
assert.ok(worker.includes("Signal quality "));
assert.ok(worker.includes('"Signal quality: " + Number(s?.signalQualityScore || 0) + "/100 evidence score, not win probability"'));
assert.ok(worker.includes("updateAdvisorShadowOutcomes"));
assert.ok(worker.includes("WHEN strategy LIKE '%LEVEL_SWEEP%' THEN 180*60000"));
assert.ok(worker.includes("horizonMinutes: Number(row.horizon_minutes || 0)"));
assert.ok(worker.includes("created_at_ms >= 1794397468000"));
assert.ok(worker.includes("ciel:advisor:shadow-stats:v2"));
assert.ok(worker.includes("if (!horizonMigrationJustRan && now - lastRun < 60 * 60e3) return cached;"), "normal shadow outcome D1 updates remain throttled to 60 minutes after the one-time migration");
assert.ok(worker.includes("statsLastRefreshKey") && worker.includes("6 * 60 * 60e3"), "shadow aggregation must be throttled to six hours");
assert.ok(worker.includes("!horizonMigrationJustRan && now - statsLastRefresh < 6 * 60 * 60e3"),
  "a fresh pullback horizon migration must bypass the stale cached profile");
assert.ok(worker.includes("WHERE status='EXPIRED' AND exit_reason IN"), "shadow aggregation should use the indexed status/created window");
assert.ok(worker.includes("SHADOW_TARGET_FIRST"));
assert.ok(worker.includes("strategyStats:strategyShadowStats"));
assert.ok(worker.includes("target_pct-0.06"));
assert.ok(worker.includes("net of modeled 3 bps-per-side fees"));
assert.ok(worker.includes("CASE WHEN strategy LIKE '%5M_TREND%PULLBACK%' THEN 240*60000"));
assert.ok(worker.includes("WHEN strategy LIKE '%5M_TREND%PULLBACK%' THEN 240"));
assert.ok(worker.includes("WHEN strategy LIKE '%SWING_REVERSAL%' THEN 180*60000"));
assert.ok(worker.includes("horizonMigrationKey"));
assert.ok(worker.includes("shadow-pullback-horizon-migration:v2"));
assert.ok(worker.includes("CIEL_SHADOW_PULLBACK_HORIZON_MIGRATION"));
assert.ok(worker.includes("strategy LIKE '%5M_TREND%PULLBACK%' AND created_at_ms>=?"));
assert.ok(worker.includes("horizonMigrationJustRan"));
assert.ok(worker.includes("!horizonMigrationJustRan && now - lastRun < 60 * 60e3"));
assert.ok(worker.includes("SET exit_reason=NULL,exit_price=NULL,closed_at_ms=NULL"));
assert.ok(worker.includes("holdMinutes:180"));
console.log("PASS: quality gates, regime-aware evidence, same-setup suppression, 5m reversal confirmation and Worker integration.");
