import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLimitReach } from "../src/limit-reach.js";

const now = 1_800_000_000_000;

function fixture(side = "SHORT") {
  const rows = [];
  const highs = new Set([30, 80, 130, 180, 230]);
  const lows = new Set([55, 105, 155, 205, 255]);
  for (let i = 0; i < 288; i++) {
    let open = 100, high = 100.12, low = 99.88, close = 100;
    if (highs.has(i)) { open = 100.7; high = 101; low = 100.3; close = 100.5; }
    if (lows.has(i)) { open = 99.3; high = 99.7; low = 99; close = 99.5; }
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

const shortDiagnostics = [];
const short = analyzeLimitReach("BTC", fixture("SHORT"), now, shortDiagnostics);
assert.ok(short, "repeated upper/lower zones and a confirmed upper rejection should produce a short");
assert.equal(short.side, "SHORT");
assert.equal(short.strategy, "LIMIT_REACH_RANGE_REVERSAL");
assert.equal(short.scoreModel, "limit-reach-causal-rotation-v2");
assert.ok(short.repeatedTouches.high >= 2 && short.repeatedTouches.low >= 2);
assert.ok(short.targetPct / short.stopPct >= 1.45);
assert.ok(short.stopPrice > fixture("SHORT").at(-1).high_price,
  "SHORT stop must be above the full triggering rejection-candle wick");
assert.ok(long.stopPrice < fixture("LONG").at(-1).low_price,
  "LONG stop must be below the full triggering rejection-candle wick");
assert.ok(short.stopAnchorPrice >= fixture("SHORT").at(-1).high_price);
assert.ok(long.stopAnchorPrice <= fixture("LONG").at(-1).low_price);
assert.ok(short.scoreComponents.includes("LIMIT_REACH_BREAKOUT_INVALIDATION"));
assert.equal(shortDiagnostics.length, 0);

const longDiagnostics = [];
const long = analyzeLimitReach("ETH", fixture("LONG"), now, longDiagnostics);
assert.ok(long, "a confirmed repeated support rejection should produce a long");
assert.equal(long.side, "LONG");
assert.equal(long.strategy, "LIMIT_REACH_RANGE_REVERSAL");
assert.equal(longDiagnostics.length, 0);

const midrange = fixture("SHORT");
Object.assign(midrange[midrange.length - 1], { open_price: 100, high_price: 100.12, low_price: 99.88, close_price: 100 });
const midDiagnostics = [];
assert.equal(analyzeLimitReach("BTC", midrange, now, midDiagnostics), null, "mid-range candles must not trigger entries");
assert.ok(midDiagnostics.length > 0);

const stale = fixture("SHORT").map((row) => ({ ...row, open_ts_ms: row.open_ts_ms - 20 * 60_000, close_ts_ms: row.close_ts_ms - 20 * 60_000 }));
const staleDiagnostics = [];
assert.equal(analyzeLimitReach("BTC", stale, now, staleDiagnostics), null);
assert.ok(staleDiagnostics.some((item) => item.reason === "LIMIT_REACH_STALE_OR_FUTURE_CANDLE"));

const unclosed = fixture("SHORT").map((row) => ({ ...row, close_ts_ms: now + 60_000 }));
assert.equal(analyzeLimitReach("BTC", unclosed, now), null, "future/unclosed candles must be ignored");

const insufficient = fixture("SHORT").slice(-40);
assert.equal(analyzeLimitReach("BTC", insufficient, now), null);

const quality = await import("../src/signal-quality.js");
const limitReachQuality = quality.evaluateSignalQuality({
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS","LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
  },
  forecast: { available: true, medianReturnPct: 0.01, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(limitReachQuality.threshold, 76);
assert.equal(limitReachQuality.allowed, true, "valid countertrend structure should not receive continuation-only disagreement veto");
assert.ok(!limitReachQuality.vetoes.includes("HIGHER_TIMEFRAME_FORECAST_DISAGREEMENT"));

const opposed = quality.evaluateSignalQuality({
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS","LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
  },
  forecast: { available: true, medianReturnPct: -0.12, components: { return5mPct: -0.15, return15mPct: -0.15, return60mPct: -0.50, trendProjection5mPct: -0.40 } },
  market: { spreadBps: 3, topDepthUsd: 8000, volume: 5000000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
});
assert.equal(opposed.allowed, false, "a materially opposing statistical forecast must still veto the reversal");
assert.ok(opposed.vetoes.includes("FORECAST_STRONGLY_OPPOSES_ENTRY"));


const breakout = fixture("SHORT");
Object.assign(breakout[breakout.length - 2], { open_price: 101.3, high_price: 101.5, low_price: 101.2, close_price: 101.4 });
Object.assign(breakout[breakout.length - 1], { open_price: 101.4, high_price: 101.6, low_price: 101.3, close_price: 101.5 });
assert.equal(analyzeLimitReach("BTC", breakout, now), null, "two closes beyond resistance must invalidate a fade");

const strategySource = await readFile("src/limit-reach.js", "utf8");
assert.ok(!strategySource.includes("env.DB") && !strategySource.includes("fetch("), "strategy must consume cached candles only");
const workerSource = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(workerSource.includes('import { analyzeLimitReach } from "../src/limit-reach.js"'));
assert.ok(workerSource.includes("analyzeLimitReach(sym,candles.five,now,scanDiagnostics)") || workerSource.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics)"));
assert.ok(workerSource.includes('const isLimitReachCandidate = String(candidate.strategy || "").toUpperCase().includes("LIMIT_REACH");'));
assert.ok(workerSource.includes('const reviewCooldownKey = isLimitReachCandidate ? "ciel:advisor:review:limit-reach:" + candidate.symbol + ":" + candidate.side :'));

console.log("PASS: causal Limit Reach zones, independent retests, edge rejection, breakout invalidation, risk/reward and signal-quality integration.");
