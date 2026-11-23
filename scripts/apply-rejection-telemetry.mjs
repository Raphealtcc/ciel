import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const file = path.join(process.cwd(), "reconstructed", "patched-worker.js");
let source = await readFile(file, "utf8");

function patchFunction(name, marker, replacements) {
  const start = source.indexOf("function " + name + "(");
  const end = source.indexOf(marker, start);
  if (start < 0 || end < 0) throw new Error("Missing function boundary: " + name);
  let segment = source.slice(start, end);
  for (const [before, after, label] of replacements) {
    const count = segment.split(before).length - 1;
    if (count !== 1) throw new Error(label + ": expected one match, found " + count);
    segment = segment.replace(before, after);
  }
  source = source.slice(0, start) + segment + source.slice(end);
}

function replaceOnce(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected one match, found " + count);
  source = source.replace(before, after);
}

patchFunction("analyse", "__name(analyse,", [
  [
    "function analyse(symbol, rows, now = Date.now()) {",
    "function analyse(symbol, rows, now = Date.now(), diagnostics = null) {\n  const reject = (reason, details = {}) => { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_HOLD\", reason, ...details }); return null; };",
    "enable TREND_HOLD diagnostics"
  ],
  [
    "if (points.length < MIN_SAMPLES) return null;",
    "if (points.length < MIN_SAMPLES) return reject(\"TREND_HOLD_INSUFFICIENT_PRICE_SAMPLES\", { samples: points.length, minimumSamples: MIN_SAMPLES });",
    "diagnose insufficient price samples"
  ],
  [
    "if (now - latest.t > MAX_AGE || latest.t - now > 3e4) return null;",
    "if (now - latest.t > MAX_AGE || latest.t - now > 3e4) return reject(\"TREND_HOLD_STALE_PRICE_SAMPLE\", { sampleAgeMs: now - latest.t, maximumAgeMs: MAX_AGE });",
    "diagnose stale samples"
  ],
  [
    "if (![r5, r15, r60].every(Number.isFinite)) return null;",
    "if (![r5, r15, r60].every(Number.isFinite)) return reject(\"TREND_HOLD_RETURN_HORIZON_UNAVAILABLE\", { return5mPct: r5, return15mPct: r15, return60mPct: r60 });",
    "diagnose unavailable return horizons"
  ],
  [
    "if (regimeData.regime === \"NO_TRADE\") return null;",
    "if (regimeData.regime === \"NO_TRADE\") return reject(\"TREND_HOLD_MARKET_REGIME_NOT_CONFIRMED\", { regime: regimeData.regime, efficiency: regimeData.efficiency, emaGapPct: regimeData.emaGapPct, widthPct: regimeData.widthPct, return5mPct: r5, return15mPct: r15, return60mPct: r60 });",
    "diagnose regime rejection"
  ],
  [
    "if (regimeData.regime === \"RANGE\") return null;",
    "if (regimeData.regime === \"RANGE\") return reject(\"TREND_HOLD_MARKET_CLASSIFIED_AS_RANGE\", { efficiency: regimeData.efficiency, emaGapPct: regimeData.emaGapPct, widthPct: regimeData.widthPct, rangePositionPct: regimeData.rangePositionPct });",
    "diagnose range classification"
  ],
  [
    "if (bounce && classicSide && classicSide !== bounce.side) return null;",
    "if (bounce && classicSide && classicSide !== bounce.side) return reject(\"TREND_HOLD_BOUNCE_CONFLICTS_WITH_TREND\", { classicSide, bounceSide: bounce.side, bounceType: bounce.type, return5mPct: r5, return15mPct: r15, return60mPct: r60 });",
    "diagnose conflicting bounce"
  ],
  [
    "if (!side) return null;",
    "if (!side) return reject(\"TREND_HOLD_DIRECTIONAL_VOTES_INSUFFICIENT\", { regime: regimeData.regime, longVotes: longs, shortVotes: shorts, return5mPct: r5, return15mPct: r15, return60mPct: r60, rsi: rsiAvailable ? rv : null, bounceSide: bounce?.side || null });",
    "diagnose missing directional votes"
  ]
]);

patchFunction("analyzeTrendPullbackEntry", "__name(analyzeTrendPullbackEntry,", [
  [
    "function analyzeTrendPullbackEntry(symbol, oneMinuteRows, fiveMinuteRows, now, requestedSide = null) {",
    "function analyzeTrendPullbackEntry(symbol, oneMinuteRows, fiveMinuteRows, now, requestedSide = null, diagnostics = null) {\n  const reject = (reason, details = {}) => { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_PULLBACK_ENTRY\", side: requestedSide || null, reason, ...details }); return null; };",
    "enable pullback diagnostics"
  ],
  [
    "if (m1.length < 25 || m5.length < 30) return null;",
    "if (m1.length < 25 || m5.length < 30) return reject(\"PULLBACK_INSUFFICIENT_CLOSED_CANDLE_HISTORY\", { oneMinuteBars: m1.length, fiveMinuteBars: m5.length, minimumOneMinuteBars: 25, minimumFiveMinuteBars: 30 });",
    "diagnose insufficient candle history"
  ],
  [
    "if (now - last1.t > 125e3 || now - last5.t > 7 * 6e4 || last1.t > now + 15e3 || last5.t > now + 15e3) return null;",
    "if (now - last1.t > 125e3 || now - last5.t > 7 * 6e4 || last1.t > now + 15e3 || last5.t > now + 15e3) return reject(\"PULLBACK_STALE_OR_FUTURE_CANDLE\", { oneMinuteAgeMs: now - last1.t, fiveMinuteAgeMs: now - last5.t });",
    "diagnose stale pullback candles"
  ],
  [
    "if (![fast5, slow5, priorFast5, fast1, priorFast1].every(Number.isFinite)) return null;",
    "if (![fast5, slow5, priorFast5, fast1, priorFast1].every(Number.isFinite)) return reject(\"PULLBACK_EMA_SERIES_UNAVAILABLE\", { fast5, slow5, priorFast5, fast1, priorFast1 });",
    "diagnose unavailable EMA series"
  ],
  [
    "if (side2 === \"LONG\" && !fiveLongConfirm) side2 = null;",
    "if (side2 === \"LONG\" && !fiveLongConfirm) { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_PULLBACK_ENTRY\", side: \"LONG\", reason: \"SWING_REVERSAL_5M_CONFIRMATION_NOT_MET\", fiveMinuteClose: last5.c, fiveMinuteOpen: last5.o, priorFiveMinuteHigh: fivePriorHigh, ema9: fast5, priorEma9: priorFast5 }); side2 = null; }",
    "diagnose long 5m reversal confirmation"
  ],
  [
    "if (side2 === \"SHORT\" && !fiveShortConfirm) side2 = null;",
    "if (side2 === \"SHORT\" && !fiveShortConfirm) { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_PULLBACK_ENTRY\", side: \"SHORT\", reason: \"SWING_REVERSAL_5M_CONFIRMATION_NOT_MET\", fiveMinuteClose: last5.c, fiveMinuteOpen: last5.o, priorFiveMinuteLow: fivePriorLow, ema9: fast5, priorEma9: priorFast5 }); side2 = null; }",
    "diagnose short 5m reversal confirmation"
  ],
  [
    "      }\n    }\n  }\n  if (requestedSide && !(requestedSide === \"LONG\" && trendUp || requestedSide === \"SHORT\" && trendDown)) return null;\n  if (!trendUp && !trendDown) return null;",
    "      } else if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_PULLBACK_ENTRY\", side: side2, reason: \"SWING_REVERSAL_STOP_DISTANCE_OUTSIDE_0_45_PCT\", stopPct: stopPct2 });\n    } else if (Array.isArray(diagnostics) && requestedSide) diagnostics.push({ symbol, strategy: \"TREND_PULLBACK_ENTRY\", side: requestedSide, reason: \"SWING_REVERSAL_PATTERN_NOT_CONFIRMED\", declinePct, rallyPct, longTouch, shortTouch, currentRsi, priorRsi, volumeConfirmed: volumeOk2 });\n  }\n  if (requestedSide && !(requestedSide === \"LONG\" && trendUp || requestedSide === \"SHORT\" && trendDown)) return reject(\"PULLBACK_HIGHER_TIMEFRAME_OR_FIVE_MINUTE_DIRECTION_CONFLICT\", { requestedSide, trendUp, trendDown, trend15Up: trend15.up, trend15Down: trend15.down, trend15Available: trend15.available, trend1hUp: trend1h.up, trend1hDown: trend1h.down, ema9: fast5, ema21: slow5 });\n  if (!trendUp && !trendDown) return reject(\"PULLBACK_FIVE_MINUTE_EMA_DIRECTION_NOT_CONFIRMED\", { ema9: fast5, ema21: slow5, lastClose: last5.c, trend15Up: trend15.up, trend15Down: trend15.down, trend1hUp: trend1h.up, trend1hDown: trend1h.down });",
    "diagnose reversal pattern and higher timeframe conflicts"
  ],
  [
    "if (!(atr > 0)) return null;",
    "if (!(atr > 0)) return reject(\"PULLBACK_ATR_UNAVAILABLE\");",
    "diagnose ATR"
  ],
  [
    "if (!volumeOk) return null;",
    "if (!volumeOk) return reject(\"PULLBACK_VOLUME_BELOW_0_8_AVERAGE\", { latestVolume: latest.v, averageVolume, requiredRatio: 0.8 });",
    "diagnose pullback volume"
  ],
  [
    "  let side = null, pivot = 0;\n  if (trendUp) {",
    "  let side = null, pivot = 0, touched = false, notExtended = false, reclaim = false;\n  if (trendUp) {",
    "expose touch and reclaim state"
  ],
  [
    "    const touched = recent.some((c) => c.c < c.o && c.l <= priorFast1 + atr * 0.25 && c.l >= priorFast1 - atr * 0.9);\n    const notExtended = latest.c - fast1 <= atr * 1.5;\n    if (touched && notExtended && latest.c > latest.o && latest.c > previous.h && latest.c > fast1) {",
    "    touched = recent.some((c) => c.c < c.o && c.l <= priorFast1 + atr * 0.25 && c.l >= priorFast1 - atr * 0.9);\n    notExtended = latest.c - fast1 <= atr * 1.5;\n    reclaim = latest.c > latest.o && latest.c > previous.h && latest.c > fast1;\n    if (touched && notExtended && reclaim) {",
    "diagnose long touch and reclaim"
  ],
  [
    "    const touched = recent.some((c) => c.c > c.o && c.h >= priorFast1 - atr * 0.25 && c.h <= priorFast1 + atr * 0.9);\n    const notExtended = fast1 - latest.c <= atr * 1.5;\n    if (touched && notExtended && latest.c < latest.o && latest.c < previous.l && latest.c < fast1) {",
    "    touched = recent.some((c) => c.c > c.o && c.h >= priorFast1 - atr * 0.25 && c.h <= priorFast1 + atr * 0.9);\n    notExtended = fast1 - latest.c <= atr * 1.5;\n    reclaim = latest.c < latest.o && latest.c < previous.l && latest.c < fast1;\n    if (touched && notExtended && reclaim) {",
    "diagnose short touch and reclaim"
  ],
  [
    "  if (!side) return null;",
    "  if (!side) return reject(\"PULLBACK_TOUCH_RECLAIM_NOT_CONFIRMED\", { trendDirection: trendUp ? \"LONG\" : \"SHORT\", touched, notExtended, reclaim, priorEma9: priorFast1, currentEma9: fast1, lastClose: latest.c, previousHigh: previous.h, previousLow: previous.l, latestVolume: latest.v, averageVolume });",
    "diagnose missing pullback reclaim"
  ],
  [
    "if (!(stopPct > 0 && stopPct <= 0.45)) return null;",
    "if (!(stopPct > 0 && stopPct <= 0.45)) return reject(\"PULLBACK_STOP_DISTANCE_OUTSIDE_0_45_PCT\", { stopPct, rawStopPct: rawStop });",
    "diagnose stop distance"
  ]
]);

const coreFallback = 'if (isCore && !signal && !baseSignals.some((item) => item && item.mode === "TREND_HOLD")) scanDiagnostics.push({ symbol: sym, strategy: "TREND_HOLD", reason: baseSignals.some(Boolean) ? "NO_CORE_TREND_MODE" : "NO_VALID_TREND_SIGNAL" });';
const preciseFallback = 'if (isCore && !signal && !baseSignals.some((item) => item && item.mode === "TREND_HOLD") && !scanDiagnostics.some((item) => item.symbol === sym && item.strategy === "TREND_HOLD")) scanDiagnostics.push({ symbol: sym, strategy: "TREND_HOLD", reason: baseSignals.some(Boolean) ? "NO_CORE_TREND_MODE" : "NO_VALID_TREND_SIGNAL" });';
replaceOnce(coreFallback, preciseFallback, "avoid duplicate generic TREND_HOLD rejection");

replaceOnce(
  'const baseSignals = [analyzeCandleLevelReversal(sym, marketRows, candleStructureRows.get(sym), now), analyse(sym, marketRows, now)];',
  'const baseSignals = [analyzeCandleLevelReversal(sym, marketRows, candleStructureRows.get(sym), now), analyse(sym, marketRows, now, scanDiagnostics)];',
  "pass scan diagnostics into TREND_HOLD"
);
replaceOnce(
  "const scalp = analyzeTrendPullbackEntry(sym, candles.one, candles.five, now, side);",
  "const scalp = analyzeTrendPullbackEntry(sym, candles.one, candles.five, now, side, scanDiagnostics);",
  "pass scan diagnostics into pullback detector"
);
replaceOnce(
  'if (candidates.length === scalpCandidateStart) scanDiagnostics.push({ symbol: sym, strategy: "TREND_PULLBACK_ENTRY", reason: "PULLBACK_RECLAIM_VOLUME_OR_FRESHNESS_GATE" });',
  'if (candidates.length === scalpCandidateStart && !scanDiagnostics.some((item) => item.symbol === sym && item.strategy === "TREND_PULLBACK_ENTRY")) scanDiagnostics.push({ symbol: sym, strategy: "TREND_PULLBACK_ENTRY", reason: "PULLBACK_RECLAIM_VOLUME_OR_FRESHNESS_GATE" });',
  "retain generic fallback only when no detailed reason exists"
);

await writeFile(file, source);
console.log("Added detailed TREND_HOLD and pullback rejection telemetry. Entry logic, confidence thresholds, risk rules, order paths and D1 schema are unchanged.");
