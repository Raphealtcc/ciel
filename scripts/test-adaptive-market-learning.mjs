import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
const source=await readFile("reconstructed/patched-worker.js","utf8");
const helperStart=source.indexOf("function buildAdaptiveLearningProfile");
const advisorStart=source.indexOf("async function runAdvisorCycle",helperStart);
assert.ok(helperStart>=0&&advisorStart>helperStart);
const trendSetDeclaration=source.indexOf("const trendEntryMarketSet = new Set(",advisorStart);
const firstTrendSetReference=source.indexOf("trendEntryMarketSet",advisorStart);
assert.equal(firstTrendSetReference,trendSetDeclaration + "const ".length,"trendEntryMarketSet must be initialized at the start of runAdvisorCycle before any use");
const context=vm.createContext({
  __name(){},
  anchoredReturn(points,minutes){
    const last=points[points.length-1],target=last.t-minutes*60000;
    let base=null;
    for(let i=points.length-2;i>=0;i--)if(points[i].t<=target){base=points[i];break;}
    return base&&base.p>0?(last.p/base.p-1)*100:null;
  },
  emaTimed(points,period){
    if(points.length<period)return NaN;
    const k=2/(period+1);let value=points[0].p;
    for(let i=1;i<points.length;i++)value=points[i].p*k+value*(1-k);
    return value;
  },
  classifyMarketRegime(points,r5,r15,r60,e20,e50){
    const recent=points.filter(p=>p.t>=points[points.length-1].t-30*60000).slice(-40);
    let path=0;for(let i=1;i<recent.length;i++)path+=Math.abs((recent[i].p/recent[i-1].p-1)*100);
    const efficiency=path>0?Math.abs((recent[recent.length-1].p/recent[0].p-1)*100)/path:0;
    return {efficiency,emaGapPct:e50>0?Math.abs(e20/e50-1)*100:0};
  }
});
vm.runInContext(source.slice(helperStart,advisorStart)+"\nglobalThis.learningTests={buildAdaptiveLearningProfile,adaptiveCandidateMultiplier,adaptiveStrategyPriority,analyzeCoreTrendContinuation,analyzeHourlyTrendPullback};",context);
const {buildAdaptiveLearningProfile,adaptiveCandidateMultiplier,adaptiveStrategyPriority,analyzeCoreTrendContinuation,analyzeHourlyTrendPullback}=context.learningTests;
const now=1800000000000;
const trade=(i,pnl,mode="TREND_HOLD",symbol="BTC",strategy=mode,side="LONG",regime="TREND_UP")=>({status:"CLOSED",closedAtMs:now-i*60000,signalId:"s"+i,symbol,mode,strategy,side,regime,netPnlMon:pnl,marginMon:10,bestFavorableMovePct:Math.max(0,pnl),closeReason:pnl>0?"TAKE_PROFIT":"STOP_LOSS"});
const weakRecent=buildAdaptiveLearningProfile(Array.from({length:24},(_,i)=>trade(i,-2,"TREND_HOLD","BTC","MULTI_MARKET_LEVEL_SWEEP_RECLAIM","SHORT","LEVEL_REVERSAL")),now);
assert.ok(weakRecent.byStrategy.MULTI_MARKET_LEVEL_SWEEP_RECLAIM && weakRecent.bySide.SHORT && weakRecent.byRegime.LEVEL_REVERSAL);
const weakFactor=adaptiveCandidateMultiplier(weakRecent,{symbol:"BTC",mode:"TREND_HOLD",strategy:"MULTI_MARKET_LEVEL_SWEEP_RECLAIM",side:"SHORT",regime:"LEVEL_REVERSAL"});
assert.ok(weakFactor<0.9 && weakFactor>=0.70);
const strongRecent=buildAdaptiveLearningProfile(Array.from({length:24},(_,i)=>trade(i,2,"TREND_HOLD","PUMP","TREND+MOMENTUM+BREAKOUT","LONG","TREND_UP")),now);
const strongFactor=adaptiveCandidateMultiplier(strongRecent,{symbol:"PUMP",mode:"TREND_HOLD",strategy:"TREND+MOMENTUM+BREAKOUT",side:"LONG",regime:"TREND_UP"});
assert.ok(strongFactor>1.05 && strongFactor<=1.30);
const tokenNeutralProfile = {
  bySymbol: { BTC: { trades: 24, multiplier: 0.70 }, SOL: { trades: 24, multiplier: 1.30 } },
  bySymbolStrategy: { "BTC|5M_TREND+1M_PULLBACK+RECLAIM": { trades: 24, multiplier: 0.70 }, "SOL|5M_TREND+1M_PULLBACK+RECLAIM": { trades: 24, multiplier: 1.30 } },
  byStrategy: {}, byMode: {}, bySide: {}, byRegime: {},
};
const btcTokenFactor = adaptiveCandidateMultiplier(tokenNeutralProfile,{symbol:"BTC",mode:"TREND_HOLD",strategy:"5M_TREND+1M_PULLBACK+RECLAIM",side:"LONG",regime:"TREND_UP"});
const solTokenFactor = adaptiveCandidateMultiplier(tokenNeutralProfile,{symbol:"SOL",mode:"TREND_HOLD",strategy:"5M_TREND+1M_PULLBACK+RECLAIM",side:"LONG",regime:"TREND_UP"});
assert.equal(btcTokenFactor,solTokenFactor,"market-level and symbol/strategy results must not create token preferences");
const insufficient=buildAdaptiveLearningProfile(Array.from({length:7},(_,i)=>trade(i,1)),now);
assert.equal(adaptiveCandidateMultiplier(insufficient,{symbol:"BTC",mode:"TREND_HOLD"}),1);
const profitable=buildAdaptiveLearningProfile(Array.from({length:20},(_,i)=>trade(i,1)),now);
const good=adaptiveCandidateMultiplier(profitable,{symbol:"BTC",mode:"TREND_HOLD"});
assert.ok(good>1&&good<=1.30);
const losing=buildAdaptiveLearningProfile(Array.from({length:20},(_,i)=>trade(i,-1)),now);
const bad=adaptiveCandidateMultiplier(losing,{symbol:"BTC",mode:"TREND_HOLD"});
assert.ok(bad<1&&bad>=0.70);
assert.ok(adaptiveStrategyPriority({strategy:"MULTI_MARKET_LEVEL_SWEEP_RECLAIM"})>adaptiveStrategyPriority({strategy:"1H_TREND+5M_PULLBACK+RECLAIM"}));
assert.ok(adaptiveStrategyPriority({strategy:"1H_TREND+5M_PULLBACK+RECLAIM"})>adaptiveStrategyPriority({strategy:"LIMIT_REACH_RANGE_REVERSAL"}));
assert.ok(adaptiveStrategyPriority({strategy:"LIMIT_REACH_RANGE_REVERSAL"})>adaptiveStrategyPriority({strategy:"5M_TREND+1M_PULLBACK+RECLAIM"}));
assert.ok(adaptiveStrategyPriority({strategy:"5M_TREND+1M_PULLBACK+RECLAIM"})>adaptiveStrategyPriority({strategy:"5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST"}));
assert.ok(source.includes("candidate.strategyPriority=adaptiveStrategyPriority(candidate)"),"strategy performance preference must affect ranking only");
assert.ok(source.includes("candidate.feeAdjustedRewardRisk"),"candidate ranking must account for net reward/risk after round-trip fees");
assert.ok(source.includes("const netRewardPct=targetPct-0.06,netRiskPct=stopPct+0.06"),"ranking must account for 3 bps entry and exit fees");
assert.ok(source.includes('"BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL", ...configuredWatchSymbols(env.WATCH_SYMBOLS)]'));
assert.ok(source.includes("rotatedSymbols") && source.includes("symbolReviewRank"), "all symbols must be scanned in a rotating order without token ranking");
assert.ok(source.includes('const trendEntryMarketSet = new Set(["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"])'));
assert.ok(!source.includes("signal.confidence >= minimumConfidence"));
assert.ok(!source.includes("scalp.confidence >= minimumConfidence"));
assert.ok(!source.includes("continuation.confidence >= minimumConfidence"));
assert.ok(source.includes("Math.max(0.08, candidate.stopPct * 0.30)"));
assert.ok(source.includes("stronglyOpposed"));
assert.ok(source.includes('candidate.mode === "TREND_HOLD"'));
assert.ok(source.includes("candidate.rsi < 10") && source.includes("candidate.rsi > 90"));
assert.ok(source.includes("marketOrderOffset:symbolRotationOffset") && !source.includes("preferredGroup"), "no token group may receive extra review cycles");
assert.ok(source.includes("const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies)"), "all strategies must be reviewed by a rotating strategy queue");
assert.ok(source.includes("primaryStrategyOrder = [\"MULTI_MARKET_LEVEL_SWEEP_RECLAIM\",\"1H_TREND+5M_PULLBACK+RECLAIM\",\"LIMIT_REACH_RANGE_REVERSAL\",\"5M_TREND+1M_PULLBACK+RECLAIM\"]"));
assert.ok(source.includes("for (const baseSignal of baseSignals)"), "base strategies must be considered on every eligible symbol");
assert.ok(!source.includes("coreMarketSet"), "no token-specific core market filter may remain");
assert.ok(source.includes("1M_SWING_REVERSAL+RECLAIM"));
assert.ok(source.includes("var CYCLE = 10 * 60e3;"));
assert.ok(source.includes("scanSnapshot"));
assert.ok(source.includes('"INSUFFICIENT_CLOSED_CANDLE_HISTORY"'));

function trendCandles(direction) {
  const rows=[];
  for(let i=0;i<45;i++){
    // Alternating swing highs/lows create a genuine, steadily rising/falling structure.
    const base=100+direction*i*0.025+direction*0.10*Math.sin(i*Math.PI/2);
    rows.push({
      open_ts_ms:now-(45-i)*300e3,
      close_ts_ms:now-(44-i)*300e3-60e3,
      open_price:base-direction*0.015,
      high_price:base+0.02,
      low_price:base-0.02,
      close_price:base+direction*0.015,
      volume:100
    });
  }
  const range=rows.slice(20,40);
  const level=direction>0?Math.max(...range.map(c=>c.high_price)):Math.min(...range.map(c=>c.low_price));
  if(direction>0){
    rows[43]={...rows[43],open_price:level+0.02,high_price:level+0.07,low_price:level+0.01,close_price:level+0.055,volume:200};
    rows[44]={...rows[44],open_price:level+0.065,high_price:level+0.11,low_price:level-0.005,close_price:level+0.095,volume:120};
  } else {
    rows[43]={...rows[43],open_price:level-0.02,high_price:level-0.01,low_price:level-0.07,close_price:level-0.055,volume:200};
    rows[44]={...rows[44],open_price:level-0.065,high_price:level+0.005,low_price:level-0.11,close_price:level-0.095,volume:120};
  }
  return rows;
}
const continuationLong=analyzeCoreTrendContinuation("BTC",trendCandles(1),now);
const continuationShort=analyzeCoreTrendContinuation("ETH",trendCandles(-1),now);
assert.equal(continuationLong?.side,"LONG");
assert.equal(continuationShort?.side,"SHORT");
assert.equal(continuationLong?.mode,"TREND_HOLD");
assert.ok(continuationLong.stopPct<=0.45&&continuationShort.stopPct<=0.45);
const lowerVolumeRetest = trendCandles(1);
lowerVolumeRetest[44] = {...lowerVolumeRetest[44], volume:30};
assert.equal(analyzeCoreTrendContinuation("BTC",lowerVolumeRetest,now)?.side,"LONG","a volume-confirmed breakout must remain eligible when the later retest has lower volume");
assert.equal(analyzeCoreTrendContinuation("BTC",trendCandles(1).slice(0,20),now),null);
function momentumContinuationCandles(direction) {
  const rows=[],start=now-60*300e3;
  for(let i=0;i<60;i++){
    let close,open,high,low,volume=100;
    if(i<35){
      close=100+i*0.03;open=close-0.01;high=close+0.025;low=open-0.025;
    }else if(i<56){
      close=101.02+((i%3)-1)*0.01;open=close-0.005;high=close+0.10;low=open-0.10;
    }else if(i<59){
      close=101.05+(i-56)*0.01;open=close-0.005;high=101.17;low=101.00;
    }else{
      close=101.40;open=101.20;high=101.45;low=101.18;volume=180;
    }
    rows.push({open_ts_ms:start+i*300e3,close_ts_ms:start+(i+1)*300e3,open_price:open,high_price:high,low_price:low,close_price:close,volume});
  }
  if(direction<0)return rows.map(c=>({...c,open_price:200-c.open_price,high_price:200-c.low_price,low_price:200-c.high_price,close_price:200-c.close_price}));
  return rows;
}
const momentumDebugLong=analyzeCoreTrendContinuation("HYPE",momentumContinuationCandles(1),now);
const momentumDebugShort=analyzeCoreTrendContinuation("SOL",momentumContinuationCandles(-1),now);
console.log("DEBUG_CONTINUATION_ANALYZER", JSON.stringify({
  functionSource: String(analyzeCoreTrendContinuation).slice(0,1600),
  long: momentumDebugLong,
  short: momentumDebugShort,
  fixtureLast: momentumContinuationCandles(1).slice(-5)
}));
const momentumLong=analyzeCoreTrendContinuation("HYPE",momentumContinuationCandles(1),now);
const momentumShort=analyzeCoreTrendContinuation("SOL",momentumContinuationCandles(-1),now);
assert.equal(momentumLong?.side,"LONG","strong 5m bullish continuation must not require a separate retest");
assert.equal(momentumShort?.side,"SHORT","strong 5m bearish continuation must not require a separate retest");
assert.equal(momentumLong?.strategy,"5M_TREND_CONTINUATION+BREAKOUT_RETEST");
assert.ok(momentumLong.stopPct>0&&momentumLong.stopPct<=0.45&&momentumLong.targetPct>=momentumLong.stopPct*1.8);
const momentumLowVolume=momentumContinuationCandles(1);
momentumLowVolume[59].volume=30;
assert.equal(analyzeCoreTrendContinuation("HYPE",momentumLowVolume,now),null,"momentum continuation must reject a low-volume breakout");


function hourlyPullbackCandles(direction) {
  const rows=[],start=now-300*300e3;
  for(let i=0;i<300;i++){
    const close=100+direction*i*0.03,open=close-direction*0.01;
    rows.push({open_ts_ms:start+i*300e3,close_ts_ms:start+(i+1)*300e3,open_price:open,high_price:Math.max(open,close)+0.05,low_price:Math.min(open,close)-0.05,close_price:close,volume:100});
  }
  const ema=(values,p)=>{const k=2/(p+1);let v=values[0];for(let i=1;i<values.length;i++)v=values[i]*k+v*(1-k);return v;};
  const priorFast=ema(rows.slice(-80,-2).map(x=>x.close_price),9);
  if(direction>0){
    rows[298]={...rows[298],open_price:priorFast+0.03,high_price:priorFast+0.04,low_price:priorFast-0.10,close_price:priorFast-0.02,volume:50};
    rows[299]={...rows[299],open_price:priorFast-0.02,high_price:priorFast+0.16,low_price:priorFast-0.04,close_price:priorFast+0.12,volume:60};
  }else{
    rows[298]={...rows[298],open_price:priorFast-0.03,high_price:priorFast+0.10,low_price:priorFast-0.04,close_price:priorFast+0.02,volume:50};
    rows[299]={...rows[299],open_price:priorFast+0.02,high_price:priorFast+0.04,low_price:priorFast-0.16,close_price:priorFast-0.12,volume:60};
  }
  return rows;
}
const hourlyLong=analyzeHourlyTrendPullback("BTC",hourlyPullbackCandles(1),now);
const hourlyShort=analyzeHourlyTrendPullback("ETH",hourlyPullbackCandles(-1),now);
function emergingHourlyPullbackCandles() {
  const rows=[],start=now-300*300e3;
  for(let i=0;i<300;i++){
    const close=i<228?150-i*0.05:(150-227*0.05)+(i-228)*0.07;
    const open=close-0.03;
    rows.push({open_ts_ms:start+i*300e3,close_ts_ms:start+(i+1)*300e3,open_price:open,high_price:Math.max(open,close)+0.07,low_price:Math.min(open,close)-0.07,close_price:close,volume:100});
  }
  const ema=(values,p)=>{const k=2/(p+1);let v=values[0];for(let i=1;i<values.length;i++)v=values[i]*k+v*(1-k);return v;};
  const priorFast=ema(rows.slice(-80,-2).map(x=>x.close_price),9);
  rows[298]={...rows[298],open_price:priorFast+0.03,high_price:priorFast+0.04,low_price:priorFast-0.10,close_price:priorFast-0.02,volume:50};
  rows[299]={...rows[299],open_price:priorFast-0.02,high_price:priorFast+0.16,low_price:priorFast-0.04,close_price:priorFast+0.12,volume:60};
  return rows;
}
const emergingHourlyLong=analyzeHourlyTrendPullback("BTC",emergingHourlyPullbackCandles(),now);
assert.equal(emergingHourlyLong?.side,"LONG","a rising 1h EMA9 and strong 6h advance may qualify before EMA9 crosses EMA21");
assert.ok(emergingHourlyLong.chartEvidence.hourlyEma9<emergingHourlyLong.chartEvidence.hourlyEma21,"fixture must exercise the early-trend path, not the mature EMA-cross path");
assert.ok(emergingHourlyLong.chartEvidence.hourlyReturn6hPct>0.75);

assert.equal(hourlyLong?.side,"LONG","aligned 1h uptrend and fresh 5m reclaim should qualify");
assert.equal(hourlyShort?.side,"SHORT","aligned 1h downtrend and fresh 5m reclaim should qualify");
assert.equal(hourlyLong?.strategy,"1H_TREND+5M_PULLBACK+RECLAIM");
assert.equal(hourlyLong?.mode,"TREND_HOLD");
assert.ok(hourlyLong.stopPct>0&&hourlyLong.stopPct<=0.45);
const hourlyNoPickup=hourlyPullbackCandles(1);
hourlyNoPickup[298].volume=50;hourlyNoPickup[299].volume=50;
assert.equal(analyzeHourlyTrendPullback("BTC",hourlyNoPickup,now),null,"hourly pullback reclaim must pick up at least 10% over the touch-bar volume");
const hourlyVeryThin=hourlyPullbackCandles(1);
hourlyVeryThin[298].volume=10;hourlyVeryThin[299].volume=20;
assert.equal(analyzeHourlyTrendPullback("BTC",hourlyVeryThin,now),null,"hourly pullback reclaim volume must remain above 35% of the 20-bar baseline");
assert.equal(analyzeHourlyTrendPullback("BTC",hourlyPullbackCandles(1).slice(-80),now),null,"incomplete hourly history must never qualify");

assert.ok(source.includes("cooldown.allKeysFailed === true"));
assert.ok(source.includes("for (let i = 0; i < keys.length; i++)"));
assert.ok(source.includes("keyIndexUsed: ix + 1"));
assert.ok(source.includes("ALL_KEYS_RATE_LIMITED"));
assert.ok(!source.includes("stopped key rotation because quota may be project-wide"));
assert.ok(source.includes("function analyzeCoreTrendContinuation"));
assert.ok(source.includes("function analyzeHourlyTrendPullback"));
assert.ok(source.includes("analyzeHourlyTrendPullback(sym,candles.five,now,scanDiagnostics)"));



assert.ok(source.includes("5M_TREND_CONTINUATION+BREAKOUT_RETEST"));
assert.ok(source.includes("5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST"));
assert.ok(source.includes('const strategyStats = { trendHold: modeStats("TREND_HOLD") }'));
assert.ok(!source.includes("strategyStats.rangeScalp") && !source.includes("strategyStats.corePullbackScalp") && !source.includes("strategyStats.coreTrendContinuation"));
assert.ok(source.includes('"PULLBACK_RECLAIM_VOLUME_OR_FRESHNESS_GATE"'));
assert.ok(source.includes("if (forecastChecks >= 6) continue"), "all markets share one forecast review limit");
assert.ok(source.includes('paperStorage.put("ciel:adaptive-learning:v2"'));
assert.ok(source.includes("advisorScanRaw"));
assert.ok(source.includes("advisorScan") && source.includes("feed:"), "protected diagnostics must include advisor scan data and feed status");
assert.ok(source.includes("advisorCycleStatusRaw") && source.includes("last-cycle-status:v1"), "diagnostics must expose whether the Durable Object advisor cycle completed or failed");
assert.ok(source.includes("proposalExpiryErrorRaw") && source.includes("proposal-expiry:last-error:v1"), "diagnostics must expose non-fatal D1 maintenance errors");
assert.ok(!source.includes("Core pullback scalps: "));
assert.ok(!source.includes("5m trend continuation: "));
const helperScopeStart=source.indexOf('__name(analyse, "analyse");');
const helperScopeEnd=source.indexOf("async function review(",helperScopeStart);
assert.ok(helperScopeStart>=0&&helperScopeEnd>helperScopeStart);
const topLevelHelpers=source.slice(helperScopeStart,helperScopeEnd);
assert.ok(topLevelHelpers.includes("function getCandleStructureMap("),"candle structure map helper must be top-level and visible to runAdvisorCycle");
assert.ok(topLevelHelpers.includes("function analyzeCandleLevelReversal("),"candle-level reversal helper must be top-level and visible to runAdvisorCycle");
assert.ok(topLevelHelpers.includes("function getCandleStructureEvidence("),"candle evidence helper must be top-level and visible to runAdvisorCycle");
assert.ok(source.includes("CIEL deterministic trend continuation guard"));
assert.ok(source.includes("LOCAL_TREND_BREAKOUT_RETEST"));

assert.ok(!source.includes('paperStorage.put("ciel:adaptive-learning:v2").bind'));

assert.ok(source.includes("candidate.strategy") && !source.includes("profile?.bySymbol?.[symbol]") && !source.includes("profile?.bySymbolStrategy?.[symbol") && source.includes("profile?.bySide?.[side]") && source.includes("profile?.byRegime?.[regime]"), "adaptive weights are token-neutral");
console.log("PASS: recent strategy/side/regime learning adjusts ranking only; all 18 eligible markets remain available.");

assert.ok(source.includes("const baseSignals = [analyzeCandleLevelReversal"), "both base signal generators must be evaluated independently");
