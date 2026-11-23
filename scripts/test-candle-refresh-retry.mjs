import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes("/* CIEL_CANDLE_REFRESH_RETRY_V1 */"), "retry marker must exist");

const methodStart = source.indexOf("async writeCandleSnapshots(now) {");
const methodEnd = source.indexOf("async hydrateHistoryFromD1(now)", methodStart);
assert.ok(methodStart >= 0 && methodEnd > methodStart, "bounded candle writer must exist");
const method = source.slice(methodStart, methodEnd);
assert.ok(method.includes("const requiredCoreTrendCount ="), "required core market count must be tracked");
assert.ok(method.includes("now - latestClosed.closeAt <= 6 * 60 * 1e3"), "stale 5m candles must not count as refreshed");
assert.ok(method.includes("return { updatedCount: coreTrendUpdatedCount, requiredCount: requiredCoreTrendCount }"), "writer must return fresh coverage");

const refreshStart = source.indexOf("const refreshCandles = now - this.lastCandleSnapshotAt");
const refreshEnd = source.indexOf("await Promise.all(background);", refreshStart);
assert.ok(refreshStart >= 0 && refreshEnd > refreshStart, "sample refresh block must exist");
const refresh = source.slice(refreshStart, refreshEnd);
assert.ok(refresh.includes("const candleRefresh = await this.writeCandleSnapshots(now);"), "refresh result must be checked");
assert.ok(refresh.includes("candleRefresh.updatedCount >= candleRefresh.requiredCount"), "success requires all available core trend markets");
assert.ok(refresh.indexOf("await this.writeCandleSnapshots(now)") < refresh.indexOf('this.lastCandleSnapshotAt = now;'), "success timestamp must be written after refresh completes");
assert.ok(refresh.includes("will retry on next sample cycle"), "incomplete refresh must be retried");
console.log("PASS: stale or failed 5m refreshes do not advance the success timestamp and are retried.");
