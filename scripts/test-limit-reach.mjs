import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLimitReach } from "../src/limit-reach.js";
import { evaluateSignalQuality } from "../src/signal-quality.js";

const now = 1_800_000_000_000;

function fixture(side = "SHORT") {
  const rows = [];
  const highs = new Set([30, 80, 130, 180, 230]);
  const lows = new Set([55, 105, 155, 205, 255]);
  for (let i = 0; i < 288; i++) {
    let open = 100, high = 100.12, low = 99.88, close = 100;
    if (highs.has(i)) { open = 100.4; high = 101; low = 100.3; close = 100.5; }
    if (lows.has(i)) { open = 99.6; high = 99.7; low = 99; close = 99.5; }
    rows.push({
      open_ts_ms: now - (288 - i) * 300_000,
      close_ts_ms: now - (287 - i) * 300_000 - 30_000,
      open_price: open, high_price: high, low_price: low, close_price: close, volume: 100,
    });
  }
  const last = rows[rows.length - 1];
  if (side === "SHORT") Object.assign(last, { open_price: 100.95, high_price: 101.15, low_price: 100.6, close_price: 100.75 });
  else Object.assign(last, { open_price: 99.05, high_price: 99.4, low_price: 98.85, close_price: 99.25 });
  return rows;
}

const shortDiagnostics = [];\nconst short = analyzeLimitReach("BTC", fixture("SHORT"), now, shortDiagnostics);
assert.ok(short, "repeated high/low levels plus a rejection should produce a short candidate");
assert.equal(short.side, "SHORT");
assert.equal(short.strategy, "LIMIT_REACH_RANGE_REVERSAL");
assert.equal(short.regime, "COUNTER_TREND_REVERSAL");
assert.ok(short.repeatedTouches.high >= 2 && short.repeatedTouches.low >= 2);
assert.ok(short.targetPct > short.stopPct * 1.35);
assert.ok(short.scoreComponents.includes("LIMIT_REACH_OPPOSITE_ZONE_TARGET"));\nassert.equal(shortDiagnostics.length, 0, "a valid Limit Reach candidate should not emit rejection diagnostics");

const long = analyzeLimitReach("ETH", fixture("LONG"), now);
assert.ok(long, "a repeated low rejection should produce a long candidate");
assert.equal(long.side, "LONG");
assert.equal(long.strategy, "LIMIT_REACH_RANGE_REVERSAL");

const oneTouch = fixture("SHORT");
for (const i of [80, 130, 180, 230]) Object.assign(oneTouch[i], { open_price: 100, high_price: 100.12, low_price: 99.88, close_price: 100 });
const oneTouchDiagnostics = [];\nassert.equal(analyzeLimitReach("BTC", oneTouch, now, oneTouchDiagnostics), null, "one high touch is not enough to establish a repeated resistance zone");\nassert.ok(oneTouchDiagnostics.some((item) => item.reason === "LIMIT_REACH_NO_REPEATED_PIVOT_CLUSTERS"));

const stale = fixture("SHORT").map((row) => ({ ...row, close_ts_ms: row.close_ts_ms - 20 * 60_000 }));
const staleDiagnostics = [];\nassert.equal(analyzeLimitReach("BTC", stale, now, staleDiagnostics), null, "stale 5m candles must not generate a candidate");\nassert.ok(staleDiagnostics.some((item) => item.reason === "LIMIT_REACH_STALE_OR_FUTURE_CANDLE"));

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes('import { analyzeLimitReach } from "../src/limit-reach.js"'));
assert.ok(source.includes("const limitReach = analyzeLimitReach(sym,candles.five,now,scanDiagnostics)"));
assert.ok(source.includes('strategy:"LIMIT_REACH_RANGE_REVERSAL"'));
assert.ok(source.includes("LIMIT_REACH_RANGE_REVERSAL") && source.includes("adaptiveStrategyPriority"));
assert.ok(source.includes('const isLimitReachCandidate = String(candidate.strategy || "").toUpperCase().includes("LIMIT_REACH");'), "Limit Reach retains its original symbol-level cooldown policy");
assert.ok(source.includes('const reviewCooldownKey = isLimitReachCandidate ? "ciel:advisor:review:limit-reach:" + candidate.symbol + ":" + candidate.side :'), "Limit Reach uses an isolated per-symbol, per-side cooldown");
assert.ok(source.includes(".slice(-300)"), "the strategy must receive the full 25h Durable Object candle cache");
assert.ok(source.includes('this.coreScalpCandles = values[23] || {};'), "core scalp cache must restore from state slot 23");
assert.ok(source.includes('this.coreTrendCandles = values[24] || {};'), "core trend cache must restore from state slot 24");
assert.ok(source.includes('this.historyBootstrapDone = values[27] === true;'), "bootstrap completion must restore from state slot 27");
assert.ok(source.includes('this.lastHistoryBootstrapAt = Number(values[28]) || 0;'), "bootstrap cooldown timestamp must restore from state slot 28");
const strategySource = await readFile("src/limit-reach.js", "utf8");
assert.ok(!strategySource.includes("env.DB") && !strategySource.includes("fetch("), "Limit Reach must use only the existing cached candle buffer");

const quality = await readFile("src/signal-quality.js", "utf8");
assert.ok(quality.includes('"LIMIT_REACH_RANGE_REVERSAL"'));
assert.ok(quality.includes('strategy.includes("LIMIT_REACH")'));

assert.ok(source.includes("if (!horizonMigrationJustRan && now - lastRun < 60 * 60e3) return cached;"));
assert.ok(source.includes("LIMIT 20"), "non-critical shadow outcome work must use a smaller batch");


const limitReachQuality = evaluateSignalQuality({
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_HIGH_REPEATED_TOUCHES","LIMIT_REACH_LOW_REPEATED_TOUCHES","LIMIT_REACH_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
  },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(limitReachQuality.threshold, 76, "Limit Reach retains the original 76-point evidence threshold");
assert.equal(limitReachQuality.allowed, true, "Limit Reach with a structurally confirmed reversal must not receive the trend-continuation-only 60m disagreement veto");
assert.ok(!limitReachQuality.vetoes.includes("HIGHER_TIMEFRAME_FORECAST_DISAGREEMENT"));
const opposedLimitReach = evaluateSignalQuality({
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_HIGH_REPEATED_TOUCHES","LIMIT_REACH_LOW_REPEATED_TOUCHES","LIMIT_REACH_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
  },
  forecast: { available: true, medianReturnPct: -0.12, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(opposedLimitReach.allowed, false, "a materially opposing statistical forecast must still veto Limit Reach");
assert.ok(opposedLimitReach.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));

console.log("PASS: Limit Reach repeated levels, confirmed rejection, countertrend forecast classification, original score threshold, and hard vetoes.");
