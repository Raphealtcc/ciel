import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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

// The position manager must not force-close a breached profit trail solely
// because a price stop was crossed; normal adaptive reversal and hard-stop
// handling remain responsible for exit decisions.
const functionStart = worker.indexOf("function evaluateAdaptiveMarketPosition2(");
const functionEnd = worker.indexOf('__name(evaluateAdaptiveMarketPosition2, "evaluateAdaptiveMarketPosition2");', functionStart);
assert.ok(functionStart >= 0 && functionEnd > functionStart, "position manager function must be present");
const functionSource = worker.slice(functionStart, functionEnd);
assert.ok(!functionSource.includes('reason: "PROFIT_TRAIL_STOP_BREACHED"'));
assert.ok(!worker.includes('"PROFIT_TRAIL_STOP_BREACHED"'));

// Counterfactual evaluation is negative-PnL-only and downstream of winner logic.
const winnerStart = functionSource.indexOf("  const profitFloorBreached =");
const counterfactualStart = functionSource.indexOf("  // Negative-PnL-only counterfactual:");
const limitReachStart = functionSource.indexOf("  if (limitReachProfile && history.length >= 8 && currentNetProfitPct <= 0)");
assert.ok(winnerStart >= 0 && counterfactualStart > winnerStart && limitReachStart > counterfactualStart);
const counterfactual = functionSource.slice(counterfactualStart, limitReachStart);
assert.ok(counterfactual.includes("currentNetProfitPct <= 0"));
assert.ok(counterfactual.includes("worseningProbability >= 0.75"));
assert.ok(counterfactual.includes("medianSimulatedDirectionalMovePct <= -additionalLossThresholdPct"));
assert.ok(counterfactual.includes('reason: "NEGATIVE_COUNTERFACTUAL_FAILED_TRADE"'));
assert.ok(worker.includes('decision.reason === "NEGATIVE_COUNTERFACTUAL_FAILED_TRADE" ? "NEGATIVE_COUNTERFACTUAL_FAILED_TRADE"'));
assert.ok(worker.includes('"NEGATIVE_COUNTERFACTUAL_FAILED_TRADE"]'));
const winnerBlock = functionSource.slice(winnerStart, counterfactualStart);
assert.ok(winnerBlock.includes("profitDeclineConfirmed"));
assert.ok(winnerBlock.includes("profitTrailBreachPending"));

console.log("PASS: adaptive paper learning is applied before side/strategy selection, scan cadence is unchanged, and the forced profit-trail breach close is absent.");
