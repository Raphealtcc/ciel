import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("production/ciel2.worker.js", "utf8");
const extract = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, "could not extract " + start);
  return source.slice(a, b);
};
const context = vm.createContext({
  adaptiveMarketFinitePositive: value => Number.isFinite(Number(value)) && Number(value) > 0
});

const evaluatorSource = extract(
  "function evaluateAdaptiveMarketPosition2(",
  '__name(evaluateAdaptiveMarketPosition2, "evaluateAdaptiveMarketPosition2");'
);
assert.ok(!evaluatorSource.includes("paperThesisStatus"), "the original position evaluator must not depend on the new paper thesis experiment");
assert.ok(!source.includes("resolvePaperThesisStatus"), "the added paper thesis evaluator must be fully removed");
assert.ok(!source.includes("paperProfitTake"), "the added automatic thesis-based profit-take path must be removed");

vm.runInContext(evaluatorSource + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);

const hardStop = context.evaluate({
  side:"LONG", entryPrice:100, currentPrice:97, stopPrice:98,
  trailProfile:"STRUCTURE", now:1_800_000_000_000
});
assert.equal(hardStop.action,"CLOSE");
assert.equal(hardStop.reason,"HARD_STOP_TRIGGERED",
  "the original hard stop retains priority");

const now=1_800_000_000_000;
const decliningHistory=[103,102.8,102.5,102.2,101.9,101.6,101.3,100.5]
  .map((price,index)=>({at:now-8*180_000+index*180_000,price}));
const profitReversal=context.evaluate({
  side:"LONG",entryPrice:100,currentPrice:100.5,stopPrice:98,targetPrice:110,
  trailProfile:"STRUCTURE",sampleLimit:24,sampleIntervalMs:180_000,now,
  state:{history:decliningHistory,highWaterPrice:103,lowWaterPrice:100.5,peakFavourablePct:3}
});
assert.equal(profitReversal.action,"CLOSE");
assert.equal(profitReversal.reason,"CONFIRMED_TRAILING_PROFIT_REVERSAL_EXIT",
  "the original multi-sample profit-reversal rule must remain responsible for a manager-initiated winner exit");

const managerStart=source.indexOf("async function managePaperTrades(");
const managerEnd=source.indexOf("\nfunction ",managerStart+40);
assert.ok(managerStart>=0 && managerEnd>managerStart);
const paperManager=source.slice(managerStart,managerEnd);
assert.ok(!paperManager.includes("paperThesis"),"paper manager must no longer supply higher-timeframe thesis status");
assert.ok(paperManager.includes("evaluateAdaptiveMarketPosition2({"),"paper manager must retain the original adaptive evaluator");

console.log("PASS: thesis-aware position-manager experiment is reverted; original hard-stop and multi-sample profit-reversal rules remain.");
