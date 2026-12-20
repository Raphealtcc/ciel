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
assert.ok(worker.includes("resolvePaperResearchDirection(researchSide, broadMarketRegime)"), "paper direction must follow regime-aware inversion");
assert.ok(worker.includes("var CYCLE = 5 * 6e4;"), "the five-minute scan cadence must remain unchanged");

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


// Cross-coin regime evidence changes candidate ranking only; it is not an entry veto.
const regimeStart = worker.indexOf("function candidateMarketRegimePriority(");
const regimeEnd = worker.indexOf("\n__name(candidateMarketRegimePriority", regimeStart);
assert.ok(regimeStart >= 0 && regimeEnd > regimeStart, "market-regime ranking helper must exist");
const regimeHelperSource = worker.slice(regimeStart, regimeEnd);
const regimePriority = new Function(regimeHelperSource + "; return candidateMarketRegimePriority;")();
const now = 1797455000000;
const bullishPeers = { status: "READY", asOf: now, n5: 16, n15: 16, up5Pct: 75, up15Pct: 93.75 };
const bullishMarket = {
  evaluatedCount: 18,
  trendDirection: "LONG",
  byTimeframe: {
    "15m": { direction: "LONG", validCount: 18, breadthPct: 94.4 },
    "1h": { direction: "MIXED", validCount: 18, breadthPct: 55.6 },
    "4h": { direction: "MIXED", validCount: 18, breadthPct: 50 }
  }
};
assert.ok(regimePriority({ side: "SHORT" }, bullishPeers, bullishMarket, now) < 0,
  "bullish peer breadth must lower a SHORT candidate's rank");
assert.ok(regimePriority({ side: "LONG" }, bullishPeers, bullishMarket, now) > 0,
  "bullish peer breadth must improve a LONG candidate's relative rank");
assert.equal(regimePriority({ side: "SHORT" }, {
  status: "READY", asOf: now - 10 * 60 * 1000, n5: 16, n15: 16, up5Pct: 100, up15Pct: 100
}, {}, now), 0, "stale breadth must not influence ranking");
assert.ok(worker.includes("sign*Number(peer.relativeStrengthScore||0)"),
  "relative strength must be aligned to candidate side, not reward strong assets on SHORTs");
assert.ok(worker.includes('const cacheKey = "ciel:limit-reach-paper-outcome-profile:v2"'));
assert.ok(worker.includes("bySideBreadth15m"));
assert.ok(worker.includes("SELECT symbol,side,actual_net_r,closed_at_ms,CAST(json_extract(features_json,'$.features.breadthUp15Pct') AS REAL) AS breadthUp15Pct"));
assert.ok(worker.includes("const accumulate = (target, key, netR, closedAtMs)"));
const breadthProfileStart = worker.indexOf("async function loadLimitReachPaperOutcomeProfile");
const breadthProfileEnd = worker.indexOf("\nfunction candidateDirectionalEvidenceAdjustment", breadthProfileStart);
assert.equal((worker.slice(breadthProfileStart, breadthProfileEnd).match(/env\.DB\.prepare\(/g) || []).length, 1,
  "breadth and symbol learning must share one D1 scan");
assert.ok(worker.includes("Number(breadth15mStats.measuredTrades)>=12"),
  "15m regime feedback must require a minimum sample before affecting ranking");
assert.ok(worker.includes("LIMIT_REACH_PAPER_15M_BREADTH_PRIOR"));
assert.ok(worker.includes("BLENDED_15M_BREADTH_AND_EXISTING_PAPER_PRIORS"));
assert.ok(worker.includes("candidate.marketRegimePriority = candidateMarketRegimePriority("));
assert.ok(worker.includes("+ Number(candidate.marketRegimePriority || 0)"));
assert.ok(!regimeHelperSource.includes("return false") && !regimeHelperSource.includes("continue;"),
  "regime scoring must not reject candidates or reduce the scan's candidate count");

console.log("PASS: adaptive learning is applied before selection, market regime only reranks candidates, relative strength is side-aware, scan cadence is unchanged, and winner management remains untouched.");
