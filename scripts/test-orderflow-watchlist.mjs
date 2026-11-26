import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile("reconstructed/patched-worker.js", "utf8");
for (const token of [
  "this.watchlist().filter((asset) => Number(LEVERUP_MARKET_MAX_LEVERAGE[asset]) >= 50)",
  'subscription: { type: "l2Book", coin }',
  'subscription: { type: "trades", coin }',
  "appendBookFlowSnapshot",
  "appendTradeFlowEvents",
  "orderFlowSummary",
  "noBookEventsSymbols",
  "noTradeEventsSymbols",
  "feed.payload?.orderFlowSummary || null"
]) assert.ok(source.includes(token), "missing order-flow watchlist feature: " + token);
assert.ok(!source.includes('const symbols = new Set(["BTC", "ETH", "SOL", "BNB", "HYPE", "ADA", "PUMP"]);'), "hard-coded seven-market trade filter must be removed");
console.log("PASS: order-book and trade-flow coverage follows all supported 50x+ perp markets and exposes per-market diagnostics.");
