import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

if (!source.includes('import { analyzeLimitReach } from "../src/limit-reach.js"')) {
  source = 'import { analyzeLimitReach } from "../src/limit-reach.js";\n' + source;
}

/* Preserve the corrected Durable Object persisted-state slot mapping. */
once(
  'this.coreScalpCandles = values[22] || {};',
  'this.coreScalpCandles = values[23] || {};',
  "restore core scalp candles from the correct Durable Object state slot"
);
once(
  'this.coreTrendCandles = values[23] || {};',
  'this.coreTrendCandles = values[24] || {};',
  "restore core trend candles from the correct Durable Object state slot"
);
once(
  'this.xyzQntMid = values[24] || null;',
  'this.xyzQntMid = values[25] || null;',
  "restore QNT mid price from the correct Durable Object state slot"
);
once(
  'this.lastXyzQntRefreshAt = Number(values[25]) || 0;',
  'this.lastXyzQntRefreshAt = Number(values[26]) || 0;',
  "restore QNT refresh time from the correct Durable Object state slot"
);
once(
  'this.historyBootstrapDone = values[26] === true;',
  'this.historyBootstrapDone = values[27] === true;',
  "restore history bootstrap completion flag from the correct Durable Object state slot"
);
once(
  'this.lastHistoryBootstrapAt = Number(values[27]) || 0;',
  'this.lastHistoryBootstrapAt = Number(values[28]) || 0;',
  "restore history bootstrap timestamp from the correct Durable Object state slot"
);

/* Keep the established 5m candle history window unchanged. */
once(
  'const five = Array.isArray(coreTrendCandles?.[symbol]) ? coreTrendCandles[symbol].filter((row) => Number(row.close_ts_ms) <= now).slice(-300) : [];',
  'const five = Array.isArray(coreTrendCandles?.[symbol]) ? coreTrendCandles[symbol].filter((row) => Number(row.close_ts_ms) <= now).slice(-300) : [];',
  "preserve the closed 5m structural history window"
);

/* Retain four hours of native 1m OHLC for range discovery; keep the 5m
 * structural feed and existing Durable Object refresh cadence unchanged. */
once(
  'startTime: now - 75 * 6e4, endTime: now',
  'startTime: now - 245 * 6e4, endTime: now',
  "extend native 1m candle lookback to four hours"
);
once(
  'for (const candle of candles.slice(-90))',
  'for (const candle of candles.slice(-240))',
  "retain up to 240 native one-minute candles from each snapshot"
);
once(
  'this.coreScalpCandles[symbol] = [...merged.values()].sort((a, b) => a.open_ts_ms - b.open_ts_ms).slice(-90);',
  'this.coreScalpCandles[symbol] = [...merged.values()].sort((a, b) => a.open_ts_ms - b.open_ts_ms).slice(-240);',
  "retain a four-hour rolling one-minute candle history"
);
once(
  'const one = Array.isArray(coreScalpCandles?.[symbol]) ? coreScalpCandles[symbol].slice(-90) : [];',
  'const one = Array.isArray(coreScalpCandles?.[symbol]) ? coreScalpCandles[symbol].slice(-240) : [];',
  "pass four hours of one-minute candles to the strategy scan"
);
once(
  'analyzeLimitReach(sym, candles.five, now, scanDiagnostics)',
  'analyzeLimitReach(sym, candles.five, now, scanDiagnostics, candles.one)',
  "use 1m rejections to time range-edge entries"
);

if (!source.includes("limit-reach-four-hour-micro-range-v4") ||
    !source.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics, candles.one)") ||
    !source.includes("startTime: now - 245 * 6e4, endTime: now")) {
  throw new Error("Four-hour Limit Reach integration validation failed.");
}

await writeFile(file, source);
console.log("Applied four-hour 1m range-edge discovery and 1m entry timing; corrected DO state slots, 5m history, risk limits, feed cadence, D1 schema, trading switches and resource bindings are preserved.");
