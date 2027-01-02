import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const source = await readFile("production/ciel2.worker.js", "utf8");
const paperManagerStart = source.indexOf("async function managePaperTrades(");
const paperManagerEnd = source.indexOf("\\n__name(managePaperTrades", paperManagerStart);
assert.ok(paperManagerStart >= 0 && paperManagerEnd > paperManagerStart, "paper position manager must exist");
const paperManager = source.slice(paperManagerStart, paperManagerEnd);
assert.ok(paperManager.includes("await storage.put(accountKey, state);"),
  "paper management must persist changes to the account key it read");
assert.ok(!paperManager.includes("storage.put(USDC_PAPER_ACCOUNT_KEY, state)"),
  "MON management must not write into the USDC account or leave the MON account stale");
assert.ok(paperManager.includes("if (closed.length > 0 && env) {"),
  "paper close Telegram notifications must require an actual closed trade");
assert.ok(!paperManager.includes("Position review window extended because"),
  "review extensions must not be appended to close notifications");
const start = source.indexOf("function freshMonPaperState(");
const end = source.indexOf("\nfunction paperCollateralUsdForLeverage(", start);
assert.ok(start >= 0 && end > start, "MON ledger helpers must remain in the production worker");

const context = vm.createContext({
  MON_PAPER_ACCOUNT_KEY: "ciel:paper:account:mon:v1",
  MON_PAPER_STARTING_BALANCE_MON: 400,
  MON_PAPER_MARGIN_PER_TRADE_MON: 100,
  MON_PAPER_LEVERAGE: 50,
  LEVERUP_MARKET_MAX_LEVERAGE: { BTC: 50, ETH: 50, SOL: 50, MON: 25 },
  paperDirectionalStopRiskPct: ({ side, entryPrice, stopPrice }) =>
    side === "LONG" ? (entryPrice - stopPrice) / entryPrice * 100 : (stopPrice - entryPrice) / entryPrice * 100,
  paperDirectionalStopRiskMon: trade =>
    Number(trade.marginMon) * Number(trade.leverage) * Number(trade.stopRiskPct ?? trade.stopPct) / 100,
  paperTradeRiskLimitPct: () => 5,
  resolveAdaptivePositionProfile2: () => "STRUCTURE",
  crypto: webcrypto,
  __name: fn => fn,
  __name2: fn => fn,
});
const exported = source.slice(start, end) +
  "\nglobalThis.freshMonPaperState = freshMonPaperState;" +
  "\nglobalThis.ensureMonPaperState = ensureMonPaperState;" +
  "\nglobalThis.monPaperLeverageForRisk = monPaperLeverageForRisk;" +
  "\nglobalThis.openMonPaperTrade = openMonPaperTrade;";
vm.runInContext(exported, context);

class MemoryStorage {
  constructor(value) { this.values = new Map(value ? [["ciel:paper:account:mon:v1", value]] : []); }
  async get(key) { return this.values.get(key) ?? null; }
  async put(key, value) { this.values.set(key, structuredClone(value)); }
  async transaction(fn) { return fn(); }
}

const fresh = context.freshMonPaperState(1_000);
assert.equal(fresh.startingBalanceMon, 400);
assert.equal(fresh.availableBalanceMon, 400);
assert.equal(fresh.currency, "MON");

const upgradedStorage = new MemoryStorage({
  version: 1, currency: "MON", startingBalanceMon: 100, availableBalanceMon: 65,
  realizedPnlMon: -35, trades: [], createdAtMs: 1, updatedAtMs: 1,
});
const upgraded = await context.ensureMonPaperState(upgradedStorage, 2_000);
assert.equal(upgraded.startingBalanceMon, 400, "existing MON ledger gets a one-time top-up to 400");
assert.equal(upgraded.availableBalanceMon, 365, "top-up preserves prior realised P&L");
assert.equal(upgraded.realizedPnlMon, -35);

const storage = new MemoryStorage();
const common = {
  side: "LONG", entryPrice: 100, targetPrice: 105,
  monUsdPrice: 0.02, stopPct: 0.2, targetPct: 5,
  strategy: "MULTIDAY_TREND_FOLLOWING", mode: "TREND_HOLD",
  holdMinutes: 10080, confidence: 0.85, now: 10_000,
};
const btc = await context.openMonPaperTrade(storage, {
  ...common, signalId: "btc-one", symbol: "BTC", stopPrice: 99.8,
});
assert.equal(btc.opened, true);
assert.equal(btc.trade.currency, "MON");
assert.equal(btc.trade.marginMon, 100, "each new MON paper position reserves exactly 100 MON");
assert.equal(btc.trade.leverage, 50);
assert.equal(btc.availableBalanceMon, 300);

const mon = await context.openMonPaperTrade(storage, {
  ...common, signalId: "mon-one", symbol: "MON", stopPrice: 99.8,
});
assert.equal(mon.opened, true);
assert.equal(mon.trade.marginMon, 100);
assert.equal(mon.trade.leverage, 25, "MON respects its own 25x market maximum");
assert.equal(mon.availableBalanceMon, 200);

const widerStop = await context.openMonPaperTrade(storage, {
  ...common, signalId: "eth-wide-stop", symbol: "ETH",
  entryPrice: 100, stopPrice: 98, targetPrice: 106, stopPct: 2, targetPct: 6,
  now: 10_001,
});
assert.equal(widerStop.opened, true);
assert.equal(widerStop.trade.marginMon, 100);
assert.equal(widerStop.trade.leverage, 10,
  "leverage reduces so a wider structural stop fits the per-trade risk budget");
assert.ok(widerStop.trade.marginMon * widerStop.trade.leverage * widerStop.trade.stopRiskPct / 100 <= 20 + 1e-9);
assert.ok(source.includes("const paperLedgerTrades = [...(paperState?.trades || []), ...(usdcPaperState?.trades || []), ...(monPaperState?.trades || [])]"),
  "adaptive learning must include the legacy and MON histories without combining their balances");
assert.ok(source.includes('MON_PAPER_STARTING_BALANCE_MON = 400'));
assert.ok(source.includes('MON_PAPER_MARGIN_PER_TRADE_MON = 100'));

const duplicateSymbol = await context.openMonPaperTrade(storage, {
  ...common, signalId: "btc-two", symbol: "BTC", stopPrice: 99.8,
});
assert.equal(duplicateSymbol.opened, false);
assert.equal(duplicateSymbol.reason, "MON_PAPER_POSITION_ALREADY_OPEN");

const limitReach = await context.openMonPaperTrade(storage, {
  ...common, signalId: "limit-reach", symbol: "SOL", strategy: "LIMIT_REACH_RANGE_REVERSAL",
  stopPrice: 99.8, now: 10_002,
});
assert.equal(limitReach.opened, true, "the rollback-era MON paper opener must not retain the later Limit Reach suspension");
assert.equal(limitReach.trade.strategy, "LIMIT_REACH_RANGE_REVERSAL");
assert.equal(limitReach.trade.marginMon, 100);
assert.equal(limitReach.trade.leverage, 50);
assert.equal(limitReach.trade.currency, "MON");

console.log("PASS: MON paper starts at 400, reserves 100 per position, respects risk-based leverage and market caps, and supports the restored Limit Reach path.");
