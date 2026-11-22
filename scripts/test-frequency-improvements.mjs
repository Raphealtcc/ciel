import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateSignalQuality } from "../src/signal-quality.js";
const worker=await readFile("reconstructed/patched-worker.js","utf8");
const p=worker.indexOf("function analyzeTrendPullbackEntry("), c=worker.indexOf("function analyzeCoreTrendContinuation(");
assert.ok(p>=0&&c>p,"both independent candidate detectors remain");
const pull=worker.slice(p,c);
assert.ok(pull.includes("latest.v>=averageVolume*0.65"));
assert.ok(pull.includes("latest.c>previous.c")&&pull.includes("latest.c<previous.c"));
assert.ok(pull.includes("m5[m5.length-2].c"));
assert.ok(pull.includes("stopPct<=0.45"));
const e=worker.indexOf("__name(analyzeCoreTrendContinuation",c);
const trend=worker.slice(c,e);
assert.ok(trend.includes("breakout.v>=averageVolume*0.80"));
assert.ok(trend.includes("(higherHighs||higherLows)")&&trend.includes("(lowerHighs||lowerLows)"));
assert.ok(trend.includes("stopPct<=0.45"));
assert.ok(!worker.includes("pullbackDirectionSubmittedThisCycle"));
assert.ok(worker.includes("ciel:advisor:duplicate:v1:"));
assert.ok(worker.includes("shouldSuppressDuplicateSignal"));
assert.ok(worker.includes("const maxProposalsPerCycle=5;"));
assert.ok(worker.includes("forecastChecks>=10"));
assert.ok(worker.includes("paperTradingEnabled && sizingLimits.feasible"));
assert.ok(worker.includes("sizingLimits.tradeRiskBudgetMon"));
assert.ok(worker.includes("sizingLimits.remainingPortfolioRiskMon"));
assert.ok(worker.includes("paperCash + 1e-9 < sizingMinimumMargin"));
assert.ok(!worker.includes("sharedVenueSizingEligible"));
const base={
 candidate:{symbol:"BTC",side:"LONG",entry:100,stopPct:0.25,targetPct:0.5,strategy:"5M_TREND_CONTINUATION+BREAKOUT_RETEST",mode:"TREND_HOLD",holdMinutes:180,regime:"TREND_UP",scoreComponents:["5M_EMA_TREND","5M_HIGHER_HIGHS_HIGHER_LOWS","5M_MACD_MOMENTUM","5M_RSI_MOMENTUM","5M_BREAKOUT_RETEST","5M_VOLUME_CONFIRMATION"]},
 forecast:{available:true,medianReturnPct:0.22,components:{return5mPct:0.15,return15mPct:0.22,return60mPct:0.35}},
 market:{spreadBps:3,topDepthUsd:8000,volume:5000000,funding:0.00001,premiumBps:2,oiChangePct:4},
 eventIntel:{marketImpact:"NEUTRAL"}
};
assert.equal(evaluateSignalQuality(base).allowed,true);
const thin=evaluateSignalQuality({...base,market:{...base.market,topDepthUsd:200}});
assert.equal(thin.allowed,false);
assert.ok(thin.vetoes.includes("TOP_DEPTH_BELOW_250_HARD_LIMIT"));
const spread=evaluateSignalQuality({...base,market:{...base.market,spreadBps:21}});
assert.equal(spread.allowed,false);
assert.ok(spread.vetoes.includes("SPREAD_ABOVE_HARD_LIMIT"));
console.log("PASS: frequency tuning, market-quality hard gates, duplicate protection and paper risk controls.");
