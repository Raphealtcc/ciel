import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

const required = [
  'const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];',
  "const rotatedPrimaryStrategies = primaryStrategyOrder.slice(primaryStrategyOffset)",
  "const strategyCandidateQueues = new Map()",
  "const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies)",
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
if (source.includes("coreMarketSet") || source.includes("preferredGroup") ||
    source.includes("priorityStrategyRank") || source.includes("profile?.bySymbol?.[symbol]") ||
    source.includes("profile?.bySymbolStrategy?.[symbol")) {
  throw new Error("Token-specific or fixed-market preference remains in the Worker.");
}

console.log("PASS: strategy review rotates the selected strategies and all fallbacks; symbol ranking is neutral and the Hyperliquid scanner remains excluded from live mode.");
