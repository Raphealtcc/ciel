import { readFile, writeFile } from "node:fs/promises";
const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
function patchFunction(name, replacements) {
  const start = source.indexOf("function " + name + "(");
  const markerAt = source.indexOf("__name(" + name, start);
  if (start < 0 || markerAt < 0) throw new Error("Missing function " + name);
  const end = source.indexOf("\n", markerAt);
  if (end < 0) throw new Error("Unterminated function " + name);
  let segment = source.slice(start, end);
  for (const [before, after, label] of replacements) {
    const count = segment.split(before).length - 1;
    if (count !== 1) throw new Error(label + ": expected one match, found " + count);
    segment = segment.replace(before, after);
  }
  source = source.slice(0, start) + segment + source.slice(end);
}
patchFunction("analyzeTrendPullbackEntry", [
  ["currentRsi<=58","currentRsi<=62","long reversal RSI"],
  ["currentRsi>=42","currentRsi>=38","short reversal RSI"],
  ["declinePct>=0.18","declinePct>=0.12","swing decline"],
  ["rallyPct>=0.18","rallyPct>=0.12","swing rally"],
  ["c.l<=swingLow+reversalAtr*0.45","c.l<=swingLow+reversalAtr*0.65","long reversal retest"],
  ["c.h>=swingHigh-reversalAtr*0.45","c.h>=swingHigh-reversalAtr*0.65","short reversal retest"],
  ["last5.c>last5.o&&last5.c>fivePriorHigh&&fast5>priorFast5","last5.c>last5.o&&last5.c>m5[m5.length-2].c&&fast5>priorFast5","long 5m confirmation"],
  ["last5.c<last5.o&&last5.c<fivePriorLow&&fast5<priorFast5","last5.c<last5.o&&last5.c<m5[m5.length-2].c&&fast5<priorFast5","short 5m confirmation"],
  ["latest.v>=averageVolume*0.8","latest.v>=averageVolume*0.65","pullback volume"],
  ["priorFast1+atr*0.25","priorFast1+atr*0.35","long pullback upper band"],
  ["priorFast1-atr*0.9","priorFast1-atr*1.2","long pullback lower band"],
  ["priorFast1-atr*0.25","priorFast1-atr*0.35","short pullback lower band"],
  ["priorFast1+atr*0.9","priorFast1+atr*1.2","short pullback upper band"],
  ["latest.c-fast1<=atr*1.5","latest.c-fast1<=atr*2.0","long extension"],
  ["fast1-latest.c<=atr*1.5","fast1-latest.c<=atr*2.0","short extension"],
  ["latest.c>previous.h","latest.c>previous.c","long reclaim"],
  ["latest.c<previous.l","latest.c<previous.c","short reclaim"],
]);
patchFunction("analyzeCoreTrendContinuation", [
  ["breakout.v>=averageVolume*1.05&&last.v>=averageVolume*0.65","breakout.v>=averageVolume*1.01&&last.v>=averageVolume*0.55","breakout volume"],
  ["higherHighs&&higherLows","(higherHighs||higherLows)","long swing structure"],
  ["lowerHighs&&lowerLows","(lowerHighs||lowerLows)","short swing structure"],
  ["rsi>=52&&rsi<=76&&histogram>0&&histogram>=priorHistogram","rsi>=50&&rsi<=80&&histogram>0","long momentum"],
  ["rsi>=24&&rsi<=48&&histogram<0&&histogram<=priorHistogram","rsi>=20&&rsi<=50&&histogram<0","short momentum"],
  ["breakout.c>resistance+atr*0.05","breakout.c>resistance","long breakout overshoot"],
  ["last.l<=resistance+atr*0.2&&last.l>=resistance-atr*0.4","last.l<=resistance+atr*0.35&&last.l>=resistance-atr*0.6","long retest band"],
  ["breakout.c<support-atr*0.05","breakout.c<support","short breakout overshoot"],
  ["last.h>=support-atr*0.2&&last.h<=support+atr*0.4","last.h>=support-atr*0.35&&last.h<=support+atr*0.6","short retest band"],
]);
function replaceOnce(before, after, label) {
  const count=source.split(before).length-1;
  if(count!==1)throw new Error(label+": expected one match, got "+count);
  source=source.replace(before,after);
}
replaceOnce('  const pullbackDirectionSubmittedThisCycle = new Set();\n',"","remove cross-market pullback throttle");
replaceOnce("    if (candidate.strategy === \"5M_TREND+1M_PULLBACK+RECLAIM\" && pullbackDirectionSubmittedThisCycle.has(candidate.side)) {\n      scanDiagnostics.push({symbol:candidate.symbol,strategy:candidate.strategy,reason:\"CORRELATED_PULLBACK_DIRECTION_ALREADY_SUBMITTED_THIS_CYCLE\"});\n      continue;\n    }\n","","allow pullback opportunities across markets");
replaceOnce('      if (candidate.strategy === "5M_TREND+1M_PULLBACK+RECLAIM") pullbackDirectionSubmittedThisCycle.add(candidate.side);\n',"","remove global pullback lock update");
replaceOnce("const maxProposalsPerCycle=3;","const maxProposalsPerCycle=5;","raise bounded proposal capacity");
replaceOnce("if(forecastChecks>=6)","if(forecastChecks>=10)","raise bounded review capacity");
replaceOnce("coreForecastChecks>=Math.min(3,coreTrendCandidateCount)","coreForecastChecks>=Math.min(4,coreTrendCandidateCount)","reserve four core review slots");
replaceOnce("otherForecastChecks>=6-Math.min(3,coreTrendCandidateCount)","otherForecastChecks>=10-Math.min(4,coreTrendCandidateCount)","preserve watchlist review capacity");
await writeFile(file,source);
console.log("Applied targeted candidate-frequency improvements; per-market duplicate checks, market-quality gates, paper sizing and risk controls remain intact.");
