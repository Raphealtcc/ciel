import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("production/ciel2.worker.js", "utf8");
const multiStart = source.indexOf("function buildMultiHourTrendContext(");
const multiEnd = source.indexOf("\n__name(buildMultiHourTrendContext", multiStart);
const vectorStart = source.indexOf("function buildDailyCandlePatternVector(", multiEnd);
const vectorEnd = source.indexOf("\n__name(buildDailyCandlePatternVector", vectorStart);
const matchStart = source.indexOf("function matchHistoricalDailyCandlePatterns(", vectorEnd);
const matchEnd = source.indexOf("\n__name(matchHistoricalDailyCandlePatterns", matchStart);
assert.ok(multiStart >= 0 && multiEnd > multiStart);
assert.ok(vectorStart > multiEnd && vectorEnd > vectorStart);
assert.ok(matchStart > vectorEnd && matchEnd > matchStart);

const context = vm.createContext({ __name: fn => fn, __name2: fn => fn });
const functions = source.slice(multiStart, multiEnd) + "\n" +
  source.slice(vectorStart, vectorEnd) + "\n" +
  source.slice(matchStart, matchEnd) + "\n" +
  "globalThis.buildMultiHour = buildMultiHourTrendContext;\n" +
  "globalThis.buildVector = buildDailyCandlePatternVector;\n" +
  "globalThis.matchPatterns = matchHistoricalDailyCandlePatterns;";
vm.runInContext(functions, context);

// Ten days of closed five-minute candles test 1h, multi-hour and 12h aggregation.
const fiveMinuteBars = [];
const fiveMinutes = 5 * 60_000;
const start = Date.UTC(2026, 0, 1);
let price = 100;
for (let i = 0; i < 10 * 24 * 12; i++) {
  const open = price;
  price *= 1.0005;
  const close = price;
  fiveMinuteBars.push({
    open_ts_ms: start + i * fiveMinutes,
    close_ts_ms: start + (i + 1) * fiveMinutes - 1,
    open_price: open,
    high_price: close * 1.0005,
    low_price: open * 0.9995,
    close_price: close,
    volume: 100 + (i % 7) * 3,
  });
}
const multiHour = context.buildMultiHour(fiveMinuteBars, start + fiveMinuteBars.length * fiveMinutes);
for (const horizon of ["1h", "2h", "3h", "4h", "6h", "8h", "12h"]) {
  assert.ok(multiHour.byHorizon[horizon], "missing multi-hour horizon " + horizon);
  assert.ok(multiHour.byHorizon[horizon].bars >= 4, horizon + " should contain completed candles");
}
assert.equal(multiHour.sourceInterval, "5m");
assert.equal(multiHour.direction, "LONG", "multi-hour aggregation should recognize the synthetic persistent uptrend");

// Repeating daily price action provides historical analogs. Selected windows are
// separated by at least two weeks to reduce overlapping-sample bias.
const dailyRows = [];
const dailyPattern = [0.40, -0.15, 0.50, -0.10, 0.30, -0.20, 0.60, -0.15];
let dailyClose = 100;
const dayMs = 86_400_000;
const dailyStart = Date.UTC(2026, 1, 1);
for (let i = 0; i < 128; i++) {
  const open = dailyClose;
  dailyClose *= 1 + dailyPattern[i % dailyPattern.length] / 100;
  const close = dailyClose;
  dailyRows.push({
    open_ts_ms: dailyStart + i * dayMs,
    close_ts_ms: dailyStart + (i + 1) * dayMs - 1,
    open_price: open,
    high_price: Math.max(open, close) * 1.004,
    low_price: Math.min(open, close) * 0.996,
    close_price: close,
    volume: 1000 + (i % dailyPattern.length) * 10,
  });
}
const currentVector = context.buildVector(dailyRows.map(row => ({
  o: row.open_price, h: row.high_price, l: row.low_price, c: row.close_price, v: row.volume,
})), dailyRows.length - 1);
assert.ok(currentVector && currentVector.length >= 12);
const analogs = context.matchPatterns(dailyRows, dailyRows.at(-1).close_ts_ms + 1, "LONG");
assert.equal(analogs.noLookahead, true);
assert.equal(analogs.available, true, "repeating daily patterns should produce enough separated analogs");
assert.ok(analogs.matchedSamples >= 5);
assert.ok(analogs.matchedSamples <= 12);
assert.ok(analogs.minSeparationDays >= 14);
assert.ok(analogs.horizons["7d"]);
assert.ok(Math.abs(analogs.scoreAdjustment) <= 0.045);

const insufficient = context.matchPatterns(dailyRows.slice(-20), dailyRows.at(-1).close_ts_ms + 1, "LONG");
assert.equal(insufficient.available, false, "matcher must not invent a pattern from a short history");

console.log("PASS: 1h through 12h aggregation and walk-forward 1d–7d daily pattern analog scoring.");
