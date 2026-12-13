import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");
function extract(name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing " + name);
  const candidates = [source.indexOf("\nfunction ", start + 10), source.indexOf("\nvar ", start + 10)].filter((n) => n > start);
  const end = Math.min(...candidates);
  assert.ok(Number.isFinite(end), "could not isolate " + name);
  return source.slice(start, end).trimEnd();
}
const momentum = extract("analyzeMultiTimeframeMomentumContinuation");
const limitReach = extract("analyzeLimitReachIntradayLevels");
const quality = extract("evaluateSignalQuality");
const structure = extract("structureEvidence");

assert.ok(momentum.includes("entryReferenceTimeframe"));
assert.ok(momentum.includes("pullbackReclaim"));
assert.ok(momentum.includes("relativeVolume <= 2.5"));
assert.ok(!momentum.includes("MTF_CONTINUATION_PULLBACK_REQUIRED"));
assert.ok(limitReach.includes("rejectionQualityScore"));
assert.ok(limitReach.includes("rejectionAgeAdjustment"));
assert.ok(limitReach.includes("limit-reach-intraday-repeated-level-v2"));
assert.ok(structure.includes("rejectionQualityAdjustment"));
assert.ok(quality.includes("let rangeForecastScore = 15"));
assert.ok(quality.includes("momentumBreadthAdjustment = stronglyOpposed ? -2"));
assert.ok(!quality.includes("forecastScore = f60 !== null && f60 <= -0.75 ? 12 : 17"));

const compiled = (name, code) => new Function("const __name=(f)=>f; const __name2=(f)=>f;" + code + "; return " + name + ";")();
const analyzeMomentum = compiled("analyzeMultiTimeframeMomentumContinuation", momentum);
compiled("analyzeLimitReachIntradayLevels", limitReach);

const evaluateStructure = new Function(
  "const __name=(f)=>f; const __name2=(f)=>f; const componentSet=(c)=>new Set(c.scoreComponents||[]); const REQUIRED_COMPONENTS={}; const finite=(v)=>v==null?null:Number(v); const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)); " +
  structure + "; return structureEvidence;"
)();
const structureCandidate = { strategy:"LIMIT_REACH_RANGE_REVERSAL", side:"LONG", scoreComponents:[
  "LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS","LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE",
  "LIMIT_REACH_CURRENT_RANGE_POSITION","LIMIT_REACH_CURRENT_EDGE_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET"
] };
assert.equal(evaluateStructure({...structureCandidate,rejectionQualityScore:0.1}).score,23);
assert.equal(evaluateStructure({...structureCandidate,rejectionQualityScore:0.9}).score,25);
assert.equal(evaluateStructure(structureCandidate).score,25);

const evaluateSignalQuality = new Function(
  "const __name=(f)=>f; const __name2=(f)=>f; const finite3=(v)=>v===null||v===undefined||v===\"\"?null:Number.isFinite(Number(v))?Number(v):null; " +
  "const isCounterTrend=(c)=>String(c?.strategy||\"\").includes(\"LIMIT_REACH\"); " +
  "const structureEvidence=()=>({score:25,complete:true,detail:\"test\",missing:[]}); " +
  "const limitReachEmpiricalGate=()=>({allowed:true,variant:\"INTRADAY_REPEATED_LEVEL\",reason:null,breadthReady:true,broadUp:false,broadDown:false,up5Pct:50,up15Pct:50}); " +
  "const regimeEvidence=()=>({score:3,allowed:true,reason:\"test\"}); const shadowHorizonMinutesForStrategy=()=>60; const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)); " +
  quality + "; return evaluateSignalQuality;"
)();
const lrCandidate = { strategy:"LIMIT_REACH_RANGE_REVERSAL", side:"LONG", stopPct:0.2, targetPct:0.6, mode:"RANGE_SCALP", holdMinutes:60, rangePositionEntryConfirmed:true, scoreComponents:structureCandidate.scoreComponents };
const market = { spreadBps:5, topDepthUsd:10000, volume:1e6, orderFlow:{status:"STALE"}, marketBreadth:{status:"READY",n5:16,n15:16,up5Pct:50,up15Pct:50} };
const evaluate = (r5,r15,r60,trend) => evaluateSignalQuality({candidate:lrCandidate,market,forecast:{medianReturnPct:r5,components:{return5mPct:r5,return15mPct:r15,return60mPct:r60,trendProjection5mPct:trend}}});
const positive = evaluate(0.2,0.3,0.9,0.4);
const mixed = evaluate(-0.05,0.02,0.1,0.05);
const opposed = evaluate(-0.25,-0.09,-0.8,-0.3);
const forecastScore = (x) => x.components.find((c)=>c.key==="STATISTICAL_FORECAST").score;
assert.ok(forecastScore(positive) > forecastScore(mixed) && forecastScore(mixed) > forecastScore(opposed));
assert.ok(positive.allowed && mixed.allowed, "mixed evidence must stay eligible without a new veto");

const now = 1_800_000_000_000;
const m5 = Array.from({length:90},(_,i)=>{ const close=100*(1+0.00045*i),open=close/1.0003; return {open_ts_ms:now-(90-i)*300000,close_ts_ms:now-(89-i)*300000,open_price:open,high_price:close*1.00035,low_price:open*0.99965,close_price:close,volume:1000+(i>85?250:0)}; });
const m1 = Array.from({length:120},(_,i)=>{ const close=100*(1+0.00045*66)*(1+0.00045/5*i),open=close/1.00015; return {open_ts_ms:now-(120-i)*60000,close_ts_ms:now-(119-i)*60000,open_price:open,high_price:close*1.0002,low_price:open*0.9998,close_price:close,volume:200}; });
const momentumCandidate = analyzeMomentum("TEST",m1,m5,now,{trendDirection:"LONG",bySymbol:{TEST:{relativeStrengthScore:1}}},[]);
assert.ok(momentumCandidate, "momentum continuation remains eligible without pullback");
assert.equal(momentumCandidate.entry,m1.at(-1).close_price);
assert.equal(momentumCandidate.chartEvidence.entryReferenceTimeframe,"1m");
assert.equal(momentumCandidate.chartEvidence.pullbackReclaim,false);

console.log("PASS: CIEL strategy expectancy calibration");
