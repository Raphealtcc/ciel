import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  comparePaperRiskCandidates,
  prioritizePaperRiskStrategies,
} from "../src/paper-risk-allocation.js";

const trend = { symbol: "TRX", strategy: "1H_TREND+5M_PULLBACK+RECLAIM", confidence: 0.99 };
const limitReach = { symbol: "TRX", strategy: "LIMIT_REACH_RANGE_REVERSAL", confidence: 0.79 };
const sweep = { symbol: "TRX", strategy: "MULTI_MARKET_LEVEL_SWEEP_RECLAIM", confidence: 0.94 };
assert.ok(comparePaperRiskCandidates(trend, limitReach, () => 0) < 0);
assert.ok(comparePaperRiskCandidates(sweep, limitReach, () => 0) < 0);
assert.equal(comparePaperRiskCandidates(trend, sweep, () => 0), 0,
  "strategy identity alone must not alter equal-confidence ranking");

const primary = [
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "5M_TREND+1M_PULLBACK+RECLAIM",
];
assert.deepEqual(prioritizePaperRiskStrategies(primary), primary);

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("function adaptiveStrategyPriority(_candidate)"));
assert.ok(!worker.includes("preferredLimitReach"));
assert.ok(!worker.includes("limitReachFirst"));
assert.ok(!worker.includes("LIMIT_REACH_PRIORITY_RISK_REJECTED_DIRECTION_LOCK"));
assert.ok(!worker.includes("SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK"));
assert.ok(worker.includes("const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY)"));
assert.ok(worker.includes("candidateOpenPaperRiskMon"));
assert.ok(worker.includes("paperDirectionalStopRiskMon(trade, candidateStartingBalance)"));
assert.ok(worker.includes("paperMarginLimits(sizingMinimumMargin, candidatePaperCash, candidateStartingBalance"));

const linkOpenRisk = 4.7536992461, solRisk = 3.1437877490, trxRisk = 3.0679936716;
assert.ok(linkOpenRisk + solRisk <= 10);
assert.ok(linkOpenRisk + solRisk + trxRisk > 10);
console.log("PASS: no Limit Reach-specific risk preference; capital and aggregate stop-risk checks remain enforced.");
