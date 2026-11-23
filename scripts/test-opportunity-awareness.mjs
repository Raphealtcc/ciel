import assert from "node:assert/strict";
import {
  analyzeOpportunityAwareness,
  advanceOpportunityShadowState,
  summarizeOpportunityAwareness
} from "../src/opportunity-awareness.js";

const now = Date.UTC(2026, 10, 23, 16, 0, 0);
function makeCandles(count, startPrice, driftPctPerBar = 0.001, endAt = now) {
  const rows = [];
  let price = startPrice;
  const start = endAt - count * 5 * 60_000;
  for (let i = 0; i < count; i++) {
    const open = price;
    price = price * (1 + driftPctPerBar);
    rows.push({
      open_ts_ms: start + i * 5 * 60_000,
      close_ts_ms: start + (i + 1) * 5 * 60_000,
      open_price: open,
      high_price: Math.max(open, price) * 1.0005,
      low_price: Math.min(open, price) * 0.9995,
      close_price: price,
      volume: 1000 + (i % 5) * 10
    });
  }
  return rows;
}

const rising = makeCandles(300, 100, 0.001);
const bullish = analyzeOpportunityAwareness("BTC", rising, now);
assert.equal(bullish.trend.direction, "LONG");
assert.ok(bullish.coverage.hourlyBars >= 22);
assert.ok(bullish.coverage.fourHourBars >= 4);
assert.ok(Number.isFinite(bullish.coverage.return24hPct), "24h return should use the existing 5m candles");
assert.ok(Number.isFinite(bullish.trend.return24hPct));
assert.equal(bullish.trend.state, "BULLISH_1H_4H_ALIGNED");
assert.ok(Array.isArray(bullish.setups));
assert.equal(bullish.setups.find((setup) => setup.strategy === "HOURLY_TREND_PULLBACK").status, "WAITING_FOR_PULLBACK");
assert.ok(bullish.bars.length <= 300);

const partialNow = now + 30 * 60_000;
const partialHour = analyzeOpportunityAwareness("BTC", makeCandles(300, 100, 0.001, partialNow), partialNow);
assert.equal(partialHour.coverage.hourlyBars, 24, "incomplete current hourly bar must not enter trend calculations");

const summary = summarizeOpportunityAwareness([bullish]);
assert.equal(summary.evaluatedSymbols, 1);
assert.equal(summary.trendStates.BULLISH_1H_4H_ALIGNED, 1);

const bearish = analyzeOpportunityAwareness("ETH", makeCandles(300, 100, -0.001), now);
assert.equal(bearish.trend.direction, "SHORT");

const insufficient = analyzeOpportunityAwareness("SOL", makeCandles(80, 100, 0.001), now);
assert.equal(insufficient.trend.state, "INSUFFICIENT_HISTORY");
assert.equal(insufficient.trend.direction, null);

const candle = rising[rising.length - 1];
const entryPrice = candle.close_price;
const shadowSetup = {
  strategy: "HOURLY_TREND_PULLBACK", side: "LONG", status: "TRIGGERED",
  entry: entryPrice, stopPrice: entryPrice * 0.99, targetPrice: entryPrice * 1.01,
  stopPct: 1, targetPct: 1, entryAtMs: candle.close_ts_ms
};
const shadowAnalysis = {
  symbol: "BTC", at: now, setups: [shadowSetup],
  bars: [{ t: candle.close_ts_ms, h: candle.high_price, l: candle.low_price, c: candle.close_price }]
};
const first = advanceOpportunityShadowState(null, [shadowAnalysis], now);
assert.equal(first.summary.activeCount, 1);
assert.equal(first.summary.newlyRecordedCount, 1);
const laterBars = [{ t: candle.close_ts_ms + 5 * 60_000, h: entryPrice * 1.012, l: entryPrice * 1.002, c: entryPrice * 1.01 }];
const nextAnalysis = { ...shadowAnalysis, at: now + 5 * 60_000, bars: [...shadowAnalysis.bars, ...laterBars] };
const second = advanceOpportunityShadowState(first.journal, [nextAnalysis], now + 65 * 60_000);
assert.equal(second.summary.activeCount, 0);
assert.equal(second.journal.history[0].exitReason, "TARGET_FIRST");

console.log("PASS: hourly/four-hour trend detection, insufficient-history handling, independent diagnostics, and shadow-journal stop/target tracking.");
