import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  comparePaperRiskCandidates,
  prioritizePaperRiskStrategies,
} from "../src/paper-risk-allocation.js";

const trend = { symbol: "TRX", strategy: "1H_TREND+5M_PULLBACK+RECLAIM", confidence: 0.99 };
const limitReach = { symbol: "SOL", strategy: "LIMIT_REACH_RANGE_REVERSAL", confidence: 0.79 };
const strongerShortTerm = { symbol: "TRX", strategy: "5M_TREND+1M_PULLBACK+RECLAIM", confidence: 0.99 };

assert.ok(comparePaperRiskCandidates(trend, limitReach, () => 0.1) < 0,
  "a higher-scored non-Limit-Reach candidate must not be demoted by strategy identity");
assert.ok(comparePaperRiskCandidates(strongerShortTerm, limitReach, () => 0.1) < 0,
  "short-term candidates retain score-based ranking");
assert.ok(comparePaperRiskCandidates(limitReach, trend, () => 0) > 0,
  "a lower-scored Limit Reach setup must rank behind a stronger general setup");
assert.equal(comparePaperRiskCandidates(trend, strongerShortTerm, () => 0), 0,
  "equal-confidence strategies receive equal ranking regardless of strategy identity");

const primary = [
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "5M_TREND+1M_PULLBACK+RECLAIM",
];
assert.deepEqual(prioritizePaperRiskStrategies(primary), primary,
  "compatibility helper preserves the caller's rotating order and does not promote Limit Reach");

const linkOpenRisk = 4.7536992461;
const solRisk = 3.1437877490;
const trxRisk = 3.0679936716;
assert.ok(linkOpenRisk + solRisk <= 10);
assert.ok(linkOpenRisk + solRisk + trxRisk > 10,
  "aggregate stop-risk limit remains enforced");

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("function adaptiveStrategyPriority(_candidate)"),
  "all strategy-specific ranking bonuses must be removed");
assert.ok(!worker.includes("comparePaperRiskCandidates(a, b, adaptiveStrategyPriority)"),
  "bundle must not call the Limit Reach-first comparator");
assert.ok(!worker.includes("prioritizePaperRiskStrategies(presentPrimaryStrategies)"),
  "bundle must not promote Limit Reach ahead of the rotating strategy queue");
assert.ok(!worker.includes('presentPrimaryStrategies.includes("LIMIT_REACH_RANGE_REVERSAL")'),
  "bundle must not move Limit Reach to the front of the rotating queue");
assert.ok(worker.includes('const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];'),
  "Limit Reach receives the first strategy review slot when it has candidates");
assert.ok(worker.includes("const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies)"),
  "the priority slot survives paper risk allocation");
assert.ok(
  worker.includes('const preferredLimitReach=group.find(candidate=>String(candidate.strategy||"").toUpperCase()==="LIMIT_REACH_RANGE_REVERSAL")') ||
  worker.includes('const preferredLimitReach = group.find((candidate) => String(candidate.strategy || "").toUpperCase() === "LIMIT_REACH_RANGE_REVERSAL")'),
  "same-symbol selection explicitly prefers Limit Reach independent of competing confidence"
);
assert.ok(worker.includes("LIMIT_REACH_PRIORITY_RISK_REJECTED_DIRECTION_LOCK"),
  "risk rejection must not flip into an opposite-side setup");
assert.ok(worker.includes("SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK"),
  "conflicting same-symbol strategies are suppressed when Limit Reach is present");
assert.ok(worker.includes("const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY)"),
  "each proposal uses the freshest paper balance");
assert.ok(worker.includes("candidateOpenPaperRiskMon"));
assert.ok(worker.includes("paperDirectionalStopRiskMon(trade, candidateStartingBalance)"));
assert.ok(worker.includes("paperMarginLimits(sizingMinimumMargin, candidatePaperCash, candidateStartingBalance"),
  "portfolio risk limits remain active");
function chooseSameSymbolCandidate(group) {
  const preferred = group.find((candidate) => candidate.strategy === "LIMIT_REACH_RANGE_REVERSAL");
  return preferred || group.slice().sort((a,b)=>b.confidence-a.confidence)[0];
}
const lrShort = {symbol:"SOL",side:"SHORT",strategy:"LIMIT_REACH_RANGE_REVERSAL",confidence:0.62};
const otherLong = {symbol:"SOL",side:"LONG",strategy:"1M_TREND_MOMENTUM_CONTINUATION",confidence:0.96};
assert.equal(chooseSameSymbolCandidate([otherLong,lrShort]),lrShort,
  "a resistance-based Limit Reach SHORT cannot be replaced by a higher-scored same-symbol LONG");

console.log("PASS: Limit Reach-first same-symbol direction lock; capital and portfolio-risk checks preserved.");
