import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const worker=await readFile(new URL("../production/ciel2.worker.js",import.meta.url),"utf8");
const allowAt=worker.indexOf("const actionableTrendStrategies = new Set("),groupsAt=worker.indexOf("const riskCandidatesBySymbol = new Map();");
assert.ok(allowAt>=0&&groupsAt>allowAt);
const cycleStart=worker.indexOf("async function runAdvisorCycle("),cycleEnd=worker.indexOf("__name(runAdvisorCycle",cycleStart);
const advisor=worker.slice(cycleStart,cycleEnd);
assert.ok(advisor.includes('new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"])'));
assert.ok(advisor.includes("const limitReachOutcomeProfile = null;"));
assert.ok(!advisor.includes("loadLimitReachPaperOutcomeProfile("));
assert.ok(!advisor.includes("syncLimitReachLearningMemory(env, Date.now(), 6, false, false)"));
assert.ok(advisor.includes("buildAdaptiveLearningProfile"));
assert.ok(worker.includes("var CYCLE = 5 * 6e4;")&&worker.includes("var PAPER_POSITION_CHECK_INTERVAL_MS = 15e3;"));
assert.ok(worker.includes("const paperSide = researchSide"));
const extract=(name,marker)=>{const st=worker.indexOf("function "+name+"("),en=worker.indexOf(marker,st);assert.ok(st>=0&&en>st,name);return worker.slice(st,en);};
const helpers=new Function(
 extract("shouldVetoAgainstBroadRegime",'__name(shouldVetoAgainstBroadRegime, "shouldVetoAgainstBroadRegime");')+"\n"+
 extract("hasHourlyStrictBroadRegimeOverride",'__name(hasHourlyStrictBroadRegimeOverride, "hasHourlyStrictBroadRegimeOverride");')+"\n"+
 extract("preferBroadRegimeCompatibleFeasibleCandidates",'__name(preferBroadRegimeCompatibleFeasibleCandidates, "preferBroadRegimeCompatibleFeasibleCandidates");')+"\nreturn {shouldVetoAgainstBroadRegime,hasHourlyStrictBroadRegimeOverride,preferBroadRegimeCompatibleFeasibleCandidates};")();
const bearish={confirmed:false,fiveMinute:{direction:"SHORT"}};
const long={candidate:{side:"LONG"},limits:{feasible:true}},short={candidate:{side:"SHORT"},limits:{feasible:true}};
assert.deepEqual(helpers.preferBroadRegimeCompatibleFeasibleCandidates([long,short],bearish),[short]);
assert.deepEqual(helpers.preferBroadRegimeCompatibleFeasibleCandidates([long],bearish),[long]);
const override={side:"LONG",strategy:"1H_TREND+5M_PULLBACK+RECLAIM",chartEvidence:{hourlyEma9:102,hourlyEma21:100,hourlyReturn6hPct:.2,ema9m5:101,ema21m5:100,reclaimType:"PREVIOUS_CANDLE_BREAK",volumeRatio:.9,touchVolumeRatio:1.2}};
assert.equal(helpers.hasHourlyStrictBroadRegimeOverride(override),true);
const strictItem={candidate:override,limits:{feasible:true}};
assert.deepEqual(helpers.preferBroadRegimeCompatibleFeasibleCandidates([strictItem,short],bearish),[strictItem,short]);
assert.equal(helpers.shouldVetoAgainstBroadRegime(long.candidate,bearish),true);
const mgrStart=worker.indexOf("function evaluateAdaptiveMarketPosition2("),mgrEnd=worker.indexOf('__name(evaluateAdaptiveMarketPosition2, "evaluateAdaptiveMarketPosition2");',mgrStart);
const manager=worker.slice(mgrStart,mgrEnd);
assert.ok(manager.includes("const profitFloorBreached =")&&manager.includes("// Negative-PnL-only counterfactual:")&&manager.includes("currentNetProfitPct <= 0"));
assert.ok(!worker.includes("INSERT OR REPLACE INTO market_context_snapshots"));
assert.ok(worker.includes("INSERT OR REPLACE INTO market_samples")&&worker.includes("INSERT OR IGNORE INTO market_candles"));
assert.ok(worker.includes("INSERT INTO market_candle_hourly_stats"));
new Function(worker.replace(/\nexport \{[\s\S]*?\n\};/,""));
console.log("PASS: entry ranking, no-new-veto fallback, strict hourly override, D1 write pruning and preserved position logic.");
