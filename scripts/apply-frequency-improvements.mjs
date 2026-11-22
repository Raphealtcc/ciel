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
console.log("Applied bounded fair-scheduling improvements only; original strategy detector conditions and all quality gates remain unchanged.");
