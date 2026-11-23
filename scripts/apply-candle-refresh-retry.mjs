import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
const marker = "/* CIEL_CANDLE_REFRESH_RETRY_V1 */";
let source = await readFile(file, "utf8");
if (source.includes(marker)) {
  console.log("Candle refresh retry patch is already applied.");
  process.exit(0);
}

function once(input, before, after, label) {
  const count = input.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  return input.replace(before, after);
}

const methodStart = source.indexOf("async writeCandleSnapshots(now) {");
const methodEnd = source.indexOf("async hydrateHistoryFromD1(now)", methodStart);
if (methodStart < 0 || methodEnd <= methodStart) {
  throw new Error("Could not locate the bounded 5m candle snapshot writer.");
}
let method = source.slice(methodStart, methodEnd);
method = once(
  method,
  "    let coreTrendUpdated = false;",
  '    let coreTrendUpdatedCount = 0;\n    const requiredCoreTrendCount = ["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"].filter((symbol) => symbols.includes(symbol)).length;',
  "count fresh trend-entry candle updates",
);
method = once(
  method,
  "            coreTrendUpdated = true;",
  "            if (now - latestClosed.closeAt <= 6 * 60 * 1e3) coreTrendUpdatedCount += 1;",
  "reject stale 5m snapshots from successful refresh count",
);
method = once(
  method,
  '    if (coreTrendUpdated) await this.state.storage.put("coreTrendCandles", this.coreTrendCandles).catch((error) => console.error("Core trend candle state persistence failed: " + String(error).slice(0, 160)));\n  }',
  '    if (coreTrendUpdatedCount > 0) await this.state.storage.put("coreTrendCandles", this.coreTrendCandles).catch((error) => console.error("Core trend candle state persistence failed: " + String(error).slice(0, 160)));\n    return { updatedCount: coreTrendUpdatedCount, requiredCount: requiredCoreTrendCount };\n  }',
  "return per-cycle fresh 5m coverage",
);
source = source.slice(0, methodStart) + method + source.slice(methodEnd);

const before = [
  "    if (refreshCandles) {",
  "      this.lastCandleSnapshotAt = now;",
  '      background.push(this.state.storage.put("lastCandleSnapshotAt", now));',
  "    }",
  "    if (refreshCoreScalp || refreshCandles) {",
  "      background.push((async () => {",
  "        if (refreshCoreScalp) await this.writeCoreScalpCandles(now);",
  "        if (refreshCandles) await this.writeCandleSnapshots(now);",
  "      })());",
  "    }",
].join("\n");

const after = [
  "    if (refreshCoreScalp || refreshCandles) {",
  "      background.push((async () => {",
  "        if (refreshCoreScalp) await this.writeCoreScalpCandles(now);",
  "        if (refreshCandles) {",
  "          const candleRefresh = await this.writeCandleSnapshots(now);",
  "          if (candleRefresh && candleRefresh.requiredCount > 0 && candleRefresh.updatedCount >= candleRefresh.requiredCount) {",
  "            this.lastCandleSnapshotAt = now;",
  '            await this.state.storage.put("lastCandleSnapshotAt", now).catch((error) => console.error("5m refresh success timestamp persistence failed: " + String(error).slice(0, 160)));',
  "          } else {",
  '            console.warn("CIEL 5m candle refresh incomplete; will retry on next sample cycle: " + JSON.stringify(candleRefresh));',
  "          }",
  "        }",
  "      })());",
  "    }",
  "    " + marker,
].join("\n");

source = once(source, before, after, "retry incomplete 5m candle refreshes on the next sample cycle");
await writeFile(file, source);
console.log("Applied candle-refresh retry patch: the 5m success timestamp advances only after all available trend-entry markets have fresh closed candles.");
