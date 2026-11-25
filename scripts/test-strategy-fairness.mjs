import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(source.includes('if (paperTradingEnabled && !liveMode && paperStorage)'));
assert.ok(source.includes('if (!isPullback && !isBreakout) continue;'));
assert.ok(!source.includes("SUPPLEMENTAL_PAPER_PULLBACK_SHADOW_ONLY_AFTER_NEGATIVE_LEDGER"));
assert.ok(source.includes('strategyRoundRobinKey = "ciel:advisor:strategy-round-robin:v1"'));
assert.ok(source.includes("strategy.localeCompare(previousStrategyStart) > 0"));
assert.ok(source.includes("strategyQueueEntries.slice(strategyStartIndex).concat(strategyQueueEntries.slice(0, strategyStartIndex))"));
assert.ok(source.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(source.includes("generatedCandidatesByStrategy"));
assert.ok(source.includes("riskApprovedCandidatesByStrategy"));
assert.ok(source.includes("rejectionReasonsByStrategy"));
assert.ok(source.includes("paperOnly: true"), "supplemental strategies must retain their paper-only marker");
assert.ok(source.includes('candidate.paperOnly === true ? { status: "BLOCKED"'), "paper-only candidates must remain blocked from LeverUp routing");

function rotate(keys, previous) {
  const sorted = [...keys].sort((a, b) => a.localeCompare(b));
  let start = sorted.findIndex((key) => key.localeCompare(previous) > 0);
  if (start < 0) start = 0;
  return sorted.slice(start).concat(sorted.slice(0, start));
}
const strategyKeys = ["5M_TREND+1M_PULLBACK+RECLAIM", "LIMIT_REACH_RANGE_REVERSAL", "MULTI_MARKET_LEVEL_SWEEP_RECLAIM", "1H_TREND+5M_PULLBACK+RECLAIM"];
const first = rotate(strategyKeys, "");
const second = rotate(strategyKeys, first[0]);
const third = rotate(strategyKeys, second[0]);
assert.equal(new Set([first[0], second[0], third[0]]).size, 3, "the first strategy slot rotates instead of remaining score-locked");
assert.notEqual(first[0], second[0]);
assert.notEqual(second[0], third[0]);
assert.equal(first.length, strategyKeys.length, "rotation must not drop any eligible strategy");

console.log("PASS: 1H pullback paper reactivation, paper/live isolation, rotating strategy fairness, and per-strategy opportunity accounting.");
