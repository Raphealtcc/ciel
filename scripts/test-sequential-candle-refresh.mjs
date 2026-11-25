import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
const start = source.indexOf("const refreshCandles = now - this.lastCandleSnapshotAt");
const end = source.indexOf("await Promise.all(background);", start);
assert.ok(start >= 0 && end > start, "samplePrices candle refresh block must exist");
const block = source.slice(start, end + "await Promise.all(background);".length);

assert.ok(block.includes("const refreshCoreScalp = now - this.lastCoreScalpCandleAt >= 55e3;"));
assert.ok(block.includes("if (refreshContext || refreshCoreScalp || refreshCandles)"));
const context = block.indexOf("await this.writeMarketContexts(now);");
const oneMinute = block.indexOf("await this.writeCoreScalpCandles(now);");
const fiveMinute = block.indexOf("await this.writeCandleSnapshots(now);");
assert.ok(context >= 0 && oneMinute > context && fiveMinute > oneMinute, "context/books, 1m and 5m refreshes must run serially in that order");
assert.ok(!block.includes("background.push(this.writeMarketContexts(now))"), "context must not overlap candle requests");
assert.ok(!block.includes("background.push(this.writeCoreScalpCandles(now))"), "1m refresh must not run as a parallel background task");
assert.ok(!block.includes("background.push(this.writeCandleSnapshots(now))"), "5m refresh must not run as a parallel background task");
assert.ok(block.includes("hyperliquidInfoBackoffUntil"), "a shared Hyperliquid 429 cooldown must gate subsequent candle requests");
console.log("PASS: 1m and 5m Hyperliquid candle refreshes retain their cadence but no longer overlap.");
