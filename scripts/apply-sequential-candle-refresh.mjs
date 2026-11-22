import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
const marker = "/* CIEL_SEQUENTIAL_CANDLE_REFRESH_V1 */";
if (source.includes(marker)) {
  console.log("Sequential candle refresh is already applied.");
  process.exit(0);
}

const before = [
  "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;",
  "    const refreshContext = now - this.lastContextWriteAt >= 2 * 60 * 1e3;",
  "    const background = [];",
  "    if (now - this.lastCoreScalpCandleAt >= 55e3) background.push(this.writeCoreScalpCandles(now));",
  "    if (refreshContext) {",
  "      this.lastContextWriteAt = now;",
  "      background.push(this.state.storage.put(\\"lastContextWriteAt\\", now));",
  "      background.push(this.writeMarketContexts(now));",
  "    }",
  "    if (refreshCandles) {",
  "      this.lastCandleSnapshotAt = now;",
  "      background.push(this.state.storage.put(\\"lastCandleSnapshotAt\\", now));",
  "      background.push(this.writeCandleSnapshots(now));",
  "    }",
  "    await Promise.all(background);"
].join("\\n");

const after = [
  "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;",
  "    const refreshContext = now - this.lastContextWriteAt >= 2 * 60 * 1e3;",
  "    const refreshCoreScalp = now - this.lastCoreScalpCandleAt >= 55e3;",
  "    const background = [];",
  "    if (refreshContext) {",
  "      this.lastContextWriteAt = now;",
  "      background.push(this.state.storage.put(\\"lastContextWriteAt\\", now));",
  "      background.push(this.writeMarketContexts(now));",
  "    }",
  "    if (refreshCandles) {",
  "      this.lastCandleSnapshotAt = now;",
  "      background.push(this.state.storage.put(\\"lastCandleSnapshotAt\\", now));",
  "    }",
  "    if (refreshCoreScalp || refreshCandles) {",
  "      background.push((async () => {",
  "        if (refreshCoreScalp) await this.writeCoreScalpCandles(now);",
  "        if (refreshCandles) await this.writeCandleSnapshots(now);",
  "      })());",
  "    }",
  "    await Promise.all(background);",
  "    " + marker
].join("\\n");

const count = source.split(before).length - 1;
if (count !== 1) throw new Error("Sequential candle refresh: expected exactly one background block, found " + count);
source = source.replace(before, after);
await writeFile(file, source);
console.log("Applied sequential 1m/5m candle refresh; cadence is unchanged and overlapping Hyperliquid candle bursts are removed.");
