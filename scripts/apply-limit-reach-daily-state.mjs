import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

const oldImport = 'import { analyzeLimitReach, analyzeLimitReachDaily } from "../src/limit-reach.js";';
if (!source.includes(oldImport)) {
  throw new Error("Limit Reach daily helper import missing from generated Worker");
}

const startMarker = [
  '      if (!candles || candles.five.length < 40) {',
  '        scanDiagnostics.push({symbol:sym,strategy:"TREND_BREAKOUT_RETEST",reason:"INSUFFICIENT_CLOSED_5M_HISTORY"});',
  '      } else {',
  '        const limitReach = analyzeLimitReach(sym,candles.five,now,scanDiagnostics);'
].join("\n");
const start = source.indexOf(startMarker);
if (start < 0 || source.indexOf(startMarker, start + 1) >= 0) {
  throw new Error("Could not uniquely locate the shared Limit Reach/trend 40-bar gate");
}
const endMarker = [
  '      }',
  '    }',
  '    if (candidates.length === beforeCount)'
].join("\n");
const end = source.indexOf(endMarker, start);
if (end < 0) throw new Error("Could not locate the end of the shared strategy gate");
const blockEnd = end + '      }'.length;

const replacement = [
  '      if (!candles || candles.five.length < 18) {',
  '        scanDiagnostics.push({symbol:sym,strategy:"LIMIT_REACH",reason:"LIMIT_REACH_90M_OBSERVATION_INCOMPLETE",closedBars:candles?.five?.length || 0,requiredBars:18,observationMinutes:90});',
  '      } else {',
  '        const limitReach = await analyzeLimitReachDaily(paperStorage, sym, candles.five, now, scanDiagnostics);',
  '        if (limitReach) candidates.push(limitReach);',
  '      }',
  '      if (!candles || candles.five.length < 40) {',
  '        scanDiagnostics.push({symbol:sym,strategy:"TREND_BREAKOUT_RETEST",reason:"INSUFFICIENT_CLOSED_5M_HISTORY"});',
  '      } else {',
  '        const continuationDiagnosticStart = scanDiagnostics.length;',
  '        const continuation = analyzeCoreTrendContinuation(sym,candles.five,now,scanDiagnostics);',
  '        if (continuation && continuation.confidence >= setting(env.ADVISORY_MIN_CONFIDENCE, 0.72, 0.5, 0.95)) candidates.push(continuation);',
  '        else if (scanDiagnostics.length === continuationDiagnosticStart) scanDiagnostics.push({symbol:sym,strategy:"TREND_BREAKOUT_RETEST",reason:"CONTINUATION_REJECTED_WITHOUT_DETAIL"});',
  '        const hourlyDiagnosticStart = scanDiagnostics.length;',
  '        const hourlyPullback = analyzeHourlyTrendPullback(sym,candles.five,now,scanDiagnostics);',
  '        if (hourlyPullback) candidates.push(hourlyPullback);',
  '        else if (scanDiagnostics.length === hourlyDiagnosticStart) scanDiagnostics.push({symbol:sym,strategy:"HOURLY_TREND_PULLBACK",reason:"HOURLY_PULLBACK_REJECTED_WITHOUT_DETAIL"});',
  '      }'
].join("\n");

source = source.slice(0, start) + replacement + source.slice(blockEnd);
if (!source.includes("await analyzeLimitReachDaily(paperStorage, sym, candles.five, now, scanDiagnostics)")) {
  throw new Error("Daily Limit Reach observer invocation not installed");
}
if (!source.includes("candles.five.length < 18")) throw new Error("Independent 18-candle Limit Reach gate missing");
if (!source.includes('strategy:"TREND_BREAKOUT_RETEST",reason:"INSUFFICIENT_CLOSED_5M_HISTORY"')) {
  throw new Error("Independent 40-candle trend gate missing");
}
await writeFile(file, source);
console.log("Applied same-day Limit Reach persistence and separated 18-bar detector from 40-bar trend strategies.");
