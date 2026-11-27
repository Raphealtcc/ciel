import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
const marker = "/* CIEL_FEED_INTEGRITY_V2 */";
let source = await readFile(file, "utf8");
if (source.includes(marker)) {
  console.log("Feed integrity recovery is already applied.");
  process.exit(0);
}

function once(input, before, after, label) {
  const count = input.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  return input.replace(before, after);
}

const writerStart = source.indexOf("async writeCandleSnapshots(now) {");
const writerEnd = source.indexOf("async hydrateHistoryFromD1(now)", writerStart);
if (writerStart < 0 || writerEnd <= writerStart) throw new Error("Could not locate writeCandleSnapshots.");
let writer = source.slice(writerStart, writerEnd);
writer = once(writer, "    let coreTrendUpdated = false;", '    const coreTrendRequiredSymbols = ["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"].filter((symbol) => symbols.includes(symbol) && Number(this.latest[symbol]) > 0);\n    const coreTrendFreshSymbols = new Set();\n    const coreTrendFailures = new Map();\n    let coreTrendUpdated = false;', "track required core markets");
writer = once(writer, "    if (now < backoffUntil) return;", '    if (now < backoffUntil) return { updatedCount: 0, requiredCount: coreTrendRequiredSymbols.length, freshSymbols: [], staleSymbols: coreTrendRequiredSymbols.slice(), failures: coreTrendRequiredSymbols.map((symbol) => ({ symbol, reason: "HYPERLIQUID_INFO_BACKOFF" })), backoffUntil };', "report shared INFO backoff");
writer = once(writer, "          if (!valid.length) return;", '          if (!valid.length) { if (coreTrendRequiredSymbols.includes(symbol)) coreTrendFailures.set(symbol, "NO_VALID_CLOSED_CANDLES"); return; }', "report empty candle response");
writer = once(writer, "          if (!latestClosed) return;", '          if (!latestClosed) { if (coreTrendRequiredSymbols.includes(symbol)) coreTrendFailures.set(symbol, "NO_CLOSED_5M_CANDLE"); return; }', "report absent closed candle");
writer = once(writer, '            this.coreTrendCandles[symbol] = [...merged.values()].sort((left, right) => left.open_ts_ms - right.open_ts_ms).slice(-300);\n            coreTrendUpdated = true;', '            this.coreTrendCandles[symbol] = [...merged.values()].sort((left, right) => left.open_ts_ms - right.open_ts_ms).slice(-300);\n            coreTrendUpdated = true;\n            const newestCoreCandle = this.coreTrendCandles[symbol].at(-1);\n            const newestCloseAt = Number(newestCoreCandle?.close_ts_ms || 0);\n            const candleAgeMs = now - newestCloseAt;\n            if (newestCloseAt > 0 && candleAgeMs >= 0 && candleAgeMs <= 6 * 60e3) coreTrendFreshSymbols.add(symbol);\n            else coreTrendFailures.set(symbol, "STALE_OR_FUTURE_5M_CANDLE");', "count only fresh closed 5m candles");
writer = once(writer, '        } catch (error) {\n          console.error("REST candle snapshot failed for " + symbol + ": " + String(error).slice(0, 180));', '        } catch (error) {\n          if (coreTrendRequiredSymbols.includes(symbol)) coreTrendFailures.set(symbol, String(error?.message || error).slice(0, 160));\n          console.error("REST candle snapshot failed for " + symbol + ": " + String(error).slice(0, 180));', "retain per-market request errors");
writer = once(writer, '    if (coreTrendUpdated) await this.state.storage.put("coreTrendCandles", this.coreTrendCandles).catch((error) => console.error("Core trend candle state persistence failed: " + String(error).slice(0,160)));\n  }', '    if (coreTrendUpdated) await this.state.storage.put("coreTrendCandles", this.coreTrendCandles).catch((error) => console.error("Core trend candle state persistence failed: " + String(error).slice(0, 160)));\n    const staleSymbols = coreTrendRequiredSymbols.filter((symbol) => !coreTrendFreshSymbols.has(symbol));\n    const failures = staleSymbols.map((symbol) => ({ symbol, reason: coreTrendFailures.get(symbol) || "NO_FRESH_5M_CANDLE" }));\n    return { updatedCount: coreTrendFreshSymbols.size, requiredCount: coreTrendRequiredSymbols.length, freshSymbols: [...coreTrendFreshSymbols], staleSymbols, failures, backoffUntil: Number(await this.state.storage.get("hyperliquidInfoBackoffUntil") || 0) };\n  }', "return explicit 5m refresh coverage");
source = source.slice(0, writerStart) + writer + source.slice(writerEnd);

const refreshBefore = ["        if (refreshCandles) {","          this.lastCandleSnapshotAt = now;",'          await this.state.storage.put("lastCandleSnapshotAt", now);',"          await this.writeCandleSnapshots(now);","        }"].join("\n");
const refreshAfter = ["        if (refreshCandles) {",'          const lastAttemptAt = Number(await this.state.storage.get("lastCandleRefreshAttemptAt") || 0);',"          if (now - lastAttemptAt >= 60e3) {",'            await this.state.storage.put("lastCandleRefreshAttemptAt", now);',"            const candleRefresh = await this.writeCandleSnapshots(now);","            const complete = Boolean(candleRefresh && candleRefresh.requiredCount > 0 && candleRefresh.updatedCount >= candleRefresh.requiredCount);",'            const refreshHealth = { at: now, complete, ...candleRefresh };','            await this.state.storage.put("lastCandleRefreshResult", refreshHealth).catch(() => void 0);\n            await this.env.CIEL_STATE.put("ciel:feed:5m-refresh-health:v1", JSON.stringify(refreshHealth), { expirationTtl: 86400 }).catch(() => void 0);',"            if (complete) {","              this.lastCandleSnapshotAt = now;",'              await this.state.storage.put("lastCandleSnapshotAt", now);',"            } else {",'              console.warn("CIEL 5m candle refresh incomplete; success timestamp held and retry remains scheduled: " + JSON.stringify(refreshHealth));',"            }","          }","        }"].join("\n");
source = once(source, refreshBefore, refreshAfter, "hold 5m success timestamp until all symbols refresh");

source = once(
  source,
  "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;",
  "    const currentCandleSlot = Math.floor(now / (5 * 60 * 1e3));\n    const lastSuccessfulCandleSlot = this.lastCandleSnapshotAt > 0 ? Math.floor(this.lastCandleSnapshotAt / (5 * 60 * 1e3)) : -1;\n    const refreshCandles = currentCandleSlot > lastSuccessfulCandleSlot;",
  "align 5m refresh to completed candle boundaries without resetting the six-hour pattern baseline"
);

const flowFile = "src/market-confirmation.js";
let flowSource = await readFile(flowFile, "utf8");
flowSource = once(flowSource,
  ["  next.lastBookAt = Number(snapshot?.ts_ms) || now;", "  next.bookEvents = pruneEvents(next.bookEvents, now - 60000, 240);"].join("\n"),
  ["  next.lastBookAt = Number(snapshot?.ts_ms) || now;", "  next.bookReceiptCount = Math.max(0, Number(next.bookReceiptCount) || 0) + 1;", "  next.bookEvents = pruneEvents(next.bookEvents, now - 60000, 240);"].join("\n"),
  "count accepted book receipts");
flowSource = once(flowSource,
  ["    seen.add(key);", "    const notional = price * size;"].join("\n"),
  ["    seen.add(key);", "    next.tradeReceiptCount = Math.max(0, Number(next.tradeReceiptCount) || 0) + 1;", "    const notional = price * size;"].join("\n"),
  "count unique accepted trade receipts");
flowSource = once(flowSource,
  ["    asOf: lastBookAt || null,", "    bookEvents: book.length,"].join("\n"),
  ["    asOf: lastBookAt || null,", "    lastBookAt: lastBookAt || null,", "    lastTradeAt: Number(record?.lastTradeAt || 0) || null,", "    bookAgeMs: lastBookAt ? now - lastBookAt : null,", "    tradeAgeMs: Number(record?.lastTradeAt || 0) ? now - Number(record.lastTradeAt) : null,", "    bookReceipts: Number(record?.bookReceiptCount || 0),", "    tradeReceipts: Number(record?.tradeReceiptCount || 0),", "    bookEvents: book.length,"].join("\n"),
  "publish per-symbol event freshness");
const healthMethod = [
"  async persistOrderFlowHealth(now = Date.now()) {",
"    if (now - Number(this.orderFlowHealthLastPersistAt || 0) < 10e3) return;",
"    this.orderFlowHealthLastPersistAt = now;",
"    const symbols = this.watchlist().filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50);",
"    const bySymbol = {};",
"    for (const symbol of symbols) {",
"      const record = this.orderFlow[symbol] || {};",
"      const flow = summarizePersistentOrderFlow(record, now);",
"      bySymbol[symbol] = { ...flow, bookReceipts: Number(record.bookReceiptCount || 0), tradeReceipts: Number(record.tradeReceiptCount || 0), lastBookAt: Number(record.lastBookAt || 0) || null, lastTradeAt: Number(record.lastTradeAt || 0) || null, bookAgeMs: record.lastBookAt ? now - Number(record.lastBookAt) : null, tradeAgeMs: record.lastTradeAt ? now - Number(record.lastTradeAt) : null };",
"    }",
"    const rows = Object.entries(bySymbol).map(([symbol, flow]) => ({ symbol, ...flow }));",
"    const snapshot = { at: now, connected: this.connected === true, lastOpenAt: this.lastOpenAt || null, lastMessageAt: this.lastMessageAt || null, monitoredSymbols: symbols.length, freshSymbols: rows.filter((flow) => ![\"STALE\", \"UNAVAILABLE\"].includes(flow.status)).length, persistentSymbols: rows.filter((flow) => flow.status === \"PERSISTENT\").length, staleSymbols: rows.filter((flow) => [\"STALE\", \"UNAVAILABLE\"].includes(flow.status)).map((flow) => flow.symbol), noBookReceiptSymbols: rows.filter((flow) => flow.bookReceipts === 0).map((flow) => flow.symbol), noTradeReceiptSymbols: rows.filter((flow) => flow.tradeReceipts === 0).map((flow) => flow.symbol), noRecentBookEventSymbols: rows.filter((flow) => flow.bookEvents === 0).map((flow) => flow.symbol), noRecentTradeEventSymbols: rows.filter((flow) => flow.tradeCount === 0).map((flow) => flow.symbol), bySymbol };",
'    await this.env.CIEL_STATE.put("ciel:feed:orderflow-health:v1", JSON.stringify(snapshot), { expirationTtl: 86400 }).catch((error) => console.error("Order-flow health KV write failed: " + String(error).slice(0, 160)));',
"  }"
].join("\n") + "\n";
source = once(source, "  async onSocketMessage(raw) {", healthMethod + "  async onSocketMessage(raw) {", "add independent order-flow health record");
source = once(source, '        await this.state.storage.put("orderFlow", this.orderFlow).catch(() => void 0);\n      }\n      return;\n    }\n    if (packet.channel === "candle")', '        await this.state.storage.put("orderFlow", this.orderFlow).catch(() => void 0);\n        await this.persistOrderFlowHealth(persistAt);\n      }\n      return;\n    }\n    if (packet.channel === "candle")', "persist trade-channel receipt health");
source = once(source, '          await this.state.storage.put("orderFlow", this.orderFlow).catch(() => void 0);\n        }\n      }\n      this.bookLastWrite[symbol] = now;', '          await this.state.storage.put("orderFlow", this.orderFlow).catch(() => void 0);\n          await this.persistOrderFlowHealth(now);\n        }\n      }\n      this.bookLastWrite[symbol] = now;', "persist L2-channel receipt health");
const periodicHealthAnchor = "    await this.writeHistory(rows, alerts, now);\n    await this.persistOrderFlowHealth(now);";
if (!source.includes(periodicHealthAnchor)) {
  source = once(source, "    await this.writeHistory(rows, alerts, now);\n    const refreshCandles =", periodicHealthAnchor + "\n    const refreshCandles =", "persist periodic feed health");
}
source = once(source, "    const orderFlowBySymbol = {};\n    for (const symbol of watchlist.filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50)) {", "    const orderFlowBySymbol = {};\n    const orderFlowWatchlist = watchlist.filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50);\n    for (const symbol of orderFlowWatchlist) {", "name the already-filtered perp watchlist");
source = once(source, '      orderFlowBySymbol[symbol] = { status: flow.status, bookEvents: Number(flow.bookEvents || 0), tradeCount: Number(flow.tradeCount || 0), asOf: flow.asOf || null };', '      orderFlowBySymbol[symbol] = { status: flow.status, bookEvents: Number(flow.bookEvents || 0), tradeCount: Number(flow.tradeCount || 0), bookReceipts: Number(flow.bookReceipts || 0), tradeReceipts: Number(flow.tradeReceipts || 0), lastBookAt: flow.lastBookAt || null, lastTradeAt: flow.lastTradeAt || null, bookAgeMs: flow.bookAgeMs ?? null, tradeAgeMs: flow.tradeAgeMs ?? null, asOf: flow.asOf || null };', "add receipts to snapshot");
source = once(source, "orderFlowSummary = { monitoredSymbols: watchlist.filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50).length,", "orderFlowSummary = { monitoredSymbols: orderFlowWatchlist.length,", "perpetual market count");
source = once(source, 'noBookEventsSymbols: Object.keys(orderFlowBySymbol).filter((symbol) => orderFlowBySymbol[symbol].bookEvents === 0)', 'noBookEventsSymbols: Object.keys(orderFlowBySymbol).filter((symbol) => orderFlowBySymbol[symbol].bookReceipts === 0)', "show missing L2 subscriptions even when rolling windows are empty");
source = once(source, 'noTradeEventsSymbols: Object.keys(orderFlowBySymbol).filter((symbol) => orderFlowBySymbol[symbol].tradeCount === 0)', 'noTradeEventsSymbols: Object.keys(orderFlowBySymbol).filter((symbol) => orderFlowBySymbol[symbol].tradeReceipts === 0)', "show missing trade subscriptions even when rolling windows are empty");
const cacheHealthHeartbeat = [
  "    if (now - Number(this.lastCandleHealthPersistAt || 0) >= 30e3) {",
  "      this.lastCandleHealthPersistAt = now;",
  "      const coreTrendHealthSymbols = [\"BTC\",\"ETH\",\"SOL\",\"BNB\",\"HYPE\",\"XRP\",\"ONDO\",\"KPEPE\",\"TRX\",\"AAVE\",\"ADA\",\"DOGE\",\"LINK\",\"PUMP\",\"SEI\",\"SUI\",\"UNI\",\"VIRTUAL\"].filter((symbol) => Number(this.latest[symbol]) > 0);",
  "      const candleAgesMs = {};",
  "      const freshSymbols = [];",
  "      for (const symbol of coreTrendHealthSymbols) {",
  "        const rows = Array.isArray(this.coreTrendCandles[symbol]) ? this.coreTrendCandles[symbol] : [];",
  "        const latest = rows[rows.length - 1];",
  "        const ageMs = latest ? now - Number(latest.close_ts_ms || 0) : null;",
  "        candleAgesMs[symbol] = ageMs;",
  "        if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 6 * 60e3) freshSymbols.push(symbol);",
  "      }",
  "      const staleSymbols = coreTrendHealthSymbols.filter((symbol) => !freshSymbols.includes(symbol));",
  "      const lastAttemptAt = Number(await this.state.storage.get(\"lastCandleRefreshAttemptAt\") || 0);",
  "      const lastRefreshResult = await this.state.storage.get(\"lastCandleRefreshResult\").catch(() => null);",
  "      const cacheHealth = { at: now, source: \"HYPERLIQUID_FEED_DO_CACHE\", complete: coreTrendHealthSymbols.length > 0 && staleSymbols.length === 0, updatedCount: freshSymbols.length, requiredCount: coreTrendHealthSymbols.length, freshSymbols, staleSymbols, candleAgesMs, lastAttemptAt: lastAttemptAt || null, lastSuccessAt: Number(this.lastCandleSnapshotAt) || null, lastRefreshResult };",
  "      await this.env.CIEL_STATE.put(\"ciel:feed:5m-refresh-health:v1\", JSON.stringify(cacheHealth), { expirationTtl: 86400 }).catch((error) => console.error(\"5m cache-health KV write failed: \" + String(error).slice(0, 160)));",
  "    }"
].join("\n") + "\n";
const sequentialRefreshMarker = "/* CIEL_SEQUENTIAL_CANDLE_REFRESH_V1 */";
const markerAt = source.indexOf(sequentialRefreshMarker);
const advisorTryAt = source.indexOf("    try {\n      await runAdvisorCycle", markerAt);
if (markerAt < 0 || advisorTryAt < 0) throw new Error("Could not locate advisor cycle after sequential candle refresh");
source = source.slice(0, advisorTryAt) + cacheHealthHeartbeat + source.slice(advisorTryAt);

source = once(
  source,
  '    const signalQuality = evaluateSignalQuality({candidate,forecast:forecastForReview,market:reviewerMarket,eventIntel,strategyStats:strategyShadowStats});',
  '    const rawConfidence = Number(candidate.confidence);\n    const performanceMultiplier = Math.max(0.70, Math.min(1, Number(candidate.adaptiveMultiplier) || 1));\n    candidate.rawConfidence = rawConfidence;\n    candidate.performanceMultiplier = performanceMultiplier;\n    candidate.confidence = Math.max(0, Math.min(1, rawConfidence * performanceMultiplier));\n    if (performanceMultiplier < 0.999) scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "ADAPTIVE_PERFORMANCE_CONFIDENCE_ADJUSTMENT", rawConfidence: Number(rawConfidence.toFixed(4)), adjustedConfidence: Number(candidate.confidence.toFixed(4)), multiplier: Number(performanceMultiplier.toFixed(4)) });\n    const signalQuality = evaluateSignalQuality({ candidate, forecast: forecastForReview, market: reviewerMarket, eventIntel, strategyStats: strategyShadowStats });',
  "apply negative realized-performance multiplier before signal-quality evaluation"
);
source = once(source, 'this.lastError = "Could not subscribe to allMids/BBO: "', 'this.lastError = "Could not subscribe to allMids/L2/trades: "', "correct subscription error description");
source = once(source, 'console.info("Hyperliquid WebSocket connected; subscribed to allMids and BBO.");', 'console.info("Hyperliquid WebSocket connected; subscribed to allMids, L2 books and trades.");', "correct subscription log");

for (const token of ["lastCandleRefreshAttemptAt","ciel:feed:5m-refresh-health:v1","ciel:feed:orderflow-health:v1","bookReceiptCount","tradeReceiptCount","persistOrderFlowHealth"]) {
  if (!source.includes(token)) throw new Error("Missing integrity marker: " + token);
}
source += "\n" + marker + "\n";
await writeFile(flowFile, flowSource);
await writeFile(file, source);
console.log("Applied 5m completion/retry and per-symbol L2/trade receipt integrity checks.");
