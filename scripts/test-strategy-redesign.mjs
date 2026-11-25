import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes("multi-timeframe-liquidity-sweep-v2"));
assert.ok(source.includes("priorFourHourHigh"));
assert.ok(source.includes("prior15mSwingHigh"));
assert.ok(source.includes("LIMIT_REACH_RECURRING_PATTERN"));
assert.ok(source.includes("providedMarketFit"));
assert.ok(source.includes('const strategyKey = rawStrategyKey.startsWith("LIMIT_REACH_") ? "LIMIT_REACH_RECURRING_PATTERN" : rawStrategyKey;'));
assert.ok(source.includes('if (strategy.startsWith("LIMIT_REACH_")) return 0.08;'));
assert.ok(source.includes('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RECURRING_PATTERN","5M_TREND+1M_PULLBACK+RECLAIM"]'));
assert.ok(source.includes("for (const side of [\"LONG\",\"SHORT\"])"));
assert.ok(source.includes("const recoveringLong = higherTrendUp"));
assert.ok(source.includes("const recoveringShort = higherTrendDown"));
assert.ok(source.includes("analyzeHourlyTrendPullback"));
assert.ok(source.includes("paperMarginLimits"));
assert.ok(source.includes("manageOpenPositions"));
assert.ok(source.includes("LEVERUP_KILL_SWITCH"));
assert.ok(source.includes("LEVERUP_LIVE_TRADING"));
assert.ok(source.includes("symbolReviewRank.get(x.symbol)"));
assert.ok(source.includes("const rotatedSymbols = symbols.slice(symbolRotationOffset).concat(symbols.slice(0, symbolRotationOffset));"));
assert.ok(source.includes("const maxProposalsPerCycle=5"));
assert.ok(source.includes("if (forecastChecks >= 10)"), "the existing forecast review budget remains capped at ten candidates per cycle");
assert.ok(source.includes("MULTI_MARKET_LEVEL_SWEEP_RECLAIM"));

const aggStart = source.indexOf("function aggregateCachedCandleLevels(");
const aggEnd = source.indexOf("function getCandleStructureMap", aggStart);
assert.ok(aggStart >= 0 && aggEnd > aggStart, "multi-timeframe candle aggregator must exist");
const context = vm.createContext({ __name() {}, clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)) });
vm.runInContext(source.slice(aggStart, aggEnd) + ";globalThis.aggregate=aggregateCachedCandleLevels;", context);
const now = 1_800_000_000_000;
const cached = [];
for (let i = 0; i < 300; i++) {
  const open = now - (300 - i) * 300_000;
  const base = 100 + Math.sin(i / 17) * 0.8 + i * 0.001;
  cached.push({ open_ts_ms: open, close_ts_ms: open + 300_000,
    open_price: base, high_price: base + 0.12, low_price: base - 0.12,
    close_price: base + 0.02, volume: 100 });
}
const levels = context.aggregate(cached, now);
assert.ok(levels.priorFourHourHigh > 0 && levels.priorFourHourLow > 0);
assert.ok(levels.prior15mHigh > 0 && levels.prior15mLow > 0);
assert.ok(levels.prior5mHigh > 0 && levels.prior5mLow > 0);
assert.ok(levels.dayHigh > levels.dayLow);

const sweepStart = source.indexOf("function analyzeCandleLevelReversal(");
const sweepEnd = source.indexOf("function getCandleStructureEvidence", sweepStart);
assert.ok(sweepStart >= 0 && sweepEnd > sweepStart, "multi-timeframe sweep detector must exist");
vm.runInContext(source.slice(sweepStart, sweepEnd) + ";globalThis.analyzeSweep=analyzeCandleLevelReversal;", context);
const pointOffsets = [-600,-540,-480,-420,-360,-300,-240,-180,-120,-90,-60,-30,-15];
const prices = [100.4,100.35,100.32,100.34,100.30,100.29,100.28,100.28,100.30,100.34,100.40,100.55,100.65];
const points = pointOffsets.map((seconds, i) => ({ ts_ms: now + seconds * 1000, mid_price: prices[i] }));
const sweepLevels = {
  rolling30mLow: 100.35, prior5mLow: 100.42, prior15mSwingLow: 100.49,
  prior15mLow: 100.56, priorHourLow: 100.63, priorFourHourLow: 100.70, dayLow: 100.77,
  rolling30mHigh: 102.0, prior5mHigh: 102.1, prior15mSwingHigh: 102.2,
  prior15mHigh: 102.3, priorHourHigh: 102.4, priorFourHourHigh: 102.5, dayHigh: 102.6,
  atr5m: 0.17,
};
const sweep = context.analyzeSweep("TEST", points, sweepLevels, now);
assert.ok(sweep, "a swept and reclaimed multi-timeframe low with 3m/5m confirmation should create a long candidate");
assert.equal(sweep.strategy, "MULTI_MARKET_LEVEL_SWEEP_RECLAIM");
assert.equal(sweep.side, "LONG");
assert.ok(sweep.levelConfluence >= 2);
assert.ok(sweep.levelsSwept.includes("5M_SWING_LOW"));
assert.ok(sweep.stopPct <= 0.45);
assert.ok(sweep.targetPct >= sweep.stopPct * 1.35);
assert.ok(sweep.targetPct <= 0.85 * ((102.0 / 100.65 - 1) * 100));
assert.ok(100.65 * (1 + sweep.targetPct / 100) < 102.0,
  "sweep target must remain before the nearest opposing liquidity level");

const qualitySource = await readFile("src/signal-quality.js", "utf8");
assert.ok(qualitySource.includes('strategy.includes("LIMIT_REACH_RANGE_REVERSAL")'));
assert.ok(qualitySource.includes('strategy.includes("LIMIT_REACH_DIRECTIONAL_BURST")'));
assert.ok(qualitySource.includes('"LIMIT_REACH_DIRECTIONAL_BURST": ["THREE_30M_OBSERVATION_WINDOWS"'));
assert.ok(qualitySource.includes('regime !== "LIMIT_REACH_BURST_TREND"'));
assert.ok(qualitySource.includes("isLimitReachRange) && !aligned"));

console.log("PASS: multi-timeframe level aggregation, confirmed 5m/15m/1h/4h/24h sweep/reclaim, token-neutral strategy ranking, early 5m pullbacks, shared risk controls and position-manager separation.");
