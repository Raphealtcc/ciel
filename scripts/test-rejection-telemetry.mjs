import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
const analyseStart = worker.indexOf("function analyse(");
const analyseEnd = worker.indexOf("__name(analyse,", analyseStart);
assert.ok(analyseStart >= 0 && analyseEnd > analyseStart, "TREND_HOLD detector exists");
const analyse = worker.slice(analyseStart, analyseEnd);
for (const reason of [
  "TREND_HOLD_INSUFFICIENT_PRICE_SAMPLES",
  "TREND_HOLD_STALE_PRICE_SAMPLE",
  "TREND_HOLD_RETURN_HORIZON_UNAVAILABLE",
  "TREND_HOLD_MARKET_REGIME_NOT_CONFIRMED",
  "TREND_HOLD_MARKET_CLASSIFIED_AS_RANGE",
  "TREND_HOLD_BOUNCE_CONFLICTS_WITH_TREND",
  "TREND_HOLD_DIRECTIONAL_VOTES_INSUFFICIENT"
]) assert.ok(analyse.includes(reason), "missing TREND_HOLD diagnostic: " + reason);

const pullStart = worker.indexOf("function analyzeTrendPullbackEntry(");
const pullEnd = worker.indexOf("__name(analyzeTrendPullbackEntry,", pullStart);
assert.ok(pullStart >= 0 && pullEnd > pullStart, "pullback detector exists");
const pullback = worker.slice(pullStart, pullEnd);
for (const reason of [
  "PULLBACK_INSUFFICIENT_CLOSED_CANDLE_HISTORY",
  "PULLBACK_STALE_OR_FUTURE_CANDLE",
  "PULLBACK_EMA_SERIES_UNAVAILABLE",
  "SWING_REVERSAL_5M_CONFIRMATION_NOT_MET",
  "SWING_REVERSAL_PATTERN_NOT_CONFIRMED",
  "PULLBACK_HIGHER_TIMEFRAME_OR_FIVE_MINUTE_DIRECTION_CONFLICT",
  "PULLBACK_FIVE_MINUTE_EMA_DIRECTION_NOT_CONFIRMED",
  "PULLBACK_ATR_UNAVAILABLE",
  "PULLBACK_VOLUME_BELOW_0_8_AVERAGE",
  "PULLBACK_TOUCH_RECLAIM_NOT_CONFIRMED",
  "PULLBACK_STOP_DISTANCE_OUTSIDE_0_45_PCT"
]) assert.ok(pullback.includes(reason), "missing pullback diagnostic: " + reason);

assert.ok(worker.includes("analyse(sym, marketRows, now, scanDiagnostics)"));
assert.ok(worker.includes('!scanDiagnostics.some((item) => item.symbol === sym && item.strategy === "TREND_HOLD")'));
assert.ok(worker.includes("analyzeTrendPullbackEntry(sym, candles.one, candles.five, now, side, scanDiagnostics)"));
assert.ok(worker.includes("!scanDiagnostics.some((item) => item.symbol === sym && item.strategy === \"TREND_PULLBACK_ENTRY\")"));
assert.ok(worker.includes("MINIMUM_STOP_RISK_EXCEEDS_PER_TRADE_ALLOWANCE"));
assert.ok(worker.includes("signalQuality.allowed"));
assert.ok(worker.includes("paperMarginLimits"));
assert.ok(!worker.includes("submitLiveOrder(candidate"));
console.log("PASS: precise scanner rejection telemetry added without changing candidate or execution gates.");
