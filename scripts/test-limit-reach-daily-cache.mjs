import assert from "node:assert/strict";
import { analyzeLimitReach, analyzeLimitReachDaily } from "../src/limit-reach.js";

class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.has(key) ? structuredClone(this.values.get(key)) : undefined; }
  async put(key, value) { this.values.set(key, structuredClone(value)); }
  async delete(key) { this.values.delete(key); }
}

function makeCandles(closes, latestCloseAt) {
  return closes.map((close, index) => {
    const closeAt = latestCloseAt - (closes.length - 1 - index) * 300_000;
    const open = index ? closes[index - 1] : close - 0.08;
    return {
      open_ts_ms: closeAt - 300_000,
      close_ts_ms: closeAt,
      open_price: open,
      high_price: Math.max(open, close) + 0.05,
      low_price: Math.min(open, close) - 0.08,
      close_price: close,
      volume: 100
    };
  });
}

const oscillation = [100,100.2,100.4,100.5,100.3,100,99.8,99.6,99.5,99.7,100,100.3,100.5,100.3,100,99.7,99.5,99.7];
const day1Latest = Date.UTC(2026, 10, 26, 10, 0, 0); // 11:00 Lagos
const allDay1 = makeCandles(oscillation, day1Latest);
const firstTenNow = allDay1[9].close_ts_ms;
const storage = new MemoryStorage();
const key = "ciel:limit-reach:daily:v1:BTC";

// The first scan saves a partial observation. The next scan reuses it.
const first = await analyzeLimitReachDaily(storage, "BTC", allDay1.slice(0, 10), firstTenNow, []);
assert.equal(first, null);
const partial = await storage.get(key);
assert.equal(partial.localDay, "2026-11-26");
assert.equal(partial.candles.length, 10);

const evaluationDiagnostics = [];
const detected = await analyzeLimitReachDaily(storage, "BTC", allDay1, day1Latest, evaluationDiagnostics);
assert.ok(detected, "the stored first ten candles plus eight new same-day candles should complete the 90m pattern");
assert.equal(detected.patternType, "OSCILLATION");
const completed = await storage.get(key);
assert.equal(completed.candles.length, 18);
assert.equal(completed.lastProcessedCloseAtMs, day1Latest);
assert.equal(completed.lastEvaluation.candidate.strategy, "LIMIT_REACH_RANGE_REVERSAL");

// Repeated advisor cycles with no new 5m close reuse the saved state, not a fresh observation.
const repeatedDiagnostics = [];
const repeated = await analyzeLimitReachDaily(storage, "BTC", allDay1, day1Latest, repeatedDiagnostics);
assert.equal(repeated, null);
assert.equal(repeatedDiagnostics[0].reason, "LIMIT_REACH_DAILY_CACHE_REUSED_NO_NEW_CLOSED_CANDLE");
assert.equal((await storage.get(key)).candles.length, 18);

// A genuinely new close updates the same day's cache and is evaluated once.
const next = makeCandles([...oscillation, 99.8], day1Latest + 300_000);
await analyzeLimitReachDaily(storage, "BTC", next, day1Latest + 300_000, []);
const afterNewClose = await storage.get(key);
assert.equal(afterNewClose.candles.length, 19);
assert.equal(afterNewClose.lastProcessedCloseAtMs, day1Latest + 300_000);

// Lagos midnight starts an entirely new observation set; yesterday is discarded.
const day2Latest = Date.UTC(2026, 10, 26, 23, 20, 0); // 00:20 Lagos on Nov 27
const day2Candles = makeCandles([100, 100.1, 100.05, 100.12], day2Latest);
await analyzeLimitReachDaily(storage, "BTC", day2Candles, day2Latest, []);
const day2 = await storage.get(key);
assert.equal(day2.localDay, "2026-11-27");
assert.equal(day2.candles.length, 4, "no candles from the previous Lagos day may be reused");
assert.equal(day2.candles[0].open_ts_ms, day2Candles[0].open_ts_ms);
assert.equal(day2.lastProcessedCloseAtMs, day2Latest);

const pure = analyzeLimitReach("BTC", allDay1, day1Latest, []);
assert.ok(pure, "the pure detector remains available for independent unit tests");
console.log("PASS: Limit Reach stores same-day Lagos observations, reuses them across cycles, evaluates only new 5m closes, and resets at Lagos midnight.");
