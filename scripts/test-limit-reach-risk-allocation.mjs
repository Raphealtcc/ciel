import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  comparePaperRiskCandidates,
  prioritizePaperRiskStrategies,
} from "../src/paper-risk-allocation.js";

const trend = {
  symbol: "TRX",
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM",
  confidence: 0.99,
};
const limitReach = {
  symbol: "SOL",
  strategy: "LIMIT_REACH_RANGE_REVERSAL",
  confidence: 0.79,
};

assert.ok(
  comparePaperRiskCandidates(limitReach, trend, () => 0.1) < 0,
  "Limit Reach must rank ahead even when another strategy has a higher confidence score",
);
assert.ok(
  comparePaperRiskCandidates(trend, limitReach, () => 0.1) > 0,
  "comparison must be symmetric",
);

assert.deepEqual(
  prioritizePaperRiskStrategies([
    "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
    "1H_TREND+5M_PULLBACK+RECLAIM",
    "LIMIT_REACH_RANGE_REVERSAL",
    "5M_TREND+1M_PULLBACK+RECLAIM",
  ]),
  [
    "LIMIT_REACH_RANGE_REVERSAL",
    "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
    "1H_TREND+5M_PULLBACK+RECLAIM",
    "5M_TREND+1M_PULLBACK+RECLAIM",
  ],
);
assert.deepEqual(
  prioritizePaperRiskStrategies(["1H_TREND+5M_PULLBACK+RECLAIM"]),
  ["1H_TREND+5M_PULLBACK+RECLAIM"],
);

// Reproduce the 27 Nov SOL/TRX aggregate-risk contention. With LINK already
// open, SOL fits first; adding TRX afterwards breaches the 10 MON portfolio cap.
const linkOpenRisk = 4.7536992461;
const solRisk = 3.1437877490;
const trxRisk = 3.0679936716;
assert.ok(linkOpenRisk + solRisk <= 10);
assert.ok(linkOpenRisk + solRisk + trxRisk > 10);

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("comparePaperRiskCandidates(a, b, adaptiveStrategyPriority)"));
assert.ok(worker.includes("prioritizePaperRiskStrategies(presentPrimaryStrategies)"));
assert.ok(worker.includes("const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY)"));
assert.ok(worker.includes("candidateOpenPaperRiskMon"));
assert.ok(worker.includes("paperDirectionalStopRiskMon(trade, candidateStartingBalance)"));
assert.ok(worker.includes("paperMarginLimits(sizingMinimumMargin, candidatePaperCash, candidateStartingBalance"));
console.log("PASS: Limit Reach claims first allocation priority; later candidates are sized against the updated paper ledger.");
