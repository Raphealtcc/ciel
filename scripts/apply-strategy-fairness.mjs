import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count === 0 && source.includes(after)) return;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

once(
  "  if (paperTradingEnabled && paperStorage) {",
  "  if (paperTradingEnabled && !liveMode && paperStorage) {",
  "keep supplemental 1H strategies paper-only; never generate them in live mode"
);

const required = [
  'const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","LIMIT_REACH_RANGE_REVERSAL","1H_TREND+5M_PULLBACK+RECLAIM"];',
  "const rotatedPrimaryStrategies = primaryStrategyOrder.slice(primaryStrategyOffset)",
  "const strategyCandidateQueues = new Map()",
  "const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies)",
  "while (strategyQueuesRemain)",
  "strategyFairProcessingOrder.push(queue.shift())"
];
for (const item of required) {
  if (!source.includes(item)) throw new Error("Strategy round-robin scheduler missing required component: " + item);
}
if (source.includes("coreMarketSet") || source.includes("preferredGroup") ||
    source.includes("priorityStrategyRank") || source.includes("strategyCandidateQueues.get(strategyKey).sort")) {
  throw new Error("A stale token- or fixed-order strategy preference remains.");
}

await writeFile(file, source);
console.log("PASS: strategy-level review rotation is active; all secondary strategies remain in the round-robin; no token-specific preference.");
