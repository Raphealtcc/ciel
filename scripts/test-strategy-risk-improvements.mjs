import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source=await readFile("production/ciel2.worker.js","utf8");
assert.ok(source.includes('reason: "NO_QUALIFIED_LONG_TERM_CANDIDATE"'),
  "the advisor now waits for a qualified Multiday or 1h+5m setup instead of falling back to short-term strategies");
assert.ok(!source.includes("candidates.push(monLimitReach)"));
assert.ok(source.includes('const primaryStrategyOrder = ["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"];'),
  "primary strategy rotation contains only Multiday and 1H+5m while Limit Reach is suspended");
assert.ok(source.includes('"MULTIDAY_TREND_FOLLOWING",\n    "1H_TREND+5M_PULLBACK+RECLAIM"'),
  "volatile review retains the two active trend strategies and gives multiday directional setups the first tie-break");
assert.ok(source.includes("BROAD_15M_CONFLICT_REQUIRES_ADDITIONAL_EVIDENCE"));
assert.ok(source.includes("lastManagementReviewAtMs"));
assert.ok(source.includes("lastManagementReview: t.lastManagementReview || null"));
assert.ok(source.includes("SYMBOL_CANDIDATE_QUEUED_AS_QUALITY_FALLBACK"));
assert.ok(source.includes("acceptedProposalSymbolsThisCycle"));
assert.ok(source.includes("LIMIT_REACH_SUSPENDED_BY_USER"));
assert.ok(source.includes("function strategyResearchEntryGate"));

console.log("PASS: core strategy balance, research-quality vetoes, one-symbol fallback review, and existing risk telemetry are active.");

import vm from "node:vm";
const orderStart=source.indexOf("function buildStrategyReviewOrder(");
const orderEnd=source.indexOf("__name(buildStrategyReviewOrder",orderStart);
const orderContext=vm.createContext({});
vm.runInContext(source.slice(orderStart,orderEnd)+";globalThis.buildOrder=buildStrategyReviewOrder;",orderContext);
const strategies=["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","5M_TREND+1M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL"];
const queues=new Map(strategies.map(x=>[x,[]]));
for(const volatile of [false,true]){
 const result=orderContext.buildOrder(strategies,strategies,queues,volatile);
 assert.equal(result.at(-1),"MULTI_MARKET_LEVEL_SWEEP_RECLAIM","sweep strategy must be last in every regime");
 assert.equal(new Set(result).size,result.length,"strategy order must not duplicate a strategy");
}


function extractHelper(name, nextFunction) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, "Missing helper " + name);
  const end = source.indexOf("\nfunction " + nextFunction + "(", start);
  assert.ok(end > start, "Missing end boundary for " + name);
  return source.slice(start, end);
}
const researchGate = new Function(extractHelper("strategyResearchEntryGate", "evaluateSignalQuality") +
  "; return strategyResearchEntryGate;")();

const freshAgainstFlow = {
  status: "MIXED", tradeCount: 8, tradeImbalance: -0.4,
  bookEvents: 3, active10sBuckets: 3, bookImbalance: -0.15,
  liquidityMap: { status: "READY" }
};
const cleanFlow = {
  status: "MIXED", tradeCount: 8, tradeImbalance: 0.4,
  bookEvents: 3, active10sBuckets: 3, bookImbalance: 0.15,
  liquidityMap: { status: "READY" }
};
const missingFlow = { status: "INSUFFICIENT", tradeCount: 0, bookEvents: 0, active10sBuckets: 0,
  liquidityMap: { status: "INSUFFICIENT" } };

const hourlyAgainst = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.8 }
}, { orderFlow: freshAgainstFlow });
assert.ok(hourlyAgainst.vetoes.includes("TREND_ENTRY_FRESH_TRADE_FLOW_OPPOSES_ENTRY"));
const hourlyStale = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.8 }
}, { orderFlow: { ...freshAgainstFlow, status: "STALE" } });
assert.ok(hourlyStale.vetoes.includes("HOURLY_TREND_ORDER_FLOW_STALE"));
const multidayStale = researchGate({
  strategy: "MULTIDAY_TREND_FOLLOWING", side: "SHORT"
}, { premiumBps: 0, spreadBps: 0.5, orderFlow: { ...missingFlow, status: "STALE" } });
assert.ok(multidayStale.vetoes.includes("MULTIDAY_TREND_ORDER_FLOW_STALE"),
  "a Multiday setup must not pass with explicitly stale order-flow evidence");
const hourlyLowVolume = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.1 }
}, { orderFlow: cleanFlow });
assert.equal(hourlyLowVolume.allowed, true, "the research gate must not duplicate the hourly analyzer’s adaptive touch-volume confirmation");
assert.ok(!hourlyLowVolume.vetoes.includes("HOURLY_TREND_RELATIVE_VOLUME_BELOW_1_2"));
const hourlyClean = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.5 }
}, { orderFlow: cleanFlow });
assert.equal(hourlyClean.allowed, true);
const hourlyUnknownFlow = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.5 }
}, { orderFlow: missingFlow });
assert.equal(hourlyUnknownFlow.allowed, true,
  "insufficient rather than explicitly stale flow must not be treated as a directional contradiction");

const limitReachAgainst = researchGate({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG"
}, { orderFlow: freshAgainstFlow });
assert.ok(limitReachAgainst.vetoes.includes("LIMIT_REACH_TRADE_AND_BOOK_FLOW_OPPOSE_EDGE"));
const limitReachTradeOnly = researchGate({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG"
}, { orderFlow: { ...freshAgainstFlow, bookEvents: 0, bookImbalance: 0, active10sBuckets: 0, liquidityMap: { status: "INSUFFICIENT" } } });
assert.ok(limitReachTradeOnly.vetoes.includes("LIMIT_REACH_FRESH_TRADE_FLOW_OPPOSES_ENTRY"));
const limitReachUnknown = researchGate({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG"
}, { orderFlow: missingFlow });
assert.equal(limitReachUnknown.allowed, true, "missing flow alone must not block a locally confirmed range edge");

const multidayHighPremium = researchGate({
  strategy: "MULTIDAY_TREND_FOLLOWING", side: "LONG"
}, { premiumBps: 8.2, orderFlow: cleanFlow });
assert.ok(multidayHighPremium.vetoes.includes("MULTIDAY_EXTREME_MARK_PREMIUM"));
const multidayNormalPremium = researchGate({
  strategy: "MULTIDAY_TREND_FOLLOWING", side: "LONG"
}, { premiumBps: 7.9, orderFlow: cleanFlow });
assert.equal(multidayNormalPremium.allowed, true);

const multidayAgainst = researchGate({
  strategy: "MULTIDAY_TREND_FOLLOWING", side: "LONG"
}, { premiumBps: 0, orderFlow: freshAgainstFlow });
assert.ok(multidayAgainst.vetoes.includes("TREND_ENTRY_FRESH_TRADE_FLOW_OPPOSES_ENTRY"));
const wideSpreadHourly = researchGate({
  strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG",
  chartEvidence: { volumeRatio: 1.5 }
}, { spreadBps: 1.0, orderFlow: cleanFlow });
assert.ok(wideSpreadHourly.vetoes.includes("CORE_TREND_SPREAD_ABOVE_075_BPS"));
const wideSpreadMultiday = researchGate({
  strategy: "MULTIDAY_TREND_FOLLOWING", side: "SHORT"
}, { spreadBps: 1.0, premiumBps: 0, orderFlow: cleanFlow });
assert.ok(wideSpreadMultiday.vetoes.includes("CORE_TREND_SPREAD_ABOVE_075_BPS"));
const wideSpreadRange = researchGate({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG"
}, { spreadBps: 0.8, orderFlow: cleanFlow });
assert.ok(wideSpreadRange.vetoes.includes("CORE_TREND_SPREAD_ABOVE_075_BPS"));
const tightSpreadRange = researchGate({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG"
}, { spreadBps: 0.7, orderFlow: missingFlow });
assert.equal(tightSpreadRange.allowed, true,
  "missing orderflow must not block a fresh locally confirmed range edge when execution spread is acceptable");

const priorityStart = source.indexOf("function adaptiveStrategyPriority(");
const priorityEnd = source.indexOf("\n__name(adaptiveStrategyPriority,", priorityStart);
assert.ok(priorityStart >= 0 && priorityEnd > priorityStart, "adaptive strategy priority helper must remain present");
const strategyPriority = new Function(source.slice(priorityStart, priorityEnd) +
  "; return adaptiveStrategyPriority;")();
const localStableCandidate = {
  symbolLimitReachRegime: { regime: "RANGE", observationWindowMinutes: 1440 },
  multiDayTrend: { direction: "LONG", strength: 0.5, availableHorizons: 6 },
  multiTimeframeComparison: { returns: { "15m": 0.1, "1h": 0.2, "4h": 0.3 } },
  side: "LONG"
};
assert.equal(strategyPriority({ ...localStableCandidate, strategy: "LIMIT_REACH_RANGE_REVERSAL" }), 0.06);
assert.equal(strategyPriority({ ...localStableCandidate, strategy: "1H_TREND+5M_PULLBACK+RECLAIM" }), 0.06);
assert.equal(strategyPriority({ ...localStableCandidate, strategy: "MULTIDAY_TREND_FOLLOWING" }), -0.06);
const localPumpCandidate = {
  multiDayTrend: { direction: "LONG", strength: 0.5, availableHorizons: 6 },
  multiTimeframeComparison: { returns: { "15m": 0.2, "1h": 0.3, "4h": 0.5 } },
  side: "LONG"
};
assert.equal(strategyPriority({ ...localPumpCandidate, strategy: "MULTIDAY_TREND_FOLLOWING" }), 0.08);
assert.equal(strategyPriority({ ...localPumpCandidate, strategy: "1H_TREND+5M_PULLBACK+RECLAIM" }), 0.04);
assert.equal(strategyPriority({ ...localPumpCandidate, strategy: "LIMIT_REACH_RANGE_REVERSAL" }), -0.06);
assert.equal(strategyPriority({ strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG" }), 0,
  "without stable or directional evidence there is no static strategy advantage");

console.log("PASS: empirically supported stale-flow, relative-volume, opposing-flow, spread and premium safeguards.");
console.log("PASS: strategy opportunity is balanced by per-symbol stable versus directional regime evidence.");
