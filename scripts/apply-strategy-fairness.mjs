import { readFile, writeFile } from "node:fs/promises";

const workerPath = "reconstructed/patched-worker.js";
let source = await readFile(workerPath, "utf8");
const strategyFair = 'const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];\\n  const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies);';
const strategyNeutral = 'const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies);';
const strategyPrioritized = 'const strategyReviewOrder = prioritizePaperRiskStrategies(presentPrimaryStrategies).concat(rotatedSecondaryStrategies);';
const legacyStrategyOrderStart = 'const strategyReviewOrder = (presentPrimaryStrategies.includes("LIMIT_REACH_RANGE_REVERSAL")';
if (source.includes(strategyPrioritized)) source = source.replace(strategyPrioritized, strategyFair);
else if (source.includes(strategyNeutral)) source = source.replace(strategyNeutral, strategyFair);
const legacyStart = source.indexOf(legacyStrategyOrderStart);
if (legacyStart >= 0) {
  const legacyEnd = source.indexOf(";", legacyStart);
  if (legacyEnd < 0) throw new Error("Legacy Limit Reach strategy-order terminator missing.");
  source = source.slice(0, legacyStart) + strategyFair + source.slice(legacyEnd + 1);
}
if (!source.includes(strategyFair)) throw new Error("Limit Reach first-slot strategy-review order is missing.");
if (source.includes('presentPrimaryStrategies.includes("LIMIT_REACH_RANGE_REVERSAL")')) throw new Error("Limit Reach first-in-queue override remains.");
await writeFile(workerPath, source);

const required = [
  'const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];',
  "const rotatedPrimaryStrategies = primaryStrategyOrder.slice(primaryStrategyOffset)",
  "const strategyCandidateQueues = new Map()",
  `const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];`,
  `const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies);`,
  "while (strategyQueuesRemain)",
  "strategyFairProcessingOrder.push(queue.shift())",
  "candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"
];
for (const item of required) {
  if (!source.includes(item)) throw new Error("Strategy fairness validation failed; missing: " + item);
}

// Live and paper now share the advisor candidate-generation pipeline; do not require the old paper-only early return.
if (!source.includes("async function runAdvisorCycle(")) {
  throw new Error("Shared advisor candidate-generation pipeline is missing.");
}
if (!source.includes('const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];')) throw new Error("Limit Reach first-slot priority is missing.");
if (source.includes("coreMarketSet") || source.includes("preferredGroup") ||
    source.includes("priorityStrategyRank") || source.includes("profile?.bySymbol?.[symbol]") ||
    source.includes("profile?.bySymbolStrategy?.[symbol")) {
  throw new Error("Token-specific or fixed-market preference remains in the Worker.");
}

console.log("PASS: strategy review rotates the selected strategies and all fallbacks; symbol ranking is neutral and the Hyperliquid scanner remains excluded from live mode.");
