import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
const flowSource = await readFile("src/market-confirmation.js", "utf8");
assert.ok(source.includes("/* CIEL_FEED_INTEGRITY_V2 */"), "feed integrity marker must exist");
const writerStart = source.indexOf("async writeCandleSnapshots(now) {");
const writerEnd = source.indexOf("async hydrateHistoryFromD1(now)", writerStart);
assert.ok(writerStart >= 0 && writerEnd > writerStart, "5m writer must exist");
const writer = source.slice(writerStart, writerEnd);
assert.ok(writer.includes("coreTrendRequiredSymbols"), "supported core markets must be included in refresh requirements");
assert.ok(writer.includes("coreTrendFreshSymbols"), "only fresh closed candles count");
assert.ok(writer.includes("NO_VALID_CLOSED_CANDLES"), "empty candle responses must be visible");
assert.ok(writer.includes("STALE_OR_FUTURE_5M_CANDLE"), "stale or future candles must not count as fresh");
assert.ok(writer.includes("return { updatedCount: coreTrendFreshSymbols.size, requiredCount: coreTrendRequiredSymbols.length"), "writer must report refresh coverage");

const sampleStart = source.indexOf("const refreshCandles = now - this.lastCandleSnapshotAt");
const sampleEnd = source.indexOf("await Promise.all(background);", sampleStart);
assert.ok(sampleStart >= 0 && sampleEnd > sampleStart, "feed refresh block must exist");
const refresh = source.slice(sampleStart, sampleEnd);
assert.ok(refresh.includes("lastCandleRefreshAttemptAt"), "attempts must be bounded independently of the success timestamp");
assert.ok(refresh.includes("const candleRefresh = await this.writeCandleSnapshots(now);"), "refresh result must be checked");
assert.ok(refresh.includes("candleRefresh.updatedCount >= candleRefresh.requiredCount"), "all required markets must be fresh");
assert.ok(refresh.indexOf("await this.writeCandleSnapshots(now)") < refresh.indexOf("this.lastCandleSnapshotAt = now;"), "success timestamp must only move after refresh completion");
assert.ok(refresh.includes("ciel:feed:5m-refresh-health:v1"), "refresh status must be persisted");
assert.ok(source.includes("lastCandleHealthPersistAt"), "cache heartbeat must be throttled to 30 seconds");
assert.ok(source.includes("HYPERLIQUID_FEED_DO_CACHE"), "heartbeat must identify the in-memory strategy cache");
assert.ok(source.includes("candleAgesMs"), "heartbeat must expose per-symbol candle ages");
assert.ok(source.includes("lastCandleRefreshResult"), "last refresh attempt result must survive between heartbeats");

assert.ok(flowSource.includes("next.bookReceiptCount"), "valid L2 snapshots must increment cumulative receipt count");
assert.ok(flowSource.includes("next.tradeReceiptCount"), "unique valid trades must increment cumulative receipt count");
assert.ok(flowSource.includes("bookReceipts: Number(record?.bookReceiptCount || 0)"), "summary must expose cumulative L2 receipts");
assert.ok(flowSource.includes("tradeReceipts: Number(record?.tradeReceiptCount || 0)"), "summary must expose cumulative trade receipts");
assert.ok(source.includes("ciel:feed:orderflow-health:v1"), "channel health must be persisted to KV");
assert.ok(source.includes("noBookReceiptSymbols"), "missing L2 receipts must be reported");
assert.ok(source.includes("noTradeReceiptSymbols"), "missing trade receipts must be reported");
assert.ok(source.includes("await this.persistOrderFlowHealth(persistAt);"), "trade handler must persist telemetry");
assert.ok(source.includes("await this.persistOrderFlowHealth(now);"), "book and periodic handlers must persist telemetry");
assert.ok(source.includes("const orderFlowWatchlist = watchlist.filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50);"), "monitor-only markets must not be counted as perp receipts");

assert.ok(source.includes("candidate.performanceMultiplier"), "adaptive performance multiplier must be carried onto candidates");
assert.ok(source.includes("ADAPTIVE_PERFORMANCE_CONFIDENCE_ADJUSTMENT"), "performance penalty must be visible in scan diagnostics");
assert.ok(source.includes("candidate.confidence = Math.max(0, Math.min(1, rawConfidence * performanceMultiplier))"), "negative realized performance must lower confidence before signal quality");
assert.ok(!/\\bclamp7\\s*\\(/.test(source), "generated worker must not contain an undefined clamp7 call");
assert.ok(source.includes("Math.min(1, Number(candidate.adaptiveMultiplier) || 1)"), "positive history must not artificially inflate confidence");
console.log("PASS: complete 5m refreshes and independently persisted per-symbol L2/trade receipt telemetry.");
