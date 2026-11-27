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
if (!source.includes(importLine)) source = importLine + "\n" + source;

// A Limit Reach setup gets first choice over every other strategy for the same
// symbol. If it is not feasible, the best feasible alternative may still run.
once(
  'const ranked = group.slice().sort((a, b) => (Number(b.confidence) || 0) + adaptiveStrategyPriority(b) - ((Number(a.confidence) || 0) + adaptiveStrategyPriority(a)));',
  'const ranked = group.slice().sort((a, b) => comparePaperRiskCandidates(a, b, adaptiveStrategyPriority));',
  "prefer Limit Reach when competing strategies target the same symbol"
);

// Do not let the five-minute strategy rotation put another strategy ahead of
// Limit Reach when several approved candidates compete for the shared budget.
once(
  'const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies);',
  'const strategyReviewOrder = prioritizePaperRiskStrategies(presentPrimaryStrategies).concat(rotatedSecondaryStrategies);',
  "give Limit Reach first claim on the scan-wide risk allocation order"
);

// Earlier candidates can consume margin and stop-risk during this same scan.
// Re-read the Durable Object ledger before sizing each subsequent candidate.
const oldSizing = `    const sizingMaxLeverage = Number(LEVERUP_MARKET_MAX_LEVERAGE[candidate.symbol]);
    const sizingLeverage = sizingMaxLeverage >= 100 ? 100 : PAPER_LEVERAGE;
    const sizingMinimumMargin = minimumMarginForMarketLeverage(sizingMaxLeverage, prices.MON);
    const sizingLimits = paperMarginLimits(sizingMinimumMargin, paperCash, paperStartingBalance, sizingLeverage, candidate.stopPct, openPaperRiskMon, candidate.strategy);`;
const newSizing = `    const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY).catch(() => paperState) : paperState;
    const candidatePaperCash = Number(latestPaperState?.availableBalanceMon ?? paperCash);
    const candidateStartingBalance = Number(latestPaperState?.startingBalanceMon ?? paperStartingBalance);
    const candidateOpenPaperRiskMon = (latestPaperState?.trades || []).filter((trade) => trade.status === "OPEN").reduce((sum, trade) => {
      const margin = Number(trade.marginMon) || 0, leverage = Number(trade.leverage) || 0, stop = Number(trade.stopPct) || 0;
      return sum + (margin > 0 && leverage > 0 && stop > 0 ? margin * leverage * stop / 100 : candidateStartingBalance);
    }, 0);
    const sizingMaxLeverage = Number(LEVERUP_MARKET_MAX_LEVERAGE[candidate.symbol]);
    const sizingLeverage = sizingMaxLeverage >= 100 ? 100 : PAPER_LEVERAGE;
    const sizingMinimumMargin = minimumMarginForMarketLeverage(sizingMaxLeverage, prices.MON);
    const sizingLimits = paperMarginLimits(sizingMinimumMargin, candidatePaperCash, candidateStartingBalance, sizingLeverage, candidate.stopPct, candidateOpenPaperRiskMon, candidate.strategy);`;
once(oldSizing, newSizing, "refresh free margin and aggregate open stop-risk before each candidate is sized");

await writeFile(file, source);
console.log("Applied Limit Reach-first paper risk allocation and per-candidate live ledger sizing.");
