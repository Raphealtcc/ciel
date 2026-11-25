import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(source.includes("const higherTrendUp = trend15.up || trend1h.up;"));
assert.ok(source.includes("const higherTrendDown = trend15.down || trend1h.down;"));
assert.ok(source.includes("fast5 > slow5 && !trend15.down && !trend1h.down && (last5.c > slow5 || higherTrendUp)"));
assert.ok(source.includes("fast5 < slow5 && !trend15.up && !trend1h.up && (last5.c < slow5 || higherTrendDown)"));
assert.ok(!source.includes("fast5 > slow5 && last5.c > slow5 && !trend15.down && !trend1h.down"));

function pullbackTrend({ fast5, slow5, close5, trend15, trend1h }) {
  const higherUp = trend15.up || trend1h.up;
  const higherDown = trend15.down || trend1h.down;
  return {
    long: fast5 > slow5 && !trend15.down && !trend1h.down && (close5 > slow5 || higherUp),
    short: fast5 < slow5 && !trend15.up && !trend1h.up && (close5 < slow5 || higherDown),
  };
}

assert.deepEqual(
  pullbackTrend({ fast5: 101, slow5: 100, close5: 99.8, trend15: { up: true, down: false }, trend1h: { up: true, down: false } }),
  { long: true, short: false },
  "higher-timeframe-aligned long pullbacks can qualify below the 5m slow EMA"
);
assert.deepEqual(
  pullbackTrend({ fast5: 101, slow5: 100, close5: 99.8, trend15: { up: true, down: false }, trend1h: { up: false, down: true } }),
  { long: false, short: false },
  "an opposing higher timeframe still vetoes the pullback"
);
assert.deepEqual(
  pullbackTrend({ fast5: 101, slow5: 100, close5: 99.8, trend15: { up: false, down: false }, trend1h: { up: false, down: false } }),
  { long: false, short: false },
  "a 5m pullback below its slow EMA still needs aligned higher-timeframe evidence"
);
assert.deepEqual(
  pullbackTrend({ fast5: 99, slow5: 100, close5: 100.2, trend15: { up: false, down: true }, trend1h: { up: false, down: true } }),
  { long: false, short: true },
  "higher-timeframe-aligned short pullbacks can qualify above the 5m slow EMA"
);

assert.ok(source.includes("const recent = points.filter((point) => point.t >= latest.t - 30 * 60000).slice(-80);"));
assert.ok(!source.includes("const recent = points.filter((point) => point.t >= latest.t - 30 * 60000).slice(-40);"));

const syntheticHistory = Array.from({ length: 61 }, (_, index) => ({
  t: index * 30_000,
  p: 100 + index * 0.01,
}));
const syntheticRecent = syntheticHistory
  .filter((point) => point.t >= syntheticHistory.at(-1).t - 30 * 60_000)
  .slice(-80);
assert.equal(syntheticRecent.length, 61, "the expanded window retains all 30 minutes of 30-second samples");
assert.ok(
  syntheticRecent.at(-1).t - syntheticRecent[0].t >= 24 * 60_000,
  "the expanded history window satisfies the existing 24-minute minimum coverage"
);
assert.ok(source.includes("recentSpanMs < 24 * 60000"), "the 24-minute coverage requirement remains");
assert.ok(source.includes("recentSampleCount: recent.length, recentSpanMs"));
assert.ok(source.includes("regimeReason: regimeData.reason || null"));
assert.ok(source.includes("recentSampleCount: regimeData.recentSampleCount ?? null"));
assert.ok(source.includes("recentSpanMs: regimeData.recentSpanMs ?? null"));
assert.ok(source.includes("maxGapMs: regimeData.maxGapMs ?? null"));
assert.ok(source.includes("const gapMs = recent[i].t - recent[i - 1].t"));

const pullStart = source.indexOf("function analyzeTrendPullbackEntry(");
const pullEnd = source.indexOf("__name(analyzeTrendPullbackEntry,", pullStart);
assert.ok(pullStart >= 0 && pullEnd > pullStart, "pullback detector remains present");
const pullback = source.slice(pullStart, pullEnd);
assert.ok(pullback.includes("latest.c>previous.h") && pullback.includes("latest.c<previous.l"), "the 1m candle must reclaim beyond the prior candle high/low");
assert.ok(pullback.includes("Math.max(averageVolume*0.35,touchAverageVolume*1.10)"), "the relative pickup and 35% baseline floor remain");
assert.ok(pullback.includes("stopPct<=0.45"), "the existing stop-distance gate remains");

assert.ok(source.includes("signalQuality.allowed"), "the shared AI/technical quality gate remains");
assert.ok(source.includes("TOP_DEPTH_BELOW_250_HARD_LIMIT") || source.includes("topDepthUsd"), "market-quality checks remain in the worker");
assert.ok(source.includes("LEVERUP_KILL_SWITCH"), "live execution kill switch remains in the worker");

console.log("PASS: HTF-supported 1m reclaim logic, consistent TREND_HOLD history coverage, diagnostics, and downstream safety gates.");
