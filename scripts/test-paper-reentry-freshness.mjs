import assert from "node:assert/strict";
import { shouldSuppressRecentPaperReentry } from "../src/paper-reentry.js";

const now = 1_800_000_000_000;
const trades = [{
  status: "CLOSED",
  symbol: "TRX",
  side: "LONG",
  strategy: "LIMIT_REACH_RANGE_REVERSAL",
  closeReason: "EMERGENCY_STOP_LOSS",
  netPnlMon: -0.2,
  closedAtMs: now - 60_000,
  entryPrice: 0.2971,
  stopPct: 0.2,
}];

const recentConfirmed = shouldSuppressRecentPaperReentry({
  trades,
  candidate: {
    symbol: "TRX",
    side: "LONG",
    strategy: "LIMIT_REACH_RANGE_REVERSAL",
    entry: 0.2971,
    rejectionAtMs: now - 90_000,
    edgeRejectionConfirmed: true,
  },
  now,
});
assert.equal(recentConfirmed.suppress, false);
assert.equal(recentConfirmed.reason, "PAPER_LIMIT_REACH_RECENT_CONFIRMED_REJECTION");

const staleConfirmed = shouldSuppressRecentPaperReentry({
  trades,
  candidate: {
    symbol: "TRX",
    side: "LONG",
    strategy: "LIMIT_REACH_RANGE_REVERSAL",
    entry: 0.2971,
    rejectionAtMs: now - 6 * 60_000,
    edgeRejectionConfirmed: true,
  },
  now,
});
assert.equal(staleConfirmed.suppress, true);

const unconfirmed = shouldSuppressRecentPaperReentry({
  trades,
  candidate: {
    symbol: "TRX",
    side: "LONG",
    strategy: "LIMIT_REACH_RANGE_REVERSAL",
    entry: 0.2971,
    rejectionAtMs: now - 30_000,
    edgeRejectionConfirmed: false,
  },
  now,
});
assert.equal(unconfirmed.suppress, true);

const otherStrategy = shouldSuppressRecentPaperReentry({
  trades,
  candidate: {
    symbol: "TRX",
    side: "LONG",
    strategy: "TREND_HOLD",
    entry: 0.2971,
    rejectionAtMs: now - 30_000,
    edgeRejectionConfirmed: true,
  },
  now,
});
assert.equal(otherStrategy.suppress, true);
console.log("PASS: fresh confirmed Limit Reach rejection bypasses the stale post-exit cooldown; stale, unconfirmed and unrelated strategies remain protected.");
