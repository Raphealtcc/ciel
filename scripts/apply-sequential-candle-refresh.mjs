import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
const marker = "/* CIEL_SEQUENTIAL_CANDLE_REFRESH_V1 */";
if (source.includes(marker)) {
  console.log("Sequential candle refresh is already applied.");
  process.exit(0);
}

const before = "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;\n    const refreshContext = now - this.lastContextWriteAt >= 2 * 60 * 1e3;\n    const background = [];\n    if (now - this.lastCoreScalpCandleAt >= 55e3) background.push(this.writeCoreScalpCandles(now));\n    if (refreshContext) {\n      this.lastContextWriteAt = now;\n      background.push(this.state.storage.put(\"lastContextWriteAt\", now));\n      background.push(this.writeMarketContexts(now));\n    }\n    if (refreshCandles) {\n      this.lastCandleSnapshotAt = now;\n      background.push(this.state.storage.put(\"lastCandleSnapshotAt\", now));\n      background.push(this.writeCandleSnapshots(now));\n    }\n    await Promise.all(background);";

const after = "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;\n    const refreshContext = now - this.lastContextWriteAt >= 2 * 60 * 1e3;\n    const refreshCoreScalp = now - this.lastCoreScalpCandleAt >= 55e3;\n    const background = [];\n    if (refreshContext || refreshCoreScalp || refreshCandles) {\n      background.push((async () => {\n        if (refreshContext) {\n          this.lastContextWriteAt = now;\n          await this.state.storage.put(\"lastContextWriteAt\", now);\n          await this.writeMarketContexts(now);\n        }\n        const infoBackoffUntil = Number(await this.state.storage.get(\"hyperliquidInfoBackoffUntil\") || 0);\n        if (now < infoBackoffUntil) return;\n        if (refreshCoreScalp) await this.writeCoreScalpCandles(now);\n        const afterOneMinuteBackoff = Number(await this.state.storage.get(\"hyperliquidInfoBackoffUntil\") || 0);\n        if (now < afterOneMinuteBackoff) return;\n        if (refreshCandles) {\n          this.lastCandleSnapshotAt = now;\n          await this.state.storage.put(\"lastCandleSnapshotAt\", now);\n          await this.writeCandleSnapshots(now);\n        }\n      })());\n    }\n    await Promise.all(background);\n    " + marker;

const count = source.split(before).length - 1;
if (count !== 1) throw new Error("Sequential candle refresh: expected exactly one background block, found " + count);
source = source.replace(before, after);
await writeFile(file, source);
console.log("Applied sequential 1m/5m candle refresh; cadence is unchanged and overlapping Hyperliquid candle bursts are removed.");
