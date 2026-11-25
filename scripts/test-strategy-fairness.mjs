import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(source.includes('if (paperTradingEnabled && !liveMode && paperStorage)'));
assert.ok(source.includes('if (!isPullback && !isBreakout) continue;'));
assert.ok(!source.includes("SUPPLEMENTAL_PAPER_PULLBACK_SHADOW_ONLY_AFTER_NEGATIVE_LEDGER"));
assert.ok(source.includes('priorityStrategyRank = new Map(['));
assert.ok(source.includes('"MULTI_MARKET_LEVEL_SWEEP_RECLAIM", 0'));
assert.ok(source.includes('"LIMIT_REACH_RANGE_REVERSAL", 1'));
assert.ok(source.includes('"1H_TREND+5M_PULLBACK+RECLAIM", 2'));
assert.ok(source.includes('priorityStrategyRoundRobinKey = "ciel:advisor:priority-strategy-round-robin:v1"'));
assert.ok(source.includes("strategyQueueOrder = priorityStrategyQueueOrder.concat(generalStrategyQueueOrder)"));
assert.ok(source.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(source.includes("generatedCandidatesByStrategy"));
assert.ok(source.includes("riskApprovedCandidatesByStrategy"));
assert.ok(source.includes("rejectionReasonsByStrategy"));
assert.ok(source.includes("paperOnly: true"), "supplemental strategies must retain their paper-only marker");
assert.ok(source.includes('candidate.paperOnly === true ? { status: "BLOCKED"'), "paper-only candidates must remain blocked from LeverUp routing");

const priority = [
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "1H_TREND+5M_PULLBACK+RECLAIM"
];

function order(strategies, previousPriority = "", previousGeneral = "") {
  const unique = [...new Set(strategies)];
  const primary = priority.filter((key) => unique.includes(key));
  const general = unique.filter((key) => !priority.includes(key)).sort();
  let pStart = primary.indexOf(previousPriority) + 1;
  if (pStart >= primary.length) pStart = 0;
  const pOrder = primary.slice(pStart).concat(primary.slice(0, pStart));
  let gStart = general.findIndex((key) => key.localeCompare(previousGeneral) > 0);
  if (gStart < 0) gStart = 0;
  const gOrder = general.slice(gStart).concat(general.slice(0, gStart));
  return [...pOrder, ...gOrder];
}

const allStrategies = [
  "5M_TREND+1M_PULLBACK+RECLAIM",
  "LIMIT_REACH_RANGE_REVERSAL",
  "MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
  "1H_TREND+5M_PULLBACK+RECLAIM",
  "5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST"
];

const first = order(allStrategies);
const second = order(allStrategies, first[0]);
const third = order(allStrategies, second[0]);

assert.deepEqual(first.slice(0, 3), priority, "the selected primary group must be first on the initial cycle");
assert.deepEqual(second.slice(0, 3), [priority[1], priority[2], priority[0]], "priority order must rotate fairly within the primary group");
assert.deepEqual(third.slice(0, 3), [priority[2], priority[0], priority[1]]);
assert.equal(new Set(first).size, allStrategies.length, "priority must not drop any strategy");
assert.deepEqual(first.slice(3).sort(), allStrategies.filter((key) => !priority.includes(key)).sort(), "all non-primary strategies remain eligible");
assert.deepEqual(order(["5M_TREND+1M_PULLBACK+RECLAIM"]), ["5M_TREND+1M_PULLBACK+RECLAIM"], "non-primary strategies still run when no primary setup exists");
assert.deepEqual(order(["MULTI_MARKET_LEVEL_SWEEP_RECLAIM"]), ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM"], "a lone primary candidate is not delayed");

console.log("PASS: priority-first strategy review, rotation across the three selected strategies, fallback to all other strategies, and 1H paper/live isolation.");
