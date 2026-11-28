import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

const importLine = 'import { loadLimitReachHistoricalCandles } from "../src/limit-reach-history.js";';
if (!source.includes(importLine)) source = importLine + "\n" + source;

const mapLine = "  for (const [symbol, one, five] of coreCandleResults) coreScalpData.set(symbol, { one, five });";
const bootstrap = `  const limitReachHistoricalCandles = await loadLimitReachHistoricalCandles({
    db: env.DB,
    storage: paperStorage,
    currentCandles: coreScalpData,
    now,
  });`;
if (!source.includes("const limitReachHistoricalCandles = await loadLimitReachHistoricalCandles")) {
  once(mapLine, mapLine + "\n" + bootstrap, "bootstrap and cache seven-day Limit Reach candles once per DO");
}

once(
  "analyzeLimitReach(sym, candles.five, now, scanDiagnostics, candles.one)",
  "analyzeLimitReach(sym, limitReachHistoricalCandles.get(sym) || candles.five, now, scanDiagnostics, candles.one)",
  "use seven-day candle history for Limit Reach zones",
);

for (const required of [
  'import { loadLimitReachHistoricalCandles } from "../src/limit-reach-history.js";',
  "const limitReachHistoricalCandles = await loadLimitReachHistoricalCandles",
  "limitReachHistoricalCandles.get(sym) || candles.five",
]) {
  if (!source.includes(required)) throw new Error("Seven-day Limit Reach history patch missing: " + required);
}

await writeFile(file, source);
console.log("Applied seven-day Limit Reach history bootstrap; one batched D1 backfill per missing asset set, then DO-cache refreshes only.");
