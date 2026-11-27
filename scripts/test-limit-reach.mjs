import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeLimitReach } from "../src/limit-reach.js";

const now = 1_800_000_000_000;

function fixture5m(side = "SHORT") {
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

function fixture1m(side = "SHORT") {
  const rows = [];
  const highs = new Set([20, 60, 100, 140, 180, 220]);
  const lows = new Set([40, 80, 120, 160, 200]);
  for (let i = 0; i < 240; i++) {
    let open = 100, high = 100.08, low = 99.92, close = 100;
    if (highs.has(i)) { open = 100.7; high = 101; low = 100.3; close = 100.5; }
    if (lows.has(i)) { open = 99.3; high = 99.7; low = 99; close = 99.5; }
    rows.push({
      open_ts_ms: now - (240 - i) * 60_000,
      close_ts_ms: now - (239 - i) * 60_000 - 30_000,
      open_price: open, high_price: high, low_price: low, close_price: close, volume: 10,
    });
  }
  const last = rows.at(-1);
  if (side === "SHORT") Object.assign(last, { open_price: 100.95, high_price: 101.15, low_price: 100.6, close_price: 100.75 });
  else Object.assign(last, { open_price: 99.05, high_price: 99.4, low_price: 98.85, close_price: 99.25 });
  return rows;
}

const minuteShortDiagnostics = [];
const minuteShort = analyzeLimitReach("ETH", fixture5m("SHORT"), now, minuteShortDiagnostics, fixture1m("SHORT"));
assert.ok(minuteShort, "a repeated 1m resistance rejection should produce a SHORT without waiting for the next 5m close");
assert.equal(minuteShort.side, "SHORT");
assert.equal(minuteShort.entryTimeframe, "1m");
assert.equal(minuteShort.scoreModel, "limit-reach-four-hour-micro-range-v4");
assert.ok(minuteShort.stopPrice > fixture1m("SHORT").at(-1).high_price, "SHORT stop must sit beyond the 1m rejection wick");
assert.ok(minuteShort.targetPct / minuteShort.stopPct >= 1.45);
assert.equal(minuteShortDiagnostics.length, 0);

const minuteLongDiagnostics = [];
const minuteLong = analyzeLimitReach("ETH", fixture5m("LONG"), now, minuteLongDiagnostics, fixture1m("LONG"));
assert.ok(minuteLong, "a repeated 1m support rejection should produce a LONG");
assert.equal(minuteLong.side, "LONG");
assert.equal(minuteLong.entryTimeframe, "1m");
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

const quality = await import("../src/signal-quality.js");
const longQuality = quality.evaluateSignalQuality({
  candidate: {
    symbol: "ETH", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.5,
    strategy: "LIMIT_REACH_RANGE_REVERSAL", mode: "TREND_HOLD",
    regime: "COUNTER_TREND_REVERSAL", holdMinutes: 180,
    scoreComponents: ["LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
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
assert.equal(analyzeLimitReach("ETH",stale5m,now,stale5mDiagnostics),null);

const strategySource = await readFile("src/limit-reach.js", "utf8");
assert.ok(!strategySource.includes("env.DB") && !strategySource.includes("fetch("));
console.log("PASS: Limit Reach v4 uses four-hour 1m repeated edges and 1m rejection timing while preserving 5m fallback and all existing risk/quality gates.");
