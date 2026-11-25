import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

const required = [
  'const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","LIMIT_REACH_RANGE_REVERSAL","1H_TREND+5M_PULLBACK+RECLAIM"];',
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

const liveGuard = source.indexOf("async function runAdvisorCycle(");
const earlyLiveReturn = source.indexOf("if (liveMode)", liveGuard);
const endLiveGuard = source.indexOf("return;", earlyLiveReturn);
if (liveGuard < 0 || earlyLiveReturn < 0 || endLiveGuard < 0 || endLiveGuard - liveGuard > 700) {
  throw new Error("Hyperliquid advisor scan must retain its early live-mode guard.");
}
if (source.includes("coreMarketSet") || source.includes("preferredGroup") ||
    source.includes("priorityStrategyRank") || source.includes("profile?.bySymbol?.[symbol]") ||
    source.includes("profile?.bySymbolStrategy?.[symbol")) {
  throw new Error("Token-specific or fixed-market preference remains in the Worker.");
}

console.log("PASS: strategy review rotates the selected strategies and all fallbacks; symbol ranking is neutral and the Hyperliquid scanner remains excluded from live mode.");
