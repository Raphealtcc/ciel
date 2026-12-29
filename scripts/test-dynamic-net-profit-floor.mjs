import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const source = await readFile("production/ciel2.worker.js", "utf8");
const start = source.indexOf("function evaluateAdaptiveMarketPosition2(");
const end = source.indexOf("__name(evaluateAdaptiveMarketPosition2", start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({ adaptiveMarketFinitePositive: v => Number.isFinite(Number(v)) && Number(v) > 0 });
vm.runInContext(source.slice(start, end) + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);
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
  currentPrice: 0.027815,
  state: { ...state, history: adverseHistory }
});
assert.equal(confirmedNegative.action,"CLOSE",
  "an armed profit floor breached after sustained adverse structure must close even if net PnL has slipped below breakeven");
assert.equal(confirmedNegative.reason,"CONFIRMED_TRAILING_PROFIT_REVERSAL_EXIT");
assert.equal(confirmedNegative.negativeProfitTrailReversalConfirmed,true);
const dogeNow = args.now + 60_000;
const dogeHistoryPrices = [100.10, 100.12, 100.14, 100.16, 100.18, 100.22, 100.25, 100.17];
const dogeHistory = dogeHistoryPrices.map((price, i) => ({
  at: dogeNow - (dogeHistoryPrices.length - i) * 180_000,
  price
}));
const severeGiveback = context.evaluate({
  side: "SHORT",
  entryPrice: 100,
  currentPrice: 100.28233112806033,
  stopPrice: 101,
  targetPrice: 98,
  state: {
    peakFavourablePct: 0.8512072816147631,
    lowWaterPrice: 99.14879271838524,
    highWaterPrice: 100,
    history: dogeHistory
  },
  now: dogeNow,
  trailProfile: "STRUCTURE",
  trailingStopBreached: true,
  sampleIntervalMs: 180_000,
  sampleLimit: 24
});
assert.equal(severeGiveback.action, "CLOSE",
  "a severe realised giveback with three deterioration signals should close before the hard stop");
assert.equal(severeGiveback.reason, "CONFIRMED_TRAILING_PROFIT_REVERSAL_EXIT");
assert.equal(severeGiveback.closeScore, 3);
assert.equal(severeGiveback.adverseStreak, 1);
assert.equal(severeGiveback.severeGivebackTrailReversalConfirmed, true);

const virtualHistoryPrices = [100.10, 100.11, 100.12, 100.13, 100.14, 100.15, 100.25, 100.24];
const virtualHistory = virtualHistoryPrices.map((price, i) => ({
  at: dogeNow - (virtualHistoryPrices.length - i) * 180_000,
  price
}));
const smallerUnconfirmedGiveback = context.evaluate({
  side: "SHORT",
  entryPrice: 100,
  currentPrice: 100.20879509170924,
  stopPrice: 101,
  targetPrice: 98,
  state: {
    peakFavourablePct: 0.48504705920142666,
    lowWaterPrice: 99.51495294079857,
    highWaterPrice: 100,
    history: virtualHistory
  },
  now: dogeNow,
  trailProfile: "STRUCTURE",
  trailingStopBreached: true,
  sampleIntervalMs: 180_000,
  sampleLimit: 24
});
assert.equal(smallerUnconfirmedGiveback.action, "HOLD",
  "a smaller giveback without a continuing adverse streak must not force an exit");
assert.equal(smallerUnconfirmedGiveback.severeGivebackTrailReversalConfirmed, false);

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
assert.ok(source.includes("negativeProfitTrailReversalConfirmed"));
console.log("PASS: unconfirmed negative-net trail breaches hold, confirmed thesis deterioration closes a breached profit floor, positive-net trail breaches await trend confirmation, and original hard stops retain priority.");
