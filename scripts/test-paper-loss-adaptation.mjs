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
  adaptiveMarketFinitePositive: value => Number.isFinite(Number(value)) && Number(value) > 0,
});

const evaluator = extract("function evaluateAdaptiveMarketPosition2(", "__name(evaluateAdaptiveMarketPosition2");
vm.runInContext(evaluator + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);

const now = 1_800_000_000_000;
const falling = [100,99.9,100.1,99.9,100,99.8,99.7,99.6]
  .map((price, index) => ({ at: now - 8*180_000 + index*180_000, price }));
const earlyCut = context.evaluate({
  side:"LONG", entryPrice:100, currentPrice:99.2, stopPrice:98, targetPrice:105,
  trailProfile:"STRUCTURE", sampleLimit:24, sampleIntervalMs:180_000,
  state:{ history:falling, highWaterPrice:100, lowWaterPrice:99.3 },
  now:now - 30_000,
});
assert.equal(earlyCut.action,"CLOSE");
assert.equal(earlyCut.reason,"ADAPTIVE_EARLY_ADVERSE_CUT",
  "negative STRUCTURE positions must be eligible for the dedicated early-loss cut");

const profitable = context.evaluate({
  side:"LONG", entryPrice:100, currentPrice:100.8, stopPrice:98, targetPrice:105,
  trailProfile:"STRUCTURE", sampleLimit:24, sampleIntervalMs:180_000,
  state:{ history:[100,100.1,100.2,100.3,100.4,100.5,100.6,100.7].map((price,index)=>({at:now-8*180_000+index*180_000,price})), highWaterPrice:100.8 },
  now:now-30_000,
});
assert.notEqual(profitable.action,"CLOSE",
  "the paper-only early-loss path must not close a profitable STRUCTURE position");

const bias = extract("function evaluateBroadMarketPositionBias(", "__name(evaluateBroadMarketPositionBias");
vm.runInContext(bias + "\nglobalThis.evaluateBias = evaluateBroadMarketPositionBias;", context);
const reversalContext = {
  at:now,
  marketBreadth:{
    bySymbol:{BTC:{direction:"SHORT",oneMinuteDirection:"SHORT"}},
    multiTimeframeComparison:{bySymbol:{BTC:{returns:{"15m":-0.15,"1h":0.20,"4h":0.40}}}}
  },
  regime:{
    direction:"MIXED",confirmed:false,fifteenMinuteConflict:false,
    fifteenMinute:{direction:"SHORT",marketCount:18,breadthPct:83.3}
  }
};
const earlyReversal = context.evaluateBias({
  side:"LONG",symbol:"BTC",entryPrice:100,currentPrice:99.8,now,
  context:reversalContext,
  adaptive:{trailProfile:"STRUCTURE",closeScore:3,adverseStreak:2,trendPct:-0.20,momentumPct:-0.12}
});
assert.equal(earlyReversal?.action,"CLOSE",
  "confirmed 15m market reversal plus local deterioration must cut a losing structure position before 1h/4h fully reverse");
assert.equal(earlyReversal?.reason,"BROAD_MARKET_EARLY_REVERSAL_EXIT");

const stale = context.evaluateBias({
  side:"LONG",symbol:"BTC",entryPrice:100,currentPrice:99.8,now,
  context:{...reversalContext,at:now-7*60_000},
  adaptive:{trailProfile:"STRUCTURE",closeScore:3,adverseStreak:2,trendPct:-0.2,momentumPct:-0.12}
});
assert.equal(stale,null,"paper market context older than six minutes must be ignored");

const helperStart = source.indexOf("function isLateHighVolumeTrendEntry(");
const helperEnd = source.indexOf("\n}\n",helperStart);
assert.ok(helperStart>=0 && helperEnd>helperStart);
const helperCode = source.slice(helperStart,helperEnd+3);
vm.runInContext(helperCode + "\nglobalThis.isLateChase = isLateHighVolumeTrendEntry;",context);
const crowdedUp = {direction:"LONG",validCount:18,breadthPct:88.9};
assert.equal(context.isLateChase({side:"LONG",entryPrice:113,emaPrice:100,atr:10,relativeVolume:5,pullbackReclaim:false,market15m:crowdedUp,paperOnly:true}),true);
assert.equal(context.isLateChase({side:"LONG",entryPrice:113,emaPrice:100,atr:10,relativeVolume:5,pullbackReclaim:true,market15m:crowdedUp,paperOnly:true}),false);
assert.equal(context.isLateChase({side:"LONG",entryPrice:113,emaPrice:100,atr:10,relativeVolume:5,pullbackReclaim:false,market15m:crowdedUp,paperOnly:false}),false);
assert.equal(context.isLateChase({side:"SHORT",entryPrice:87,emaPrice:100,atr:10,relativeVolume:5,pullbackReclaim:false,market15m:{direction:"SHORT",validCount:18,breadthPct:88.9},paperOnly:true}),true);
assert.equal(context.isLateChase({side:"LONG",entryPrice:112,emaPrice:100,atr:10,relativeVolume:5,pullbackReclaim:false,market15m:crowdedUp,paperOnly:true}),false);

const checkStart=source.indexOf("async checkOpenPositions(now)");
const checkEnd=source.indexOf("\n  watchlist()",checkStart);
const paperCheck=source.slice(checkStart,checkEnd);
const liveManagerStart=source.indexOf("async function runLeverUpPositionManager(");
const paperManagerStart=source.indexOf("async function managePaperTrades(");
const liveManagerSource=source.slice(liveManagerStart,paperManagerStart);
assert.ok(liveManagerSource.includes("context: marketBreadthContext, now })"),
  "live manager retains its original context freshness default");
assert.ok(!liveManagerSource.includes("maxAgeMs: 360000"),
  "the longer context freshness must not alter live manager behaviour");
assert.ok(source.includes("maxAgeMs = 180000"),
  "the shared broad-bias helper keeps the original three-minute default");
assert.ok(paperCheck.includes("latestAdvisorScan?.paperMarketBreadthContext"),
  "paper manager must consume the preserved paper-only context");
assert.ok(source.includes("paperMarketBreadthContext: { at: now"),
  "final advisor snapshot must persist complete paper context");
assert.ok(source.includes("marketBreadthContext: marketBreadthContext")===false,
  "the paper context must not be aliased into live manager state");
assert.ok(source.includes("!liveMode") && source.includes("isLateHighVolumeTrendEntry"),
  "entry-chase guard must be scoped to paper mode");

const lastScanWrites = source.split('env.CIEL_STATE.put("ciel:advisor:last-scan"').length-1;
assert.equal(lastScanWrites,2,"preserve the existing transient live-context write and final advisor snapshot; do not add another write");
console.log("PASS: paper-only market context, structure loss exits, high-volume chase guard, and preserved live context handling.");
