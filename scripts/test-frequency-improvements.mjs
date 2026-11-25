import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateSignalQuality } from "../src/signal-quality.js";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
const quality = await readFile("src/signal-quality.js", "utf8");
const limit = await readFile("src/limit-reach.js", "utf8");

assert.ok(quality.includes('strategy.includes("PULLBACK") ? 76'));
assert.ok(quality.includes('strategy.includes("CONTINUATION") ? 76'));
assert.ok(quality.includes('strategy.includes("SWING_REVERSAL") ? 78'));
const p = worker.indexOf("function analyzeTrendPullbackEntry("), c = worker.indexOf("function analyzeCoreTrendContinuation(");
assert.ok(p >= 0 && c > p);
const pull = worker.slice(p, c);
const compactPull = pull.replace(/\s+/g, "");
assert.ok(compactPull.includes("currentRsi<=62") && compactPull.includes("currentRsi>=38"));
assert.ok(compactPull.includes("declinePct>=0.12") && compactPull.includes("rallyPct>=0.12"));
assert.ok(compactPull.includes("Math.max(averageVolume*0.35,touchAverageVolume*1.10)"), "the reclaim must have a 35% baseline floor and 10% pickup over the actual pullback touch");
assert.ok(compactPull.includes("fast5>slow5") && compactPull.includes("fast5<slow5") && compactPull.includes("last5.c>slow5") && compactPull.includes("last5.c<slow5"), "5m EMA9/EMA21 retain directional confirmation; the separate early-recovery regression verifies continuation handling");
assert.ok(compactPull.includes("latest.c-fast1<=atr*2.0") && compactPull.includes("fast1-latest.c<=atr*2.0"));
assert.ok(compactPull.includes("stopPct<=0.45"));
const end = worker.indexOf("__name(analyzeCoreTrendContinuation", c), trend = worker.slice(c, end);
assert.ok(trend.includes("const breakoutWindow=rows.slice(-6,-1)"), "continuation may recognize a recent breakout followed by a later retest");
assert.ok(trend.includes("longBreakoutCandle.v>=averageVolume*1.05") && trend.includes("shortBreakoutCandle.v>=averageVolume*1.05"), "the breakout candle itself must confirm volume");
assert.ok(!trend.includes("last.v>=averageVolume*0.65"), "the later retest is not incorrectly required to repeat breakout volume");
assert.ok(trend.includes("higherHighs&&higherLows") && trend.includes("lowerHighs&&lowerLows"));
assert.ok(trend.includes("rsi>=52&&rsi<=76") && trend.includes("rsi>=24&&rsi<=48"));
assert.ok(worker.includes("analyzeCoreTrendContinuation(sym,candles.five,now,scanDiagnostics)"), "eligible markets must run the independent 5m continuation detector with rejection diagnostics");
assert.ok(worker.includes("candles.five.length<40") || worker.includes("candles.five.length < 40"), "5m trend strategies must retain the closed-candle history gate");
assert.ok(worker.includes("analyzeCandleLevelReversal") && worker.includes("MULTI_MARKET_LEVEL_SWEEP_RECLAIM"), "Level Sweep remains an eligible independent candidate generator");
assert.ok(worker.includes("dayLow") && worker.includes("priorHourLow"), "Level Sweep retains its existing 24h and prior-hour liquidity levels");
assert.ok(worker.includes("ciel:advisor:duplicate:v1:") && worker.includes("REPEATED_SETUP_SUPPRESSED"), "duplicate suppression remains in place without a cross-market strategy lock");
assert.ok(worker.includes("paperTradingEnabled && sizingLimits.feasible"));
assert.ok(limit.includes("pivot.index - group.lastIndex < 3"));
assert.ok(limit.includes("observationMinutes: 90") && limit.includes("observationWindows: 3"));
assert.ok(limit.includes("reassessmentMinutes: 30"));
assert.ok(limit.includes("REPEAT_VALID_OCCURRENCES"));
assert.ok(limit.includes("body * 0.30"));
assert.ok(limit.includes("targetPct >= stopPct * 1.35"));
const base = {
  candidate: { symbol:"BTC",side:"LONG",entry:100,stopPct:0.25,targetPct:0.5,strategy:"5M_TREND_CONTINUATION+BREAKOUT_RETEST",mode:"TREND_HOLD",holdMinutes:180,regime:"TREND_UP",scoreComponents:["5M_EMA_TREND","5M_RANGE_BREAKOUT","5M_BREAKOUT_RETEST","VOLUME_CONFIRMATION"] },
  forecast:{available:true,medianReturnPct:0.22,components:{return5mPct:0.15,return15mPct:0.22,return60mPct:0.35}},
  market:{spreadBps:3,topDepthUsd:8000,volume:5000000,funding:0.00001,premiumBps:2,oiChangePct:4},
  eventIntel:{marketImpact:"NEUTRAL"}
};
assert.equal(evaluateSignalQuality(base).allowed,true);
assert.equal(evaluateSignalQuality({...base,market:{...base.market,topDepthUsd:200}}).allowed,false);
assert.equal(evaluateSignalQuality({...base,market:{...base.market,spreadBps:21}}).allowed,false);
console.log("PASS: current strategy detector tolerances, independent candidates, fair scheduling, hard market vetoes and paper risk checks remain.");
