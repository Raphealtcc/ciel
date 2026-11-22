import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
const start = source.indexOf("const refreshCandles = now - this.lastCandleSnapshotAt");
const end = source.indexOf("await Promise.all(background);", start);
assert.ok(start >= 0 && end > start, "samplePrices candle refresh block must exist");
const block = source.slice(start, end + "await Promise.all(background);".length);

assert.ok(block.includes("const refreshCoreScalp = now - this.lastCoreScalpCandleAt >= 55e3;"));
assert.ok(block.includes("if (refreshCoreScalp || refreshCandles)"));
const oneMinute = block.indexOf("if (refreshCoreScalp) await this.writeCoreScalpCandles(now);");
const fiveMinute = block.indexOf("if (refreshCandles) await this.writeCandleSnapshots(now);");
assert.ok(oneMinute >= 0 && fiveMinute > oneMinute, "1m candles must refresh before 5m snapshots when both are due");
assert.ok(!block.includes("background.push(this.writeCoreScalpCandles(now))"), "1m refresh must not run concurrently with the 5m snapshot task");
assert.ok(!block.includes("background.push(this.writeCandleSnapshots(now))"), "5m refresh must run inside the serialized candle task");
assert.ok(block.includes("background.push(this.writeMarketContexts(now))"), "market context refresh remains enabled");
assert.ok(source.includes("/* CIEL_SEQUENTIAL_CANDLE_REFRESH_V1 */"));
console.log("PASS: 1m and 5m Hyperliquid candle refreshes retain their cadence but no longer overlap.");
