import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const source = await readFile("production/ciel2.worker.js", "utf8");
const helperStart = source.indexOf("function evaluatePositivePositionHandler2(");
const start = source.indexOf("function evaluateAdaptiveMarketPosition2(");
const end = source.indexOf("__name(evaluateAdaptiveMarketPosition2", start);
assert.ok(helperStart >= 0 && start > helperStart && end > start);
const context = vm.createContext({
  adaptiveMarketFinitePositive: v => Number.isFinite(Number(v)) && Number(v) > 0,
  __name: fn => fn,
  __name2: fn => fn,
});
vm.runInContext(source.slice(helperStart, end) + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);
const state = {dynamicNetProfitProtectionArmed:true,dynamicNetProfitPeakPct:0.25251185941206067,dynamicNetProfitFloorPct:0.0757535578236182,dynamicNetProfitStopPrice:0.02778823654403679,peakFavourablePct:0.3125,highWaterPrice:0.027826,lowWaterPrice:0.02773904375};
const args = {side:"SHORT",entryPrice:0.027826,stopPrice:0.027890826,trailingStopBreached:true,state,trailProfile:"STRUCTURE",now:1_800_000_000_000};
const negative = context.evaluate({...args,currentPrice:0.027815});
assert.equal(negative.action,"HOLD");
assert.equal(negative.reason,"PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN_HOLD");
const adverseHistory = Array.from({ length: 8 }, (_, i) => ({
  at: args.now - (8 - i) * 45_000,
  price: 0.02774 + i * 0.00001
}));
const confirmedNegative = context.evaluate({
  ...args,
  stopPrice: 0,
  currentPrice: 0.027815,
  state: { ...state, history: adverseHistory }
});
assert.equal(confirmedNegative.action,"HOLD",
  "an armed profit trail that has slipped below net breakeven must not invoke the reverted negative-net profit-trail experiment");
assert.equal(confirmedNegative.reason,"PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN_HOLD");
assert.equal("negativeProfitTrailReversalConfirmed" in confirmedNegative,false);
assert.equal("severeGivebackTrailReversalConfirmed" in confirmedNegative,false);

const severeGiveback = context.evaluate({
  side: "SHORT",
  entryPrice: 100,
  currentPrice: 100.28233112806033,
  stopPrice: 0,
  targetPrice: 98,
  state: {
    peakFavourablePct: 0.8512072816147631,
    dynamicNetProfitProtectionArmed: true,
    dynamicNetProfitPeakPct: 0.7912072816147631,
    dynamicNetProfitFloorPct: 0.23736218448442892,
    dynamicNetProfitStopPrice: 99.6,
    lowWaterPrice: 99.14879271838524,
    highWaterPrice: 100,
    history: [100.10,100.12,100.14,100.16,100.18,100.22,100.25,100.17].map((price,i)=>({
      at: args.now + 60_000 - (8-i)*180_000, price
    }))
  },
  now: args.now + 60_000,
  trailProfile: "STRUCTURE",
  trailingStopBreached: true,
  sampleIntervalMs: 180_000,
  sampleLimit: 24
});
assert.equal(severeGiveback.action,"HOLD",
  "a negative-net severe giveback must not be closed by the reverted experimental trail logic");
assert.equal(severeGiveback.reason,"PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN_HOLD");
assert.equal("severeGivebackTrailReversalConfirmed" in severeGiveback,false);

const hard = context.evaluate({...args,currentPrice:0.0279});
assert.equal(hard.action,"CLOSE");
assert.equal(hard.reason,"HARD_STOP_TRIGGERED");
const positive = context.evaluate({...args,currentPrice:0.02778});
assert.equal(positive.action,"UPDATE_LEVELS");
assert.equal(positive.reason,"DYNAMIC_NET_PROFIT_TRAIL");
const smallPositive = context.evaluate({...args,currentPrice:0.027805});
assert.equal(smallPositive.action,"HOLD");
assert.equal(smallPositive.reason,"PROFIT_TRAIL_BREACH_PENDING_TREND_CONFIRMATION");
assert.ok(source.includes('reason === "PROFIT_LOCKED_TRAILING_STOP" && pnlMon <= 0 && !initialStopHit'));
assert.ok(source.includes('reason: "PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN_HOLD"'));
assert.ok(!source.includes("negativeProfitTrailReversalConfirmed"));
assert.ok(!source.includes("severeGivebackTrailReversalConfirmed"));
console.log("PASS: negative-net profit-trail experiments are reverted; positive-net profit protection and original hard stops retain priority.");
