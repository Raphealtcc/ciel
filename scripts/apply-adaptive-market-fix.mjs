import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const file = path.join(process.cwd(), "reconstructed", "patched-worker.js");
let source = await readFile(file, "utf8");
function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
  console.log("Applied adaptive core-market patch: " + label);
}

const learningHelpers = `
function buildAdaptiveLearningProfile(trades, now) {
  const closed = (Array.isArray(trades) ? trades : []).filter((trade) => trade && trade.status === "CLOSED" && trade.feeModelVersion !== "LEGACY_FEE_DATA_UNAVAILABLE" && trade.netPnlMon !== null && trade.netPnlMon !== undefined && Number.isFinite(Number(trade.closedAtMs)) && now - Number(trade.closedAtMs) <= 90 * 86400000).sort((a, b) => Number(a.closedAtMs) - Number(b.closedAtMs)).slice(-300);
  const buckets = new Map();
  const add = (key, trade) => { if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(trade); };
  for (const trade of closed) {
    const symbol = String(trade.symbol || "UNKNOWN").toUpperCase(), mode = String(trade.mode || "LEGACY").toUpperCase(), strategy = String(trade.strategy || mode).toUpperCase(), side = String(trade.side || "UNKNOWN").toUpperCase(), regime = String(trade.regime || "UNKNOWN").toUpperCase();
    add("mode:" + mode, trade); add("strategy:" + strategy, trade); add("market:" + symbol + "|" + strategy, trade); add("symbol:" + symbol, trade); add("side:" + side, trade); add("regime:" + regime, trade);
  }
  const summarize = (rows) => {
    const count = rows.length, wins = rows.filter((trade) => Number(trade.netPnlMon ?? trade.grossPnlMon ?? trade.pnlMon ?? 0) > 0).length;
    const realizedPnlMon = rows.reduce((sum, trade) => sum + (Number(trade.netPnlMon ?? trade.grossPnlMon ?? trade.pnlMon) || 0), 0), totalMarginMon = rows.reduce((sum, trade) => sum + Math.max(0, Number(trade.marginMon) || 0), 0);
    const expectancyPct = totalMarginMon > 0 ? realizedPnlMon / totalMarginMon * 100 : 0, smoothedWinRate = (wins + 2) / (count + 4), sampleWeight = Math.min(1, count / 20);
    const winAdjustment = Math.max(-0.06, Math.min(0.06, (smoothedWinRate - 0.5) * 0.16)), expectancyAdjustment = Math.max(-0.20, Math.min(0.20, expectancyPct * 0.06));
    const multiplier = count < 8 ? 1 : Math.max(0.70, Math.min(1.30, 1 + (winAdjustment + expectancyAdjustment) * sampleWeight));
    const closeReasons = {}; for (const trade of rows) { const reason = String(trade.closeReason || "UNKNOWN"); closeReasons[reason] = (closeReasons[reason] || 0) + 1; }
    return { trades: count, wins, losses: count - wins, winRate: count ? wins / count : 0, realizedPnlMon: Number(realizedPnlMon.toFixed(6)), totalMarginMon: Number(totalMarginMon.toFixed(6)), expectancyPct: Number(expectancyPct.toFixed(6)), multiplier: Number(multiplier.toFixed(6)), avgBestFavorableMovePct: count ? rows.reduce((sum, trade) => sum + (Number(trade.bestFavorableMovePct) || 0), 0) / count : 0, closeReasons };
  };
  const byStrategy = {}, bySymbolStrategy = {}, bySymbol = {}, byMode = {}, bySide = {}, byRegime = {};
  for (const [key, rows] of buckets) { const summary = summarize(key.startsWith("side:") || key.startsWith("regime:") ? rows.slice(-60) : rows.slice(-40)); if (key.startsWith("strategy:")) byStrategy[key.slice(9)] = summary; else if (key.startsWith("market:")) bySymbolStrategy[key.slice(7)] = summary; else if (key.startsWith("symbol:")) bySymbol[key.slice(7)] = summary; else if (key.startsWith("mode:")) byMode[key.slice(5)] = summary; else if (key.startsWith("side:")) bySide[key.slice(5)] = summary; else if (key.startsWith("regime:")) byRegime[key.slice(7)] = summary; }
  const latest = closed[closed.length - 1], fingerprint = closed.length + ":" + String(latest?.closedAtMs || 0) + ":" + String(latest?.signalId || "");
  return { version: 3, updatedAtMs: now, sampleWindowDays: 90, closedTradeCount: closed.length, fingerprint, byStrategy, bySymbolStrategy, bySymbol, byMode, bySide, byRegime };
}
__name(buildAdaptiveLearningProfile, "buildAdaptiveLearningProfile");
function adaptiveCandidateMultiplier(profile, candidate) {
  const mode = String(candidate?.mode || "LEGACY").toUpperCase();
  const strategy = String(candidate?.strategy || mode).toUpperCase();
  const side = String(candidate?.side || "UNKNOWN").toUpperCase();
  const regime = String(candidate?.regime || "UNKNOWN").toUpperCase();
  const strategyStats = profile?.byStrategy?.[strategy], modeStats = profile?.byMode?.[mode];
  const selected = strategyStats && strategyStats.trades >= 8 ? strategyStats : modeStats;
  const factors = [];
  if (selected && selected.trades >= 8) factors.push(Number(selected.multiplier) || 1);
  const sideStats = profile?.bySide?.[side];
  if (sideStats && sideStats.trades >= 8) factors.push(Number(sideStats.multiplier) || 1);
  const regimeStats = profile?.byRegime?.[regime];
  if (regimeStats && regimeStats.trades >= 8) factors.push(Number(regimeStats.multiplier) || 1);
  return Math.max(0.70, Math.min(1.30, factors.reduce((product, factor) => product * factor, 1)));
}
__name(adaptiveCandidateMultiplier, "adaptiveCandidateMultiplier");
function adaptiveStrategyPriority(candidate) {
  const strategy = String(candidate?.strategy || "").toUpperCase();
  // Only the user-selected strategies receive a modest strategy-level score bonus.
  if (strategy === "MULTI_MARKET_LEVEL_SWEEP_RECLAIM") return 0.12;
  if (strategy === "1H_TREND+5M_PULLBACK+RECLAIM") return 0.10;
  if (strategy === "LIMIT_REACH_RANGE_REVERSAL") return 0.08;
  if (strategy === "5M_TREND_MOMENTUM_BREAKOUT" || strategy === "1M_TREND_MOMENTUM_CONTINUATION") return 0.06;
  if (strategy === "5M_TREND+1M_PULLBACK+RECLAIM") return 0.04;
  return 0;
}
__name(adaptiveStrategyPriority, "adaptiveStrategyPriority");

function analyzeHourlyTrendPullback(symbol,fiveMinuteRows,now,diagnostics=null){
  const reject=(reason,details={})=>{if(Array.isArray(diagnostics))diagnostics.push({symbol,strategy:"HOURLY_TREND_PULLBACK",reason,...details});return null;};
  const rows=(Array.isArray(fiveMinuteRows)?fiveMinuteRows:[]).map(row=>({
    t:Number(row.close_ts_ms||row.open_ts_ms+300e3),openAt:Number(row.open_ts_ms),
    o:Number(row.open_price),h:Number(row.high_price),l:Number(row.low_price),
    c:Number(row.close_price),v:Number(row.volume)||0
  })).filter(x=>x.t>0&&x.openAt>0&&x.t<=now&&[x.o,x.h,x.l,x.c].every(Number.isFinite)&&x.o>0&&x.h>=x.l&&x.l>0&&x.c>0)
    .sort((a,b)=>a.t-b.t).slice(-300);
  if(rows.length<264)return reject("HOURLY_PULLBACK_INSUFFICIENT_5M_HISTORY",{closedBars:rows.length,minimumBars:264});
  const last=rows.at(-1),previous=rows.at(-2);
  if(now-last.t>7*60e3||last.t>now+15e3)return reject("HOURLY_PULLBACK_STALE_5M_CANDLE",{candleAgeMs:now-last.t});
  const aggregate=(intervalMs,minimumBars)=>{
    const map=new Map();
    for(const bar of rows){
      const bucket=Math.floor(bar.openAt/intervalMs)*intervalMs;
      if(bucket+intervalMs>now+1)continue;
      const g=map.get(bucket)||{t:bucket+intervalMs,o:bar.o,h:bar.h,l:bar.l,c:bar.c,v:0,count:0};
      g.h=Math.max(g.h,bar.h);g.l=Math.min(g.l,bar.l);g.c=bar.c;g.v+=bar.v;g.count++;
      map.set(bucket,g);
    }
    return [...map.values()].filter(x=>x.count>=minimumBars).sort((a,b)=>a.t-b.t);
  };
  const ema=(values,period)=>{
    if(values.length<period)return [];
    const k=2/(period+1),out=[values[0]];
    for(let i=1;i<values.length;i++)out.push(values[i]*k+out[i-1]*(1-k));
    return out;
  };
  const hourly=aggregate(60*60e3,10);
  if(hourly.length<22)return reject("HOURLY_PULLBACK_INSUFFICIENT_COMPLETED_HOURS",{hourlyBars:hourly.length,minimumBars:22});
  const hc=hourly.map(x=>x.c),h9=ema(hc,9),h21=ema(hc,21);
  if(h9.length<4||h21.length!==hourly.length)return reject("HOURLY_PULLBACK_EMA_UNAVAILABLE");
  const hFast=h9.at(-1),hSlow=h21.at(-1),priorHFast=h9.at(-4);
  const return6h=(hourly.at(-1).c/hourly.at(-7).c-1)*100;
  const emergingLongHourly=hFast>priorHFast&&hourly.at(-1).c>hFast&&return6h>0.75;\n  const emergingShortHourly=hFast<priorHFast&&hourly.at(-1).c<hFast&&return6h< -0.75;\n  const longHourly=hFast>hSlow&&hFast>priorHFast&&hourly.at(-1).c>hFast&&return6h>0.15||emergingLongHourly;
  const shortHourly=hFast<hSlow&&hFast<priorHFast&&hourly.at(-1).c<hFast&&return6h< -0.15||emergingShortHourly;
  if(!longHourly&&!shortHourly)return reject("HOURLY_PULLBACK_1H_DIRECTION_NOT_CONFIRMED",{ema9:hFast,ema21:hSlow,priorEma9:priorHFast,return6hPct:return6h});
  const side=longHourly?"LONG":"SHORT";
  const fourHourly=aggregate(4*60*60e3,42);
  let fourHourDirection=null;
  if(fourHourly.length>=3){
    const e4=ema(fourHourly.map(x=>x.c),3);
    if(e4.length>=3){
      if(fourHourly.at(-1).c>e4.at(-1)&&e4.at(-1)>e4.at(-2))fourHourDirection="LONG";
      else if(fourHourly.at(-1).c<e4.at(-1)&&e4.at(-1)<e4.at(-2))fourHourDirection="SHORT";
    }
  }
  if(fourHourDirection&&fourHourDirection!==side)return reject("HOURLY_PULLBACK_4H_DIRECTION_CONFLICT",{side,fourHourDirection});
  const closes=rows.map(x=>x.c),f9=ema(closes.slice(-80),9),f21=ema(closes.slice(-80),21);
  if(f9.length<2||f21.length!==f9.length)return reject("HOURLY_PULLBACK_5M_EMA_UNAVAILABLE");
  const fast5=f9.at(-1),priorFast5=f9.at(-2),slow5=f21.at(-1);
  const tr=rows.slice(-15).map((bar,i)=>{
    const prior=rows[Math.max(0,rows.length-15+i-1)].c;
    return Math.max(bar.h-bar.l,Math.abs(bar.h-prior),Math.abs(bar.l-prior));
  });
  const atr=tr.reduce((a,b)=>a+b,0)/tr.length;
  if(!(atr>0))return reject("HOURLY_PULLBACK_ATR_UNAVAILABLE");
  const recent=rows.slice(-7,-1),avgVolume=rows.slice(-21,-1).reduce((sum,x)=>sum+x.v,0)/20;
  const touched=recent.filter((bar,i)=>{
    const prior=recent[Math.max(0,i-1)];
    const pressure=side==="LONG"?(bar.c<bar.o||bar.c<prior.c):(bar.c>bar.o||bar.c>prior.c);
    return pressure&&(side==="LONG"
      ?bar.l<=priorFast5+atr*0.45&&bar.l>=priorFast5-atr*0.85
      :bar.h>=priorFast5-atr*0.45&&bar.h<=priorFast5+atr*0.85);
  });
  if(!touched.length)return reject("HOURLY_PULLBACK_5M_EMA9_TOUCH_NOT_FOUND",{side,ema9:priorFast5,atr,lookbackBars:recent.length});
  const reclaimed=side==="LONG"?last.c>last.o&&last.c>previous.h&&last.c>fast5:last.c<last.o&&last.c<previous.l&&last.c<fast5;
  if(!reclaimed)return reject("HOURLY_PULLBACK_5M_RECLAIM_NOT_CONFIRMED",{side,lastClose:last.c,previousHigh:previous.h,previousLow:previous.l,ema9:fast5});
  const touchAverageVolume=touched.reduce((sum,x)=>sum+x.v,0)/touched.length;
  const requiredVolume=avgVolume>0?Math.max(avgVolume*0.35,touchAverageVolume*1.10):touchAverageVolume*1.10;
  if((avgVolume>0||touchAverageVolume>0)&&last.v<requiredVolume)return reject("HOURLY_PULLBACK_RECLAIM_VOLUME_TOO_LOW",{latestVolume:last.v,averageVolume:avgVolume,touchAverageVolume,requiredVolume,minimumBaselineRatio:0.35,minimumPickupRatio:1.10});
  if(side==="LONG"&&!(fast5>slow5)||side==="SHORT"&&!(fast5<slow5))return reject("HOURLY_PULLBACK_5M_TREND_CONFLICT",{side,ema9:fast5,ema21:slow5});
  const pivot=side==="LONG"?Math.min(...touched.map(x=>x.l),last.l):Math.max(...touched.map(x=>x.h),last.h);
  const raw=side==="LONG"?(last.c-pivot)/last.c*100:(pivot-last.c)/last.c*100;
  const stopPct=Math.max(0.12,raw+0.04);
  if(!(stopPct<=0.45))return reject("HOURLY_PULLBACK_STOP_DISTANCE_OUTSIDE_0_45_PCT",{stopPct,rawStopPct:raw});
  const targetPct=Math.max(0.25,stopPct*1.6);
  const body=Math.abs(last.c-last.o)/last.c*100;
  const confidence=Math.min(0.89,0.80+Math.min(0.05,body*0.12)+(fourHourDirection===side?0.02:0));
  return {symbol,side,entry:last.c,stopPct,targetPct,confidence,
    scoreComponents:["1H_EMA9_EMA21_TREND","1H_6H_MOMENTUM","5M_EMA9_PULLBACK_TOUCH","5M_RECLAIM","5M_VOLUME_CONFIRMATION",...(fourHourDirection===side?["4H_TREND_ALIGNMENT"]:[])],
    scoreModel:"hourly-trend-5m-pullback-v1",strategy:"1H_TREND+5M_PULLBACK+RECLAIM",regime:side==="LONG"?"TREND_UP":"TREND_DOWN",
    mode:"TREND_HOLD",holdMinutes:180,rsi:null,bounce:null,cci:null,stochRsi:null,rangePositionPct:null,
    chartEvidence:{hourlyEma9:hFast,hourlyEma21:hSlow,hourlyReturn6hPct:return6h,fourHourDirection,ema9m5:fast5,ema21m5:slow5,atr5m:atr,volumeRatio:avgVolume>0?last.v/avgVolume:null,touchVolumeRatio:touchAverageVolume>0?last.v/touchAverageVolume:null,touchCount:touched.length},
    reason:"A confirmed 1h EMA9/EMA21 trend and six-hour direction align with a closed 5m EMA9 pullback, fresh reclaim and volume confirmation."};
}
__name(analyzeHourlyTrendPullback,"analyzeHourlyTrendPullback");

`;;
const signature="async function runAdvisorCycle(env, prices, now, lastTickAt, priceHistory, liveEvidence, paperStorage, coreScalpCandles = {}, coreTrendCandles = {}) {";
const runSignatureWithSet = signature + "\n  const trendEntryMarketSet = new Set([\"BTC\",\"ETH\",\"SOL\",\"BNB\",\"HYPE\",\"XRP\",\"ONDO\",\"KPEPE\",\"TRX\",\"AAVE\",\"ADA\",\"DOGE\",\"LINK\",\"PUMP\",\"SEI\",\"SUI\",\"UNI\",\"VIRTUAL\"]);";
once(signature,learningHelpers+"\nfunction analyzeCoreTrendContinuation(symbol, fiveMinuteRows, now) {\n  const rows=(Array.isArray(fiveMinuteRows)?fiveMinuteRows:[]).map(row=>({\n    t:Number(row.close_ts_ms||row.open_ts_ms+300e3),o:Number(row.open_price),h:Number(row.high_price),\n    l:Number(row.low_price),c:Number(row.close_price),v:Number(row.volume)||0\n  })).filter(c=>c.t>0&&[c.o,c.h,c.l,c.c].every(v=>Number.isFinite(v)&&v>0)).sort((a,b)=>a.t-b.t);\n  if(rows.length<40)return null;\n  const last=rows[rows.length-1],breakout=rows[rows.length-2];\n  if(now-last.t>7*60e3||last.t>now+15e3)return null;\n  const ema=(values,period)=>{if(values.length<period)return NaN;const k=2/(period+1);let v=values[0];for(let i=1;i<values.length;i++)v=values[i]*k+v*(1-k);return v;};\n  const closes=rows.map(c=>c.c),fast=ema(closes.slice(-30),9),slow=ema(closes.slice(-30),21),priorFast=ema(closes.slice(-31,-1),9);\n  if(![fast,slow,priorFast].every(Number.isFinite))return null;\n  const atrRows=rows.slice(-15),atr=atrRows.reduce((s,c)=>s+c.h-c.l,0)/atrRows.length;\n  if(!(atr>0))return null;\n  const base=rows.slice(-25,-5),resistance=Math.max(...base.map(c=>c.h)),support=Math.min(...base.map(c=>c.l));\n  const avgVol=rows.slice(-21,-1).reduce((s,c)=>s+c.v,0)/20;\n  let side=null,pivot=0,entryType=\"BREAKOUT_RETEST\";\n  if(avgVol>0&&last.v<avgVol*0.65)return null;\n  if(fast>slow&&fast>priorFast&&breakout.c>resistance+atr*0.05&&last.l<=resistance+atr*0.35&&last.l>=resistance-atr*0.35&&last.c>resistance&&last.c>last.o){\n    side=\"LONG\";pivot=Math.min(last.l,breakout.l);\n  } else if(fast<slow&&fast<priorFast&&breakout.c<support-atr*0.05&&last.h>=support-atr*0.35&&last.h<=support+atr*0.35&&last.c<support&&last.c<last.o){\n    side=\"SHORT\";pivot=Math.max(last.h,breakout.h);\n  }\n  // Do not require every continuation to retest the broken level. In a clean\n  // impulse, permit a fresh 5m close through the prior 12-candle range when\n  // trend, candle body, relative volume and extension all agree.\n  if(!side){\n    const recent=rows.slice(-13,-1);\n    const recentHigh=Math.max(...recent.map(c=>c.h)),recentLow=Math.min(...recent.map(c=>c.l));\n    const body=Math.abs(last.c-last.o);\n    const volumeOk=avgVol<=0||last.v>=avgVol*0.90;\n    const longMomentum=fast>slow&&fast>priorFast&&last.c>last.o&&last.c>recentHigh&&last.c>fast&&\n      last.c-fast<=atr*1.5&&body>=atr*0.20&&volumeOk;\n    const shortMomentum=fast<slow&&fast<priorFast&&last.c<last.o&&last.c<recentLow&&last.c<fast&&\n      fast-last.c<=atr*1.5&&body>=atr*0.20&&volumeOk;\n    if(longMomentum){\n      side=\"LONG\";pivot=Math.min(...rows.slice(-4).map(c=>c.l));entryType=\"MOMENTUM_BREAKOUT\";\n    }else if(shortMomentum){\n      side=\"SHORT\";pivot=Math.max(...rows.slice(-4).map(c=>c.h));entryType=\"MOMENTUM_BREAKOUT\";\n    }\n  }\n  if(!side)return null;\n  const raw=side===\"LONG\"?(last.c-pivot+atr*0.1)/last.c*100:(pivot-last.c+atr*0.1)/last.c*100;\n  const stopPct=Math.max(0.12,raw);\n  if(!(stopPct<=0.45))return null;\n  const targetPct=Math.max(0.3,stopPct*1.8);\n  const confidence=Math.min(0.86,0.75+Math.min(0.06,Math.abs(last.c-last.o)/last.c*0.1)+(avgVol<=0||last.v>=avgVol?0.02:0));\n  const scoreComponents=entryType===\"MOMENTUM_BREAKOUT\"\n    ?[\"5M_EMA_TREND\",\"5M_RANGE_EXPANSION\",\"5M_MOMENTUM_CLOSE\",\"RELATIVE_VOLUME_CONFIRMATION\"]\n    :[\"5M_EMA_TREND\",\"5M_RANGE_BREAKOUT\",\"5M_BREAKOUT_RETEST\",\"VOLUME_CONFIRMATION\"];\n  const reason=entryType===\"MOMENTUM_BREAKOUT\"\n    ?\"Closed 5m candles confirm an EMA9/EMA21 trend, a fresh close beyond the prior 12-candle range, minimum candle-body expansion, relative volume and a capped extension; a separate retest is not required.\"\n    :\"Closed 5m candles confirm EMA9/EMA21 trend, a prior 20-candle range breakout, and a retest that holds the broken level with volume confirmation.\";\n  return {symbol,side,entry:last.c,stopPct,targetPct,confidence,scoreComponents,scoreModel:\"core-5m-breakout-retest-v2\",strategy:\"5M_TREND_CONTINUATION+BREAKOUT_RETEST\",regime:side===\"LONG\"?\"TREND_UP\":\"TREND_DOWN\",mode:\"TREND_HOLD\",holdMinutes:180,rsi:null,bounce:null,cci:null,stochRsi:null,rangePositionPct:null,reason};\n}\n__name(analyzeCoreTrendContinuation,\"analyzeCoreTrendContinuation\");\n"+runSignatureWithSet,"add bounded paper learning and 5m trend-continuation helpers");

once(
  "  const symbols = configuredWatchSymbols(env.WATCH_SYMBOLS);",
  '  const symbols = [...new Set(["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL", ...configuredWatchSymbols(env.WATCH_SYMBOLS)])];',
  "keep BTC ETH SOL in the scan even when WATCH_SYMBOLS omits them"
);
once(
  "  const candidates = [];\n  for (const sym of symbols) {",
  '  const candidates = [];\n  const scanDiagnostics = [];\n  const symbolRotationOffset = symbols.length ? Math.floor(now / (5 * 60e3)) % symbols.length : 0;\n  const rotatedSymbols = symbols.slice(symbolRotationOffset).concat(symbols.slice(0, symbolRotationOffset));\n  const symbolReviewRank = new Map(rotatedSymbols.map((symbol, index) => [symbol, index]));\n  for (const sym of rotatedSymbols) {',
  "evaluate core markets first without removing other watchlist markets"
);
once(
  '    if (sym === "MON" || requiredPaperMargin === null || paperCash + 1e-9 < requiredPaperMargin || openPaperSymbols.has(sym)) continue;',
  '    if (sym === "MON") { scanDiagnostics.push({symbol:sym,reason:"NON_TRADEABLE_BASE_ASSET"}); continue; }\n    if (requiredPaperMargin === null) { scanDiagnostics.push({symbol:sym,reason:"BELOW_50X_OR_UNSUPPORTED_LEVERAGE_TIER"}); continue; }\n    if (paperCash + 1e-9 < requiredPaperMargin) { scanDiagnostics.push({symbol:sym,reason:"INSUFFICIENT_FREE_MARGIN",requiredPaperMargin,availablePaperMargin:paperCash}); continue; }\n    if (openPaperSymbols.has(sym)) { scanDiagnostics.push({symbol:sym,reason:"POSITION_ALREADY_OPEN"}); continue; }',
  "record eligibility, margin and open-position rejection reasons"
);

const oldCandidateBuild = `    const signal = analyzeCandleLevelReversal(sym,marketRows,candleStructureRows.get(sym),now) || analyse(sym,marketRows,now);
    const isCore = ["BTC","ETH","SOL"].includes(sym);
    if (signal && signal.confidence >= setting(env.ADVISORY_MIN_CONFIDENCE, 0.72, 0.5, 0.95) && (!isCore || signal.mode === "TREND_HOLD")) candidates.push(signal);
    if (isCore) {
      const candles = coreScalpData.get(sym);
      if (candles) {
        const scalp = analyzeTrendPullbackEntry(sym,candles.one,candles.five,now);
        if (scalp && scalp.confidence >= setting(env.ADVISORY_MIN_CONFIDENCE,0.72,0.5,0.95)) candidates.push(scalp);
      }
    }`;
const newCandidateBuild = `    const beforeCount = candidates.length;
    const baseSignals = [analyzeCandleLevelReversal(sym,marketRows,candleStructureRows.get(sym),now), analyse(sym,marketRows,now)];
    const confidenceFloor = setting(env.ADVISORY_MIN_CONFIDENCE,0.72,0.5,0.95);
    const isTrendEligible = trendEntryMarketSet.has(sym);
    for (const baseSignal of baseSignals) {
      if (baseSignal && baseSignal.confidence >= confidenceFloor) candidates.push(baseSignal);
    }
    if (isTrendEligible) {
      const candles = coreScalpData.get(sym);
      if (!candles || candles.one.length < 25 || candles.five.length < 40) {
        scanDiagnostics.push({symbol:sym,strategy:"TREND_PULLBACK_ENTRY",reason:"INSUFFICIENT_CLOSED_CANDLE_HISTORY"});
      } else {
        const scalpCandidateStart = candidates.length;
        for (const side of ["LONG","SHORT"]) {
          const scalp = analyzeTrendPullbackEntry(sym,candles.one,candles.five,now,side,scanDiagnostics);
          if (scalp) candidates.push(scalp);
        }
        if (candidates.length === scalpCandidateStart && !scanDiagnostics.some((item) => item.symbol === sym && item.strategy === "TREND_PULLBACK_ENTRY")) scanDiagnostics.push({symbol:sym,strategy:"TREND_PULLBACK_ENTRY",reason:"PULLBACK_RECLAIM_VOLUME_OR_FRESHNESS_GATE"});
        const oneMinuteMomentum = analyzeOneMinuteMomentumContinuation(sym,candles.one,candles.five,now,scanDiagnostics);
        if (oneMinuteMomentum) candidates.push(oneMinuteMomentum);
      }
      if (!candles || candles.five.length < 40) {
        scanDiagnostics.push({symbol:sym,strategy:"TREND_BREAKOUT_RETEST",reason:"INSUFFICIENT_CLOSED_5M_HISTORY"});
      } else {
        const limitReach = analyzeLimitReach(sym,candles.five,now,scanDiagnostics);
        if (limitReach) candidates.push(limitReach);
        else scanDiagnostics.push({symbol:sym,strategy:"LIMIT_REACH_RANGE_REVERSAL",reason:"NO_REPEATED_LEVEL_REJECTION_OR_TARGET_RANGE"});
        const continuationDiagnosticStart = scanDiagnostics.length;
        const continuation = analyzeCoreTrendContinuation(sym,candles.five,now,scanDiagnostics);
        if (continuation) candidates.push(continuation);
        else if (scanDiagnostics.length === continuationDiagnosticStart) scanDiagnostics.push({symbol:sym,strategy:"TREND_BREAKOUT_RETEST",reason:"CONTINUATION_REJECTED_WITHOUT_DETAIL"});
        const hourlyDiagnosticStart = scanDiagnostics.length;
        const hourlyPullback = analyzeHourlyTrendPullback(sym,candles.five,now,scanDiagnostics);
        if (hourlyPullback) candidates.push(hourlyPullback);
        else if (scanDiagnostics.length === hourlyDiagnosticStart) scanDiagnostics.push({symbol:sym,strategy:"HOURLY_TREND_PULLBACK",reason:"HOURLY_PULLBACK_REJECTED_WITHOUT_DETAIL"});
      }
    }
    if (candidates.length === beforeCount) scanDiagnostics.push({symbol:sym,reason:"NO_QUALIFIED_CANDIDATE"});`;
once(oldCandidateBuild,newCandidateBuild,"expose independent trend and scalp rejection reasons");

once(
  '      const aligned = candidate.side === "LONG" ? Number(forecast.medianReturnPct) >= minimumForecastMovePct : Number(forecast.medianReturnPct) <= -minimumForecastMovePct;\n      if (!aligned && candidate.mode !== "RANGE_SCALP" && !String(candidate.strategy || "").includes("1M_SWING_REVERSAL")) {',
  'if (stronglyOpposed && candidate.mode === "TREND_HOLD" && !String(candidate.strategy || "").includes("1M_SWING_REVERSAL")) {',
  "block materially opposing forecasts while exempting validated core scalps"
);
once(
  'const minimumForecastMovePct = Math.max(0.08, candidate.stopPct * 0.30);',
  'const minimumForecastMovePct = Math.max(0.08, candidate.stopPct * 0.30);\n      const stronglyOpposed = candidate.side === "LONG" ? Number(forecast.medianReturnPct) <= -minimumForecastMovePct : Number(forecast.medianReturnPct) >= minimumForecastMovePct;',
  "block materially opposing forecasts, not technically valid scalps with a neutral or small same-direction projection"
);
once(
  'const extremeExhaustion = (candidate.side === "SHORT" && Number.isFinite(candidate.rsi) && candidate.rsi < 20 && candidate.bounce?.side !== "SHORT") || (candidate.side === "LONG" && Number.isFinite(candidate.rsi) && candidate.rsi > 80 && candidate.bounce?.side !== "LONG");',
  'const extremeExhaustion = (candidate.side === "SHORT" && Number.isFinite(candidate.rsi) && candidate.rsi < 10 && candidate.bounce?.side !== "SHORT") || (candidate.side === "LONG" && Number.isFinite(candidate.rsi) && candidate.rsi > 90 && candidate.bounce?.side !== "LONG");',
  "reserve the momentum-exhaustion veto for genuinely extreme RSI readings"
);


const strategyFairnessBlock = "  const adaptiveLearning = buildAdaptiveLearningProfile(paperState?.trades || [], now);\n  for (const candidate of candidates) {\n    candidate.adaptiveMultiplier=adaptiveCandidateMultiplier(adaptiveLearning,candidate);\n    candidate.strategyPriority=adaptiveStrategyPriority(candidate);\n    const stopPct=Math.abs(Number(candidate.stopPct)),targetPct=Math.abs(Number(candidate.targetPct));\n    const netRewardPct=targetPct-0.06,netRiskPct=stopPct+0.06;\n    candidate.feeAdjustedRewardRisk=stopPct>0&&targetPct>0&&netRewardPct>0?netRewardPct/netRiskPct:0;\n    const feeEdgePriority=Math.max(-0.10,Math.min(0.10,(candidate.feeAdjustedRewardRisk-1)*0.05));\n    candidate.adaptiveScore=Number(candidate.confidence)*candidate.adaptiveMultiplier+candidate.strategyPriority+feeEdgePriority;\n  }\n  if (paperStorage) {\n    const priorLearning=await paperStorage.get(\"ciel:adaptive-learning:v2\").catch(()=>null);\n    if(priorLearning?.fingerprint!==adaptiveLearning.fingerprint) await paperStorage.put(\"ciel:adaptive-learning:v2\",adaptiveLearning).catch((error)=>console.error(\"Adaptive paper-learning persistence failed: \"+String(error).slice(0,160)));\n  }\n  const primaryStrategyOrder = [\"MULTI_MARKET_LEVEL_SWEEP_RECLAIM\",\"1H_TREND+5M_PULLBACK+RECLAIM\",\"LIMIT_REACH_RANGE_REVERSAL\",\"5M_TREND+1M_PULLBACK+RECLAIM\"];\n  const primaryStrategyOffset = Math.floor(now / (5 * 60e3)) % primaryStrategyOrder.length;\n  const rotatedPrimaryStrategies = primaryStrategyOrder.slice(primaryStrategyOffset).concat(primaryStrategyOrder.slice(0, primaryStrategyOffset));\n  const strategyCandidateQueues = new Map();\n  for (const candidate of candidates) {\n    const strategyKey = String(candidate.strategy || candidate.mode || \"UNKNOWN\");\n    if (!strategyCandidateQueues.has(strategyKey)) strategyCandidateQueues.set(strategyKey, []);\n    strategyCandidateQueues.get(strategyKey).push(candidate);\n  }\n  for (const queue of strategyCandidateQueues.values()) {\n    queue.sort((x,y)=>Number(y.adaptiveScore||y.confidence)-Number(x.adaptiveScore||x.confidence) || (symbolReviewRank.get(x.symbol)??0)-(symbolReviewRank.get(y.symbol)??0) || Number(y.confidence)-Number(x.confidence));\n  }\n  const presentPrimaryStrategies = rotatedPrimaryStrategies.filter((strategy)=>strategyCandidateQueues.has(strategy));\n  const secondaryStrategies = [...strategyCandidateQueues.keys()].filter((strategy)=>!primaryStrategyOrder.includes(strategy)).sort();\n  const secondaryOffset = secondaryStrategies.length ? Math.floor(now / (5 * 60e3)) % secondaryStrategies.length : 0;\n  const rotatedSecondaryStrategies = secondaryStrategies.slice(secondaryOffset).concat(secondaryStrategies.slice(0,secondaryOffset));\n  const strategyReviewOrder = presentPrimaryStrategies.concat(rotatedSecondaryStrategies);\n  const strategyFairProcessingOrder = [];\n  let strategyQueuesRemain = true;\n  while (strategyQueuesRemain) {\n    strategyQueuesRemain = false;\n    for (const strategyKey of strategyReviewOrder) {\n      const queue = strategyCandidateQueues.get(strategyKey);\n      if (queue && queue.length) {\n        strategyFairProcessingOrder.push(queue.shift());\n        strategyQueuesRemain = true;\n      }\n    }\n  }\n  candidates.splice(0, candidates.length, ...strategyFairProcessingOrder);";
once(
  "  let forecastChecks = 0;\n  for (const candidate of candidates) {",
  strategyFairnessBlock + "\n" + "  const candidateSymbols = new Set(candidates.map((x) => x.symbol));\n  const noSetupSymbols = symbols.filter((symbol) => symbol !== \"MON\" && !candidateSymbols.has(symbol));\n  const scanSnapshot = {at:now,scanStatus:candidates.length ? \"CANDIDATES_FOUND\" : \"NO_TECHNICAL_SETUP\",watchCount:symbols.length,scannedSymbols:symbols.filter((symbol) => symbol !== \"MON\"),historySymbols:hist.size,candleLevelSymbols:candleStructureRows.size,trendEntryMarkets:[\"BTC\",\"ETH\",\"SOL\",\"BNB\",\"HYPE\",\"XRP\",\"ONDO\",\"KPEPE\",\"TRX\",\"AAVE\",\"ADA\",\"DOGE\",\"LINK\",\"PUMP\",\"SEI\",\"SUI\",\"UNI\",\"VIRTUAL\"],marketOrderOffset:symbolRotationOffset,strategyReviewOrder,adaptiveLearning:{closedTradeCount:adaptiveLearning.closedTradeCount,byStrategy:adaptiveLearning.byStrategy},candidateCount:candidates.length,noSetupSymbols,scanDiagnostics:scanDiagnostics.slice(-120),candidates:candidates.map((x)=>({symbol:x.symbol,side:x.side,strategy:x.strategy,mode:x.mode,regime:x.regime,score:x.confidence,adaptiveScore:x.adaptiveScore,adaptiveMultiplier:x.adaptiveMultiplier,strategyPriority:x.strategyPriority,rsi:x.rsi,cci:x.cci}))};\n  for (const rejection of scanDiagnostics.slice(-30)) console.info(\"CIEL_ADVISOR_REJECT \" + JSON.stringify(rejection));\n  await env.CIEL_STATE.put(\"ciel:advisor:last-scan\", JSON.stringify(scanSnapshot), {expirationTtl:86400}).catch(()=>void 0);\n  console.info(\"CIEL_ADVISOR_SCAN \" + JSON.stringify({at:now,scanStatus:scanSnapshot.scanStatus,watchCount:scanSnapshot.watchCount,candidateCount:scanSnapshot.candidateCount,noSetupSymbols:scanSnapshot.noSetupSymbols,diagnosticCount:scanDiagnostics.length}));\n  let forecastChecks=0;\n  let proposalCountThisCycle=0;\n  const maxProposalsPerCycle=3;\n  for (const candidate of candidates) {",
  "reserve forecast-review capacity for other watchlist markets"
);
once(
  '    if (forecastChecks >= 6 && !isScalpMode) continue;\n    if (!isScalpMode) forecastChecks++;',
  '    if (!isScalpMode) { if (forecastChecks >= 6) continue; forecastChecks++; }',
  "cap core trend reviews at three so other coins retain review capacity"
);

once(
  'const marker = await env.CIEL_STATE.get("ciel:telegram:webhook:auto-registration").catch(() => null);',
  'const marker = await env.CIEL_STATE.get("ciel:telegram:webhook:auto-registration").catch(() => null);\n        const advisorScanRaw = await env.CIEL_STATE.get("ciel:advisor:last-scan").catch(() => null);\n        let advisorScan = null; try { advisorScan = advisorScanRaw ? JSON.parse(advisorScanRaw) : null; } catch { advisorScan = null; }\n        const advisorCycleStatusRaw = await env.CIEL_STATE.get("ciel:advisor:last-cycle-status:v1").catch(() => null);\n        let advisorCycleStatus = null; try { advisorCycleStatus = advisorCycleStatusRaw ? JSON.parse(advisorCycleStatusRaw) : null; } catch { advisorCycleStatus = null; }\n        const proposalExpiryErrorRaw = await env.CIEL_STATE.get("ciel:advisor:proposal-expiry:last-error:v1").catch(() => null);\n        let proposalExpiryError = null; try { proposalExpiryError = proposalExpiryErrorRaw ? JSON.parse(proposalExpiryErrorRaw) : null; } catch { proposalExpiryError = null; }',
  "expose the latest advisor scan through protected diagnostics",
);
once(
  'telegramWebhookRegistrationMarkerPresent: Boolean(marker)',
  'telegramWebhookRegistrationMarkerPresent: Boolean(marker), advisorScan, advisorCycleStatus, proposalExpiryError',
  "include strategy rejection and adaptive-learning summaries in diagnostics",
);

once("const strategyStats = { rangeScalp: modeStats(\"RANGE_SCALP\"), trendHold: modeStats(\"TREND_HOLD\"), legacy: modeStats(\"LEGACY\") };","const strategyStats = { trendHold: modeStats(\"TREND_HOLD\") };","report only the active TREND_HOLD strategy");

once("lines.push(\"\", \"STRATEGY PERFORMANCE (CLOSED PAPER TRADES)\", \"Range scalps: \" + describeMode(data.strategyStats.rangeScalp), \"Trend holds: \" + describeMode(data.strategyStats.trendHold));","lines.push(\"\", \"STRATEGY PERFORMANCE (CLOSED PAPER TRADES)\", \"Trend holds: \" + describeMode(data.strategyStats.trendHold));","print only active trend-hold performance in /profits");
once(
  'const reviewed = candidate.strategy === "5M_TREND+1M_PULLBACK+RECLAIM"',
  'const reviewed = candidate.strategy === "5M_TREND_CONTINUATION+BREAKOUT_RETEST"\n      ? { verdict:"WAIT", reason:"Closed 5m EMA trend, breakout, retest, volume, freshness and market-quality gates passed; deterministic continuation review avoids duplicate Gemini calls.", flags:["LOCAL_TREND_BREAKOUT_RETEST"], model:"CIEL deterministic trend continuation guard", queries:[], sources:[] }\n      : candidate.strategy === "5M_TREND+1M_PULLBACK+RECLAIM"',
  "use deterministic local review for validated trend continuation and pullback candidates",
);
once(
  '"LOCAL_RANGE_SCALP_REVIEW", "LOCAL_TREND_PULLBACK_ENTRY"',
  '"LOCAL_RANGE_SCALP_REVIEW", "LOCAL_TREND_PULLBACK_ENTRY", "LOCAL_TREND_BREAKOUT_RETEST"',
  "allow the deterministic continuation review through existing forecast and market-quality gates",
);
once(
  '!["CIEL deterministic range guard","CIEL deterministic trend pullback guard"].includes(reviewed.model)',
  '!["CIEL deterministic range guard","CIEL deterministic trend pullback guard","CIEL deterministic trend continuation guard"].includes(reviewed.model)',
  "mark 5m continuation as deterministic technical confirmation rather than missing AI confirmation",
);


function patchGeminiMultiProjectFailover() {
  const replaceOnce = (before, after, label) => {
    const count = source.split(before).length - 1;
    if (count !== 1) throw new Error("Gemini failover patch " + label + ": expected one match, found " + count);
    source = source.replace(before, after);
  };
  const cooldownGuard = /if\s*\(\s*Number\(cooldown\.untilMs\)\s*>\s*Date\.now\(\)\s*\)\s*\{/;
  const allKeysGuard = /if\s*\(\s*cooldown\.allKeysFailed\s*===\s*true\s*&&\s*Number\(cooldown\.untilMs\)\s*>\s*Date\.now\(\)\s*\)\s*\{/;
  if (cooldownGuard.test(source)) {
    source = source.replace(cooldownGuard, "if (cooldown.allKeysFailed === true && Number(cooldown.untilMs) > Date.now()) {");
  } else if (!allKeysGuard.test(source)) {
    throw new Error("Gemini failover patch only honor cooldown after all keys fail: cooldown guard not found; context=" + source.slice(Math.max(0, source.indexOf("cooldownKey") - 120), source.indexOf("cooldownKey") + 700));
  }
  replaceOnce("for (let i = 0; i < keys.length && transientAttempts < 2; i++) {",
    "for (let i = 0; i < keys.length; i++) {", "attempt every configured key");
  replaceOnce("let transientAttempts = 0;",
    'let quotaFailures = 0, maxRetryAt = 0, lastFailure = "Gemini request failed."; ',
    "track all-key failure state");
  const start = source.indexOf("if (r.status === 429) {", source.indexOf("for (let i = 0; i < keys.length; i++) {"));
  const end = source.indexOf("const data = await r.json();", start);
  if (start < 0 || end < 0) throw new Error("Gemini failover HTTP block not found");
  const httpBlock = [
    "if (!r.ok) {",
    ' const bodyText = await r.text().catch(() => "");',
    " let errorBody = {}; try { errorBody = bodyText ? JSON.parse(bodyText) : {}; } catch {}",
    ' const errorCode = errorBody?.error?.status || errorBody?.error?.code || "HTTP_" + r.status;',
    ' const errorMessage3 = errorBody?.error?.message || bodyText || "No error details returned."; ',
    ' lastFailure = "Gemini HTTP " + r.status + " " + String(errorCode) + ": " + String(errorMessage3).slice(0,150);',
    " if (r.status === 429) {",
    "  quotaFailures++; let retryMs = 60000;",
    '  const retryHeader = r.headers.get("retry-after"), retryNumber = Number(retryHeader), retryDate = Date.parse(retryHeader || "");',
    "  if (Number.isFinite(retryNumber) && retryNumber >= 0) retryMs = Math.max(retryMs,retryNumber*1000); else if (Number.isFinite(retryDate)) retryMs = Math.max(retryMs,retryDate-Date.now());",
    '  for (const detail of (Array.isArray(errorBody?.error?.details) ? errorBody.error.details : [])) { const value=detail?.retryDelay||detail?.retry_delay; if(typeof value==="string"&&value.endsWith("s"))retryMs=Math.max(retryMs,Number(value.slice(0,-1))*1000); }',
    "  maxRetryAt=Math.max(maxRetryAt,Date.now()+retryMs);",
    " }",
    ' await env.CIEL_STATE.put("ciel:gemini:key-cursor",String((ix+1)%keys.length),{expirationTtl:86400});',
    " continue;",
    "}",
    ""
  ].join("\n");
  source = source.slice(0, start) + httpBlock + source.slice(end);
  const outIndex = source.indexOf("const out = { verdict, paperMarginMon:");
  const catchStart = source.indexOf("} catch (e) {", outIndex);
  const loopEnd = source.indexOf('\n  }\n  await env.CIEL_STATE.put("ciel:gemini:key-cursor", String((cursor + 1)', catchStart);
  if (outIndex < 0 || catchStart < 0 || loopEnd < 0) throw new Error("Gemini failover catch block not found");
  const catchBlock = [
    "} catch(e){",
    " lastFailure=String(e).slice(0,180);",
    ' await env.CIEL_STATE.put("ciel:gemini:key-cursor",String((ix+1)%keys.length),{expirationTtl:86400});',
    " continue;",
    "}"
  ].join("\n");
  source = source.slice(0, catchStart) + catchBlock + source.slice(loopEnd);
  replaceOnce("const out = { verdict, paperMarginMon:",
    "const out = { verdict, keyIndexUsed: ix + 1, configuredKeyCount: keys.length, paperMarginMon:",
    "expose successful key index");
  const oldTail = 'await env.CIEL_STATE.put("ciel:gemini:key-cursor", String((cursor + 1) % keys.length), { expirationTtl: 86400 });\n  return wait("No Gemini key completed review after invalid-credential rotation.", "GEMINI_KEYS_FAILED");';
  const newTail = [
    "const allQuotaLimited=quotaFailures===keys.length;",
    "const untilMs=allQuotaLimited?Math.max(Date.now()+60000,maxRetryAt):Date.now()+60000;",
    'await env.CIEL_STATE.put(cooldownKey,JSON.stringify({allKeysFailed:true,failures:keys.length,httpStatus:allQuotaLimited?429:503,errorCode:allQuotaLimited?"ALL_KEYS_RATE_LIMITED":"ALL_KEYS_FAILED",message:String(lastFailure).slice(0,170),lastFailureAt:Date.now(),untilMs}),{expirationTtl:604800});',
    'await env.CIEL_STATE.put("ciel:gemini:key-cursor",String((cursor+1)%keys.length),{expirationTtl:86400});',
    'return {...wait("All "+keys.length+" configured Gemini keys failed. Last error: "+String(lastFailure).slice(0,150)+". Retry after "+Math.ceil((untilMs-Date.now())/60000)+" minute(s).",allQuotaLimited?"GEMINI_RATE_LIMIT":"GEMINI_KEYS_FAILED"),flags:[allQuotaLimited?"GEMINI_RATE_LIMIT":"GEMINI_KEYS_FAILED","GEMINI_COOLDOWN"],httpStatus:allQuotaLimited?429:503,retryAt:untilMs,retryInSeconds:Math.ceil((untilMs-Date.now())/1000)};'
  ].join("\n");
  replaceOnce(oldTail, newTail, "apply cooldown only after all keys fail");
}
patchGeminiMultiProjectFailover();

await writeFile(file,source);
console.log("Adaptive market patch complete: all 18 eligible 50x+ markets receive 5m trend-continuation coverage; BTC/ETH/SOL retain primary priority; seven core markets retain 1m pullback/reclaim coverage; ZEC and below-50x markets are excluded; adaptive learning affects ranking only.");
