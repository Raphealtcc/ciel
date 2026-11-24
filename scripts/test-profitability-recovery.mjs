import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { shouldSuppressRecentPaperReentry } from "../src/paper-reentry.js";

const now = 1_800_000_000_000;
const prior = {
  signalId: "prior-stop",
  symbol: "ETH",
  side: "SHORT",
  strategy: "LIMIT_REACH_RANGE_REVERSAL",
  entryPrice: 1691.7,
  stopPct: 0.157,
  status: "CLOSED",
  closeReason: "EMERGENCY_STOP_LOSS",
  netPnlMon: -7.6,
  closedAtMs: now - 60_000,
};

const candidate = { symbol: "ETH", side: "SHORT", strategy: "LIMIT_REACH_RANGE_REVERSAL", entry: 1691.7 };
const blocked = shouldSuppressRecentPaperReentry({ trades: [prior], candidate, now });
assert.equal(blocked.suppress, true);
assert.equal(blocked.reason, "PAPER_RECENT_LOSING_STOP_REENTRY_COOLDOWN");
assert.equal(blocked.rearmPct, 0.35);

const rearmed = shouldSuppressRecentPaperReentry({
  trades: [prior],
  candidate: { ...candidate, entry: 1691.7 * 1.004 },
  now,
});
assert.equal(rearmed.suppress, false);
assert.equal(rearmed.reason, "PAPER_SETUP_PRICE_REARMED");

assert.equal(shouldSuppressRecentPaperReentry({
  trades: [prior],
  candidate: { ...candidate, strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM" },
  now,
}).suppress, false, "a different strategy must not be blocked");

assert.equal(shouldSuppressRecentPaperReentry({
  trades: [prior],
  candidate: { ...candidate, side: "LONG" },
  now,
}).suppress, false, "the opposite-side setup is independently evaluated");

assert.equal(shouldSuppressRecentPaperReentry({
  trades: [{ ...prior, closeReason: "PROFIT_LOCKED_TRAILING_STOP", netPnlMon: 3 }],
  candidate,
  now,
}).suppress, false, "profitable exits must not trigger a loss cooldown");

assert.equal(shouldSuppressRecentPaperReentry({
  trades: [prior],
  candidate,
  now: now + 11 * 60_000,
}).suppress, false, "the cooldown expires after ten minutes");

assert.equal(shouldSuppressRecentPaperReentry({
  trades: [prior],
  candidate: { ...candidate, entry: 1691.7 * 1.001 },
  now: now - 20 * 60_000,
}).suppress, false, "future timestamps are not treated as a recent prior close");

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes('import { shouldSuppressRecentPaperReentry } from "../src/paper-reentry.js"'));
assert.ok(source.includes("PAPER_REENTRY_COOLDOWN"));
assert.ok(source.includes("reentryCooldown.suppress"));
assert.ok(source.includes("SUPPLEMENTAL_PAPER_PULLBACK_SHADOW_ONLY_AFTER_NEGATIVE_LEDGER"));
assert.ok(source.includes('if (!isBreakout) continue;'));
console.log("PASS: paper re-entry suppression is loss-only, per symbol/side/strategy, re-armable by price displacement, and independent of KV.");
