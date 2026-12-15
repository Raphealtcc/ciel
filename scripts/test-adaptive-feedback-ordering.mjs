import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");

// Learning must be available before the symbol-level candidate is selected.
const selectionStart = worker.indexOf("const initialRiskCandidates = candidates.slice();");
const selectionEnd = worker.indexOf("candidates.splice(0, candidates.length, ...selectedRiskCandidates);", selectionStart);
assert.ok(selectionStart >= 0 && selectionEnd > selectionStart);
const selection = worker.slice(selectionStart, selectionEnd);
assert.ok(selection.includes("const adaptiveLearning = buildAdaptiveLearningProfile"));
assert.ok(selection.includes("const limitReachOutcomeProfile = await loadLimitReachPaperOutcomeProfile"));
assert.ok(selection.indexOf("adaptiveCandidateMultiplier(") < selection.indexOf("const fallbackRanked"));
assert.ok(selection.includes("candidate.adaptiveScore ="));
assert.ok(selection.includes("Number(b.adaptiveScore ?? b.confidence)"));
assert.ok(selection.includes("Number(a.adaptiveScore ?? a.confidence)"));
assert.ok(selection.includes("selectedRiskCandidates.push(feasible[0].candidate)"),
  "the learner should rank candidates, not add a new entry veto");
assert.equal(worker.split("const adaptiveLearning = buildAdaptiveLearningProfile").length - 1, 1,
  "the profile should be built once per advisor cycle, before candidate selection");
assert.ok(worker.includes("const paperSide = researchSide"), "paper trades must preserve the strategy's research direction");
assert.ok(worker.includes("var CYCLE = 1 * 6e4;"), "the one-minute scan cadence must remain unchanged");

// Exercise the deployed position-manager function itself: a gap through a
// previously armed profit stop must close even if fees/slippage make net PnL < 0.
const functionStart = worker.indexOf("function evaluateAdaptiveMarketPosition2(");
const functionEnd = worker.indexOf('__name(evaluateAdaptiveMarketPosition2, "evaluateAdaptiveMarketPosition2");', functionStart);
assert.ok(functionStart >= 0 && functionEnd > functionStart, "position manager function must be present");
const functionSource = worker.slice(functionStart, functionEnd);
const context = vm.createContext({
  adaptiveMarketFinitePositive: (value) => Number.isFinite(Number(value)) && Number(value) > 0,
  clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
  __name() {},
  __name2() {}
});
vm.runInContext(functionSource + "\nglobalThis.evaluateAdaptiveMarketPosition2 = evaluateAdaptiveMarketPosition2;", context);
const evaluate = context.evaluateAdaptiveMarketPosition2;
const now = 1_800_000_000_000;
const armedState = {
  history: [{ at: now - 30_000, price: 100.1 }],
  highWaterPrice: 100.3,
  lowWaterPrice: 99.99,
  dynamicNetProfitProtectionArmed: true,
  dynamicNetProfitPeakPct: 0.24,
  dynamicNetProfitFloorPct: 0.10,
  dynamicNetProfitStopPrice: 100.20
};
const gapThroughStop = evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 99.99, stopPrice: 98.5,
  targetPrice: 103, state: armedState, now, trailProfile: "LIMIT_REACH",
  sampleLimit: 24, sampleIntervalMs: 20_000, trailingStopBreached: true
});
assert.equal(gapThroughStop.action, "CLOSE");
assert.equal(gapThroughStop.reason, "PROFIT_TRAIL_STOP_BREACHED");
assert.ok(gapThroughStop.currentNetProfitPct < 0,
  "the test must cover a stop gap that leaves realised net PnL slightly negative");

const profitableStopBreach = evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 100.10, stopPrice: 98.5,
  targetPrice: 103, state: armedState, now, trailProfile: "LIMIT_REACH",
  sampleLimit: 24, sampleIntervalMs: 20_000, trailingStopBreached: true
});
assert.equal(profitableStopBreach.action, "CLOSE");
assert.equal(profitableStopBreach.reason, "PROFIT_TRAIL_STOP_BREACHED");

const movedStopWithoutManagerState = evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 99.99, stopPrice: 98.5,
  targetPrice: 103, state: { history: [{ at: now - 30_000, price: 100.1 }] },
  now, trailProfile: "LIMIT_REACH", sampleLimit: 24, sampleIntervalMs: 20_000,
  trailingStopBreached: true
});
assert.equal(movedStopWithoutManagerState.action, "CLOSE");
assert.equal(movedStopWithoutManagerState.reason, "PROFIT_TRAIL_STOP_BREACHED",
  "a breached moved stop must remain authoritative even if manager state is missing");

const originalHardStop = evaluate({
  side: "LONG", entryPrice: 100, currentPrice: 98.0, stopPrice: 98.5,
  targetPrice: 103, state: armedState, now, trailProfile: "LIMIT_REACH",
  sampleLimit: 24, sampleIntervalMs: 20_000, trailingStopBreached: true
});
assert.equal(originalHardStop.action, "CLOSE");
assert.equal(originalHardStop.reason, "HARD_STOP_TRIGGERED",
  "the original hard stop must retain priority over adaptive profit protection");

console.log("PASS: adaptive paper learning is applied before side/strategy selection, scan cadence is unchanged, and breached profit stops are executed.");
