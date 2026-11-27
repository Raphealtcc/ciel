import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const file = path.join(process.cwd(), "reconstructed", "patched-worker.js");
let source = await readFile(file, "utf8");
const start = source.indexOf("function analyzeCoreTrendContinuation(");
const endMarker = '__name(analyzeCoreTrendContinuation,"analyzeCoreTrendContinuation");';
const end = source.indexOf(endMarker, start);
if (start < 0 || end < 0) throw new Error("Existing core trend-continuation detector not found; refusing to patch.");
const after = end + endMarker.length;
const replacement = `function analyzeCoreTrendContinuation(symbol, fiveMinuteRows, now, diagnostics = null) {
  const reject=(reason,details={})=>{if(Array.isArray(diagnostics))diagnostics.push({symbol,strategy:"TREND_BREAKOUT_RETEST",reason,...details});return null;};
  const rows=(Array.isArray(fiveMinuteRows)?fiveMinuteRows:[]).map(row=>({
    t:Number(row.close_ts_ms||row.open_ts_ms+300e3),o:Number(row.open_price),h:Number(row.high_price),
    l:Number(row.low_price),c:Number(row.close_price),v:Number(row.volume)||0
  })).filter(c=>c.t>0&&[c.o,c.h,c.l,c.c].every(v=>Number.isFinite(v)&&v>0)&&c.h>=c.l).sort((a,b)=>a.t-b.t);
  if(rows.length<40)return reject("CONTINUATION_INSUFFICIENT_CLOSED_5M_HISTORY",{closedBars:rows.length});
  const last=rows[rows.length-1];
  if(now-last.t>7*60e3||last.t>now+15e3)return reject("CONTINUATION_STALE_OR_FUTURE_5M_CANDLE",{candleAgeMs:now-last.t});
  const emaSeries=(values,period)=>{
    if(values.length<period)return [];
    const k=2/(period+1),out=[values[0]];
    for(let i=1;i<values.length;i++)out.push(values[i]*k+out[i-1]*(1-k));
    return out;
  };
  const closes=rows.map(c=>c.c),fastSeries=emaSeries(closes,9),slowSeries=emaSeries(closes,21);
  if(fastSeries.length!==rows.length||slowSeries.length!==rows.length)return reject("CONTINUATION_EMA_SERIES_UNAVAILABLE");
  const fast=fastSeries.at(-1),slow=slowSeries.at(-1),priorFast=fastSeries.at(-2);
  const trueRanges=rows.slice(-15).map((c,i)=>{
    const previous=rows[Math.max(0,rows.length-15+i-1)]?.c??c.c;
    return Math.max(c.h-c.l,Math.abs(c.h-previous),Math.abs(c.l-previous));
  });
  const atr=trueRanges.reduce((a,b)=>a+b,0)/trueRanges.length;
  if(!(atr>0))return reject("CONTINUATION_ATR_UNAVAILABLE");

  // Confirm actual swing structure, not merely a rising/falling moving average.
  const pivotsHigh=[],pivotsLow=[],structureRows=rows.slice(-32,-2);
  for(let i=2;i<structureRows.length-2;i++){
    const c=structureRows[i],left=structureRows.slice(i-2,i),right=structureRows.slice(i+1,i+3);
    if(left.every(x=>c.h>=x.h)&&right.every(x=>c.h>x.h))pivotsHigh.push(c.h);
    if(left.every(x=>c.l<=x.l)&&right.every(x=>c.l<x.l))pivotsLow.push(c.l);
  }
  if(pivotsHigh.length<2||pivotsLow.length<2)return reject("CONTINUATION_INSUFFICIENT_SWING_PIVOTS",{pivotHighCount:pivotsHigh.length,pivotLowCount:pivotsLow.length});
  const higherHighs=pivotsHigh.at(-1)>pivotsHigh.at(-2);
  const higherLows=pivotsLow.at(-1)>pivotsLow.at(-2);
  const lowerHighs=pivotsHigh.at(-1)<pivotsHigh.at(-2);
  const lowerLows=pivotsLow.at(-1)<pivotsLow.at(-2);

  // Wilder RSI(14), MACD(12,26,9), and closed-candle volume confirmation.
  const changes=closes.slice(1).map((v,i)=>v-closes[i]);
  let gains=0,losses=0;
  for(let i=0;i<14;i++){gains+=Math.max(0,changes[i]||0);losses+=Math.max(0,-(changes[i]||0));}
  gains/=14;losses/=14;
  for(let i=14;i<changes.length;i++){gains=(gains*13+Math.max(0,changes[i]))/14;losses=(losses*13+Math.max(0,-changes[i]))/14;}
  const rsi=losses===0?100:100-100/(1+gains/losses);
  const ema12=emaSeries(closes,12),ema26=emaSeries(closes,26);
  const macd=ema12.map((v,i)=>i>=25?v-ema26[i]:null).filter(v=>v!==null);
  const signal=emaSeries(macd,9);
  if(signal.length<2)return reject("CONTINUATION_MACD_SERIES_UNAVAILABLE");
  const histogram=macd.at(-1)-signal.at(-1),priorHistogram=macd.at(-2)-signal.at(-2);
  const base=rows.slice(-25,-5);
  const resistance=Math.max(...base.map(c=>c.h)),support=Math.min(...base.map(c=>c.l));
  const averageVolume=rows.slice(-21,-1).reduce((sum,c)=>sum+c.v,0)/20;
  // A valid retest often prints less volume than the breakout. Search the
  // previous five closed 5m bars for the breakout, and require the breakout
  // itself to carry at least 1.05x its 20-bar average volume.
  const breakoutWindow=rows.slice(-6,-1);
  const longBreakoutCandle=[...breakoutWindow].reverse().find(c=>c.c>resistance+atr*0.05&&c.c>c.o);
  const shortBreakoutCandle=[...breakoutWindow].reverse().find(c=>c.c<support-atr*0.05&&c.c<c.o);
  const longVolumeOk=!longBreakoutCandle||averageVolume<=0||longBreakoutCandle.v>=averageVolume*1.05;
  const shortVolumeOk=!shortBreakoutCandle||averageVolume<=0||shortBreakoutCandle.v>=averageVolume*1.05;

  let side=null,pivot=0,breakout=null,momentumLevel=null;
  const longTrend=fast>slow&&fast>priorFast&&higherHighs&&higherLows;
  const shortTrend=fast<slow&&fast<priorFast&&lowerHighs&&lowerLows;
  const longMomentum=rsi>=52&&rsi<=76&&histogram>0&&histogram>=priorHistogram;
  const shortMomentum=rsi>=24&&rsi<=48&&histogram<0&&histogram<=priorHistogram;
  const longBreakout=Boolean(longBreakoutCandle)&&last.l<=resistance+atr*0.2&&last.l>=resistance-atr*0.4&&last.c>resistance&&last.c>last.o;
  const shortBreakout=Boolean(shortBreakoutCandle)&&last.h>=support-atr*0.2&&last.h<=support+atr*0.4&&last.c<support&&last.c<last.o;
  if(longTrend&&longMomentum&&longBreakout&&longVolumeOk){side="LONG";breakout=longBreakoutCandle;pivot=Math.min(last.l,breakout.l);}
  else if(shortTrend&&shortMomentum&&shortBreakout&&shortVolumeOk){side="SHORT";breakout=shortBreakoutCandle;pivot=Math.max(last.h,breakout.h);}
  let momentumEntry=false;
  if(!side){
    const recentMomentum=rows.slice(-13,-1);
    const momentumHigh=Math.max(...recentMomentum.map(c=>c.h)),momentumLow=Math.min(...recentMomentum.map(c=>c.l));
    const momentumBody=Math.abs(last.c-last.o);
    const momentumVolumeOk=averageVolume>0&&last.v>=averageVolume*1.10;
    const momentumLong=fast>slow&&fast>priorFast&&last.c>last.o&&last.c>momentumHigh&&last.c>fast&&
      last.c-fast<=atr*1.5&&momentumBody>=atr*0.20&&momentumVolumeOk;
    const momentumShort=fast<slow&&fast<priorFast&&last.c<last.o&&last.c<momentumLow&&last.c<fast&&
      fast-last.c<=atr*1.5&&momentumBody>=atr*0.20&&momentumVolumeOk;
    if(momentumLong){side="LONG";breakout=last;pivot=Math.min(...rows.slice(-4).map(c=>c.l));momentumEntry=true;momentumLevel=momentumHigh;}
    else if(momentumShort){side="SHORT";breakout=last;pivot=Math.max(...rows.slice(-4).map(c=>c.h));momentumEntry=true;momentumLevel=momentumLow;}
  }
  if(!side){
    if(longBreakout&&!longVolumeOk||shortBreakout&&!shortVolumeOk)return reject("CONTINUATION_BREAKOUT_VOLUME_CONFIRMATION_FAILED",{averageVolume,breakoutVolume:longBreakout?longBreakoutCandle?.v:shortBreakoutCandle?.v,retestVolume:last.v});
    const emaUp=fast>slow&&fast>priorFast,emaDown=fast<slow&&fast<priorFast;
    const structureUp=higherHighs&&higherLows,structureDown=lowerHighs&&lowerLows;
    if(!emaUp&&!emaDown)return reject("CONTINUATION_EMA_DIRECTION_NOT_CONFIRMED",{ema9:fast,ema21:slow,priorEma9:priorFast});
    if(!(emaUp&&structureUp)&&!(emaDown&&structureDown))return reject("CONTINUATION_SWING_STRUCTURE_NOT_CONFIRMED",{higherHighs,higherLows,lowerHighs,lowerLows,rsi,macdHistogram:histogram,priorMacdHistogram:priorHistogram,longBreakout,shortBreakout,longMomentum,shortMomentum,lastClose:last.c,lastOpen:last.o,lastVolume:last.v,averageVolume,bodyAtr:atr>0?Math.abs(last.c-last.o)/atr:null,ema9:fast,ema21:slow});
    if(!(longMomentum||shortMomentum))return reject("CONTINUATION_RSI_MACD_MOMENTUM_NOT_CONFIRMED",{rsi,histogram,priorHistogram});
    if(!(longBreakout||shortBreakout))return reject("CONTINUATION_BREAKOUT_RETEST_NOT_CONFIRMED",{resistance,support,breakoutClose:null,retestLow:last.l,retestHigh:last.h,retestClose:last.c,breakoutWindowBars:breakoutWindow.length});
    return reject("CONTINUATION_DIRECTIONAL_CONFLUENCE_NOT_CONFIRMED");
  }

  const raw=side==="LONG"?(last.c-pivot+atr*0.1)/last.c*100:(pivot-last.c+atr*0.1)/last.c*100;
  const stopPct=Math.max(0.12,raw);
  if(!(stopPct<=0.45))return reject("CONTINUATION_STOP_WIDER_THAN_0_45_PCT",{stopPct});
  const targetPct=Math.max(0.3,stopPct*1.8);
  const bodyStrength=Math.min(0.04,Math.abs(last.c-last.o)/last.c*0.1);
  const confidence=Math.min(0.9,0.78+bodyStrength+0.02);
  return {
    symbol,side,entry:last.c,stopPct,targetPct,confidence,
    scoreComponents:momentumEntry
      ? ["5M_EMA_TREND","5M_RANGE_EXPANSION","5M_MOMENTUM_CLOSE","RELATIVE_VOLUME_CONFIRMATION"]
      : ["5M_EMA_TREND","5M_HIGHER_HIGHS_HIGHER_LOWS","5M_MACD_MOMENTUM","5M_RSI_MOMENTUM","5M_BREAKOUT_RETEST","5M_VOLUME_CONFIRMATION"],
    scoreModel:momentumEntry?"core-5m-momentum-continuation-v1":"core-5m-chart-confluence-v2",
    strategy:momentumEntry?"5M_TREND_MOMENTUM_BREAKOUT":"5M_STRUCTURE+EMA+MACD+RSI+BREAKOUT_RETEST",
    regime:side==="LONG"?"TREND_UP":"TREND_DOWN",mode:"TREND_HOLD",holdMinutes:180,
    rsi,bounce:null,cci:null,stochRsi:null,rangePositionPct:null,
    chartEvidence:{entryType:momentumEntry?"MOMENTUM_BREAKOUT":"BREAKOUT_RETEST",higherHighs,higherLows,lowerHighs,lowerLows,ema9:fast,ema21:slow,macdHistogram:histogram,priorMacdHistogram:priorHistogram,rsi,breakoutLevel:momentumEntry?momentumLevel:(side==="LONG"?resistance:support),averageVolume,breakoutVolume:breakout.v,retestVolume:last.v,breakoutAgeBars:rows.length-1-rows.indexOf(breakout)},
    reason:momentumEntry
      ?"Closed 5m candles confirm EMA9/EMA21 trend, a fresh close beyond the prior 12-candle range, minimum body expansion, relative volume and a capped extension. A separate retest is not required."
      :"Closed 5m candles confirm swing structure, EMA9/EMA21 direction, MACD momentum, RSI regime, a volume-backed range break and a successful retest. Mixed evidence is rejected."
  };
}
__name(analyzeCoreTrendContinuation,"analyzeCoreTrendContinuation");`;
source = source.slice(0,start) + replacement + source.slice(after);
await writeFile(file,source);
console.log("Enhanced the trend-only 5m breakout-retest detector; all retained entries use TREND_HOLD.");
