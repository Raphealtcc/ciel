import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");
const start = source.indexOf("function analyzeMultiTimeframeMomentumContinuation(");
const end = source.indexOf("\nfunction evaluateBroadMarketPositionBias(", start);
assert.ok(start >= 0 && end > start, "momentum continuation function must exist");
const momentum = source.slice(start, end);
const qualityStart = source.indexOf("function evaluateSignalQuality(");
const qualityEnd = source.indexOf("\n__name(evaluateSignalQuality", qualityStart);
assert.ok(qualityStart >= 0 && qualityEnd > qualityStart, "signal quality function must exist");
const quality = source.slice(qualityStart, qualityEnd);

assert.ok(source.includes("CIEL_STRATEGY_FORECAST_CALIBRATION_V1"));
assert.ok(source.includes("CIEL_MTF_OPTIONAL_PULLBACK_TIMING_V1"));
assert.ok(quality.includes("let rangeForecastScore = 15"));
assert.ok(quality.includes("rangeForecastScore += f60"));
assert.ok(quality.includes("rangeForecastScore += fTrend"));
assert.ok(quality.includes("forecastScore = Math.max(8, Math.min(25, Math.round(rangeForecastScore)))"));
assert.ok(!quality.includes("forecastScore = f60 !== null && f60 <= -0.75 ? 12 : 17"));
assert.ok(!quality.includes("limitReachContextPenalty += 6"));
assert.ok(!quality.includes("limitReachContextPenalty += 3"));

assert.ok(momentum.includes("const entry = last1.c"), "entry should use freshest closed 1m reference");
assert.ok(momentum.includes("const pullbackReclaim = pullbackSeen && reclaimedOneMinuteEma && latestOneMinuteAligned"));
assert.ok(momentum.includes('timingQuality, timingConfidenceAdjustment, entryReferenceTimeframe: "1m"'));
assert.ok(momentum.includes("pullback/reclaim improves timing confidence but is optional"));
assert.ok(!momentum.includes("if (!pullbackReclaim)"));
assert.ok(!momentum.includes("PULLBACK_RECLAIM_REQUIRED"));
assert.ok(!momentum.includes("MTF_CONTINUATION_PULLBACK_REQUIRED"));

// Execute the extracted production functions with controlled evidence to verify
// that forecast context changes the Limit Reach score without adding a veto.
const evaluateSignalQuality = new Function(
  `const finite3=(v)=>v===null||v===undefined||v===""?null:Number.isFinite(Number(v))?Number(v):null;
  const isCounterTrend=(c)=>String(c?.strategy||"").includes("LIMIT_REACH");
  const structureEvidence=()=>({score:25,complete:true,detail:"test",missing:[]});
  const limitReachEmpiricalGate=()=>({allowed:true,variant:"INTRADAY_REPEATED_LEVEL",reason:null,breadthReady:true,broadUp:false,broadDown:false,up5Pct:50,up15Pct:50});
  const regimeEvidence=()=>({score:3,allowed:true,reason:"test"});
  const shadowHorizonMinutesForStrategy=()=>60;
  const clamp4=(v,min,max)=>Math.max(min,Math.min(max,v));
  ${quality}
  ; return evaluateSignalQuality;`
)();
const candidate = {
  strategy:"LIMIT_REACH_RANGE_REVERSAL", side:"LONG", stopPct:0.2, targetPct:0.6,
  mode:"RANGE_SCALP", holdMinutes:60, rangePositionEntryConfirmed:true,
  scoreComponents:["LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE",
    "LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"],
  edgeRejectionConfirmed:true
};
const market = {spreadBps:5,topDepthUsd:10000,volume:1e6,orderFlow:{status:"STALE"}};
const evaluate = (r5,r15,r60,trend) => evaluateSignalQuality({
  candidate, market,
  forecast:{medianReturnPct:r5,components:{return5mPct:r5,return15mPct:r15,return60mPct:r60,trendProjection5mPct:trend}}
});
const supportive = evaluate(0.2,0.3,0.9,0.4);
const mixed = evaluate(-0.15,-0.12,0.1,0.05);
const opposed = evaluate(-0.3,-0.4,-1.1,-0.5);
const forecastScore = (result) => result.components.find((item)=>item.key==="STATISTICAL_FORECAST").score;
assert.ok(forecastScore(supportive) > forecastScore(mixed));
assert.ok(forecastScore(mixed) > forecastScore(opposed));
assert.ok(supportive.allowed && mixed.allowed, "mixed evidence must remain eligible when the rest of the score supports it");

// Execute the momentum detector on a sustained trend with no completed 1m
// pullback/reclaim. It must still produce a candidate and use the 1m close.
const analyzeMomentum = new Function(`${momentum}; return analyzeMultiTimeframeMomentumContinuation;`)();
const now = 1_800_000_000_000;
const m5 = Array.from({length:90},(_,i)=>{
  const close=100*(1+0.00045*i), open=close/1.0003;
  return {open_ts_ms:now-(90-i)*300000,close_ts_ms:now-(89-i)*300000,
    open_price:open,high_price:close*1.00035,low_price:open*0.99965,close_price:close,volume:1000+(i>85?250:0)};
});
const m1 = Array.from({length:120},(_,i)=>{
  const close=100*(1+0.00045*66)*(1+0.00045/5*i), open=close/1.00015;
  return {open_ts_ms:now-(120-i)*60000,close_ts_ms:now-(119-i)*60000,
    open_price:open,high_price:close*1.0002,low_price:open*0.9998,close_price:close,volume:200};
});
const momentumCandidate = analyzeMomentum("TEST",m1,m5,now,{trendDirection:"LONG",bySymbol:{TEST:{relativeStrengthScore:1}}},[]);
assert.ok(momentumCandidate, "continuation must remain eligible without a pullback/reclaim");
assert.equal(momentumCandidate.entry,m1.at(-1).close_price);
assert.equal(momentumCandidate.chartEvidence.entryReferenceTimeframe,"1m");
assert.equal(momentumCandidate.chartEvidence.pullbackReclaim,false);

console.log("PASS: dynamic Limit Reach forecast calibration and optional 1m momentum timing behave as intended.");
