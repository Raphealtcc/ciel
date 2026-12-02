import { readFile, writeFile } from "node:fs/promises";

const workerPath = "reconstructed/patched-worker.js";
let source = await readFile(workerPath, "utf8");

const oldOrders = [
  'const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];\n  const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies);',
  'const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies);'
];
const newOrder = 'const strategyReviewOrder = buildStrategyReviewOrder(presentPrimaryStrategies, rotatedSecondaryStrategies, strategyCandidateQueues, limitReachVolatilityMode.active);';
if (source.includes(oldOrders[0])) source = source.replace(oldOrders[0], newOrder);
else if (source.includes(oldOrders[1])) source = source.replace(oldOrders[1], newOrder);
else if (!source.includes(newOrder)) {
  const legacy = /const strategyReviewOrder\s*=\s*\(presentPrimaryStrategies\.includes\("LIMIT_REACH_RANGE_REVERSAL"\)[\s\S]*?\.concat\(rotatedSecondaryStrategies\);/;
  if (legacy.test(source)) source = source.replace(legacy, newOrder);
}
if (!source.includes(newOrder)) throw new Error("Volatility-aware fair strategy order is missing.");
if (source.includes("limitReachFirst")) throw new Error("Legacy Limit Reach first-slot override remains.");
if (!source.includes("function buildStrategyReviewOrder(")) throw new Error("Shared volatility-aware strategy scheduler is missing.");
if (!source.includes("const strategyCandidateQueues =")) throw new Error("Strategy candidate queues are missing.");
if (!source.includes("while (strategyQueuesRemain)")) throw new Error("Round-robin candidate processing is missing.");
if (!source.includes("strategyFairProcessingOrder.push(queue.shift())")) throw new Error("Round-robin candidate processing is incomplete.");
if (!source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)")) throw new Error("The full fair candidate queue is not being used.");
if (!source.includes('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM", "1H_TREND+5M_PULLBACK+RECLAIM", "LIMIT_REACH_RANGE_REVERSAL", "5M_TREND+1M_PULLBACK+RECLAIM"];')) throw new Error("Primary strategy rotation is missing.");
if (!source.includes("const rotatedPrimaryStrategies =")) throw new Error("Primary strategy rotation is missing.");
if (source.includes("preferredLimitReach")) throw new Error("Same-symbol Limit Reach preference remains.");
if (source.includes("coreMarketSet") || source.includes("preferredGroup") || source.includes("priorityStrategyRank")) throw new Error("Token-specific preference remains.");

await writeFile(workerPath, source);
console.log("PASS: strategies share rotating review slots; volatile regimes put multi-market sweeps and 1h trend first; Limit Reach has no permanent priority.");
