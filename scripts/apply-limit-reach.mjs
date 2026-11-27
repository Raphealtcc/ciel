import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count === 0 && source.includes(after)) return;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

if (!source.includes('import { analyzeLimitReach } from "../src/limit-reach.js"')) {
  source = 'import { analyzeLimitReach } from "../src/limit-reach.js";\n' + source;
}

/* Retain four hours of native 1m OHLC for range discovery; keep the existing
 * 5m structural feed and cadence unchanged. The 240-row cap stays bounded. */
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
console.log("Applied four-hour 1m range-edge discovery and 1m entry timing; existing 5m data, risk limits, feed cadence, D1 schema, trading switches and resource bindings are unchanged.");
