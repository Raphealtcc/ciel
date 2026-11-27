import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { evaluateSignalQuality } from "../src/signal-quality.js";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
const qualitySource = await readFile("src/signal-quality.js", "utf8");
assert.ok(worker.includes("function analyzeRiskAwareOppositeSetup("), "independent opposite-side analyzer must be present");
assert.ok(worker.includes('strategy: "RISK_AWARE_OPPOSITE_SETUP"'), "alternate must be a separately tracked strategy");
assert.ok(worker.includes("MINIMUM_STOP_RISK_EXCEEDS_PER_TRADE_ALLOWANCE"), "over-budget candidates must trigger opposite-side evaluation");
assert.ok(worker.includes("const riskRejected = sized.find((item) => item.requiredStopRiskMon !== null && item.requiredStopRiskMon > Number(item.limits.tradeRiskBudgetMon) + 1e-9)"), "all strategies must obey the same minimum stop-risk gate");
assert.ok(!worker.includes("item.candidate.strategy || '').toUpperCase().includes('LIMIT_REACH'"), "Limit Reach must not be exempted from minimum stop-risk checks");
assert.ok(worker.includes("RISK_AWARE_OPPOSITE_SETUP_SELECTED"), "selected alternatives must have explicit diagnostics");
assert.ok(worker.includes("OPPOSITE_SETUP_STILL_EXCEEDS_PAPER_RISK_OR_COLLATERAL_BUDGET"), "alternative sizing failures must be visible");
assert.ok(worker.includes("if (market.topDepthUsd < 250)"), "market-quality gate must use the new depth floor");
assert.ok(qualitySource.includes("if (depthUsd < 250)"), "deterministic score gate must use the same depth floor");
assert.ok(!qualitySource.includes("if (depthUsd < 500)"), "previous deterministic depth floor must be removed");

const start = worker.indexOf("function analyzeRiskAwareOppositeSetup(");
const end = worker.indexOf('__name(analyzeRiskAwareOppositeSetup, "analyzeRiskAwareOppositeSetup");', start);
assert.ok(start >= 0 && end > start, "opposite analyzer declaration must be complete");
const helperSource = worker.slice(start, end);
const now = 1_900_000_000_000;
const fixtureRows = [
  { ts_ms: now - 60_000, mid_price: 99.95 },
  { ts_ms: now, mid_price: 100.10 },
];
const context = vm.createContext({
  detectBounce: () => ({ type: "BOUNCE_UP", side: "LONG", pivotPrice: 99.80, confidence: 0.84, priorMovePct: 0.90, reversalPct: 0.40, confirm3mPct: 0.20 }),
});
vm.runInContext(helperSource + "\nglobalThis.analyze = analyzeRiskAwareOppositeSetup;", context);
const alternative = context.analyze("LINK", fixtureRows, "SHORT", now);
assert.ok(alternative, "a genuinely confirmed opposite bounce should create a candidate");
assert.equal(alternative.side, "LONG");
assert.equal(alternative.strategy, "RISK_AWARE_OPPOSITE_SETUP");
assert.ok(alternative.stopPct > 0 && alternative.stopPct <= 0.45);
assert.ok(alternative.targetPct > alternative.stopPct);
assert.equal(context.analyze("LINK", fixtureRows, "LONG", now), null, "must not relabel a same-direction setup as its opposite");

const wideContext = vm.createContext({
  detectBounce: () => ({ type: "BOUNCE_UP", side: "LONG", pivotPrice: 99.0, confidence: 0.84, priorMovePct: 0.90, reversalPct: 0.40, confirm3mPct: 0.20 }),
});
vm.runInContext(helperSource + "\nglobalThis.analyze = analyzeRiskAwareOppositeSetup;", wideContext);
assert.equal(wideContext.analyze("LINK", fixtureRows, "SHORT", now), null, "a pivot requiring an oversized stop must not create a candidate");

const qualityBase = {
  candidate: {
    symbol: "BTC", side: "LONG", entry: 100, stopPct: 0.25, targetPct: 0.50,
    strategy: "5M_TREND_CONTINUATION+BREAKOUT_RETEST", mode: "TREND_HOLD",
    scoreComponents: ["5M_EMA_TREND","5M_RANGE_BREAKOUT","5M_BREAKOUT_RETEST","VOLUME_CONFIRMATION"],
  },
  forecast: { available: true, medianReturnPct: 0.22, components: { return5mPct: 0.15, return15mPct: 0.22, return60mPct: 0.35 } },
  market: { spreadBps: 3, topDepthUsd: 300, volume: 5_000_000, funding: 0.00001, premiumBps: 2, oiChangePct: 4 },
  eventIntel: { marketImpact: "NEUTRAL" },
};
const reducedDepth = evaluateSignalQuality(qualityBase);
assert.ok(!reducedDepth.vetoes.includes("TOP_DEPTH_BELOW_250_HARD_LIMIT"), "a $300 combined best-level depth must no longer trigger the hard depth veto; the overall quality score still applies");
assert.ok(!reducedDepth.vetoes.includes("TOP_DEPTH_BELOW_250_HARD_LIMIT"));
const oppositeQuality = evaluateSignalQuality({
  ...qualityBase,
  candidate: {
    ...qualityBase.candidate,
    side: "LONG", stopPct: 0.12, targetPct: 0.30,
    strategy: "RISK_AWARE_OPPOSITE_SETUP", mode: "TREND_HOLD", regime: "LEVEL_REVERSAL",
    scoreComponents: ["OPPOSITE_SIDE_BOUNCE_RECLAIM","3M_REVERSAL","MICRO_EMA_CONFIRMATION","PIVOT_INVALIDATION_STOP"],
  },
  market: { ...qualityBase.market, topDepthUsd: 8000 },
});
assert.equal(oppositeQuality.allowed, true, "the separate opposite-side strategy must pass the normal quality evaluator when independently confirmed");
const belowDepthFloor = evaluateSignalQuality({ ...qualityBase, market: { ...qualityBase.market, topDepthUsd: 249 } });
assert.equal(belowDepthFloor.allowed, false, "depth below $250 must remain a hard execution veto");
assert.ok(belowDepthFloor.vetoes.includes("TOP_DEPTH_BELOW_250_HARD_LIMIT"));
console.log("PASS: opposite-side strategy, independent stop/target, unchanged risk budgets, diagnostics and calibrated depth gate.");
