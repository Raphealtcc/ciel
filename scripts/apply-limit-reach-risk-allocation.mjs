import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error(label + ": expected exactly one match, found " + count + ". Refusing to patch.");
  }
  source = source.replace(before, after);
}

const importLine = 'import { comparePaperRiskCandidates, prioritizePaperRiskStrategies } from "../src/paper-risk-allocation.js";';
source = source.replace(importLine + "\n", "").replace(importLine, "");

// Preserve confidence/adaptive ranking and the advisor's rotating strategy queue.
const rankedPriority = 'const ranked = group.slice().sort((a, b) => comparePaperRiskCandidates(a, b, adaptiveStrategyPriority));';
const rankedFair = 'const preferredLimitReach = group.find((candidate) => String(candidate.strategy || "").toUpperCase() === "LIMIT_REACH_RANGE_REVERSAL");\n    const ranked = preferredLimitReach ? [preferredLimitReach] : group.slice().sort((a, b) => (Number(b.confidence) || 0) + adaptiveStrategyPriority(b) - ((Number(a.confidence) || 0) + adaptiveStrategyPriority(a)));';
if (source.includes(rankedPriority)) source = source.replace(rankedPriority, rankedFair);
else if (!source.includes(rankedFair)) throw new Error("Candidate-ranking anchor missing; refusing to change allocation behavior.");
const strategyPriority = 'const strategyReviewOrder = prioritizePaperRiskStrategies(presentPrimaryStrategies).concat(rotatedSecondaryStrategies);';
const strategyFair = 'const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];\n  const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies);';
const strategyLegacy = /const strategyReviewOrder\s*=\s*\(presentPrimaryStrategies\.includes\("LIMIT_REACH_RANGE_REVERSAL"\)\s*\?\s*\["LIMIT_REACH_RANGE_REVERSAL",\s*\.\.\.presentPrimaryStrategies\.filter\(\(strategy\)\s*=>\s*strategy\s*!==\s*"LIMIT_REACH_RANGE_REVERSAL"\)\]\s*:\s*presentPrimaryStrategies\)\.concat\(rotatedSecondaryStrategies\);/;
const strategyFairBase = 'const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies);';
if (source.includes(strategyPriority)) source = source.replace(strategyPriority, strategyFair);
else if (strategyLegacy.test(source)) source = source.replace(strategyLegacy, strategyFair);
else if (source.includes(strategyFairBase)) source = source.replace(strategyFairBase, strategyFair);
else if (!source.includes(strategyFair)) throw new Error("Strategy-review-order anchor missing; refusing to change allocation behavior.");

// A Limit Reach candidate owns its symbol's direction for this scan. If it fails sizing, skip it;
 // never replace it with an opposite-side strategy candidate.
 const limitReachRiskGuard = `    if (preferredLimitReach) {
      const blocked = sized[0];
      scanDiagnostics.push({
        symbol,
        side: preferredLimitReach.side,
        strategy: preferredLimitReach.strategy,
        reason: "LIMIT_REACH_PRIORITY_RISK_REJECTED_DIRECTION_LOCK",
        requiredStopRiskMon: blocked?.requiredStopRiskMon === null || blocked?.requiredStopRiskMon === undefined ? null : Number(blocked.requiredStopRiskMon.toFixed(4)),
        perTradeAllowanceMon: Number(blocked?.limits?.tradeRiskBudgetMon || 0),
        remainingPortfolioAllowanceMon: Number(blocked?.limits?.remainingPortfolioRiskMon || 0),
        availablePaperMarginMon: Number(paperCash.toFixed(4)),
      });
      for (const suppressed of group) {
        if (suppressed === preferredLimitReach) continue;
        scanDiagnostics.push({ symbol, side: suppressed.side, strategy: suppressed.strategy, reason: "SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK", preferredSide: preferredLimitReach.side });
      }
      continue;
    }
    const riskRejected = sized.find((item) => item.requiredStopRiskMon !== null && item.requiredStopRiskMon > Number(item.limits.tradeRiskBudgetMon) + 1e-9);`;
once(`    ${String("const riskRejected = sized.find((item) => item.requiredStopRiskMon !== null && item.requiredStopRiskMon > Number(item.limits.tradeRiskBudgetMon) + 1e-9);")}`, limitReachRiskGuard, "prevent opposite-side fallback after Limit Reach risk rejection");

// Earlier candidates can consume margin and stop-risk during this same scan.
// Re-read the Durable Object ledger before sizing each subsequent candidate.
const oldSizing = `    const sizingMaxLeverage = Number(LEVERUP_MARKET_MAX_LEVERAGE[candidate.symbol]);
    const sizingLeverage = sizingMaxLeverage >= 100 ? 100 : PAPER_LEVERAGE;
    const sizingMinimumMargin = minimumMarginForMarketLeverage(sizingMaxLeverage, prices.MON);
    const sizingLimits = paperMarginLimits(sizingMinimumMargin, paperCash, paperStartingBalance, sizingLeverage, candidate.stopPct, openPaperRiskMon, candidate.strategy);`;
const newSizing = `    const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY).catch(() => paperState) : paperState;
    const candidatePaperCash = Number(latestPaperState?.availableBalanceMon ?? paperCash);
    const candidateStartingBalance = Number(latestPaperState?.startingBalanceMon ?? paperStartingBalance);
    const candidateOpenPaperRiskMon = (latestPaperState?.trades || []).filter((trade) => trade.status === "OPEN").reduce((sum, trade) => sum + paperDirectionalStopRiskMon(trade, candidateStartingBalance), 0);
    const sizingMaxLeverage = Number(LEVERUP_MARKET_MAX_LEVERAGE[candidate.symbol]);
    const sizingLeverage = sizingMaxLeverage >= 100 ? 100 : PAPER_LEVERAGE;
    const sizingMinimumMargin = minimumMarginForMarketLeverage(sizingMaxLeverage, prices.MON);
    const sizingLimits = paperMarginLimits(sizingMinimumMargin, candidatePaperCash, candidateStartingBalance, sizingLeverage, candidate.stopPct, candidateOpenPaperRiskMon, candidate.strategy);`;
once(oldSizing, newSizing, "refresh free margin and aggregate open stop-risk before each candidate is sized");

await writeFile(file, source);
console.log("Applied Limit Reach-first same-symbol direction locking, risk-rejection no-flip behavior and per-candidate paper ledger risk sizing.");
