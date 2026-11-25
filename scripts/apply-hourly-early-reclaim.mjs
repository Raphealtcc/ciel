import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

const start = source.indexOf("function analyzeHourlyTrendPullback(");
const endMarker = '__name(analyzeHourlyTrendPullback,"analyzeHourlyTrendPullback");';
const end = source.indexOf(endMarker, start);
if (start < 0 || end < 0) throw new Error("Hourly trend pullback detector not found; refusing to patch.");
let detector = source.slice(start, end + endMarker.length);

const freshnessAnchor = 'function analyzeHourlyTrendPullback(symbol,fiveMinuteRows,now,diagnostics=null){';
const freshnessReplacement = `function analyzeHourlyTrendPullback(symbol,fiveMinuteRows,now,diagnostics=null){
  const rawRows=Array.isArray(fiveMinuteRows)?fiveMinuteRows:[];
  const newestRaw=rawRows.reduce((best,row)=>{
    const openAt=Number(row?.open_ts_ms)||0;
    return openAt>Number(best?.open_ts_ms||0)?row:best;
  },null);
  const newestOpenAt=Number(newestRaw?.open_ts_ms)||0;
  const newestCloseAt=Number(newestRaw?.close_ts_ms)||newestOpenAt+300e3;
  if(!(newestCloseAt>0)||now-newestCloseAt>7*60e3||newestCloseAt>now+15e3){
    if(Array.isArray(diagnostics))diagnostics.push({symbol,strategy:"HOURLY_TREND_PULLBACK",reason:"HOURLY_PULLBACK_STALE_5M_CANDLE",candleAgeMs:now-newestCloseAt});
    return null;
  }`;
if(!source.includes(freshnessAnchor)) throw new Error("Hourly detector freshness insertion point missing");
if(!detector.includes('const newestRaw=rawRows.reduce')) {
  const count=detector.split(freshnessAnchor).length-1;
  if(count!==1) throw new Error("Hourly freshness guard expected one detector start, found "+count);
  detector=detector.replace(freshnessAnchor,freshnessReplacement);
}
function once(before, after, label) {
  const count = detector.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected one exact match, found " + count);
  detector = detector.replace(before, after);
}

once(
  '  const reclaimed=side==="LONG"?last.c>last.o&&last.c>previous.h&&last.c>fast5:last.c<last.o&&last.c<previous.l&&last.c<fast5;\n  if(!reclaimed)return reject("HOURLY_PULLBACK_5M_RECLAIM_NOT_CONFIRMED",{side,lastClose:last.c,previousHigh:previous.h,previousLow:previous.l,ema9:fast5});',
  "  const strictReclaim=side===\"LONG\"\n" +
  "    ? last.c>last.o&&last.c>previous.h&&last.c>fast5\n" +
  "    : last.c<last.o&&last.c<previous.l&&last.c<fast5;\n" +
  "  const earlyReclaim=!strictReclaim&&(side===\"LONG\"\n" +
  "    ? last.c>last.o&&last.c>previous.c&&last.c>fast5&&(last.c-last.o)>=atr*0.18\n" +
  "    : last.c<last.o&&last.c<previous.c&&last.c<fast5&&(last.o-last.c)>=atr*0.18);\n" +
  "  const reclaimed=strictReclaim||earlyReclaim;\n" +
  "  const reclaimType=strictReclaim?\"PREVIOUS_CANDLE_BREAK\":earlyReclaim?\"EMA9_RECOVERY\":null;\n" +
  "  if(!reclaimed)return reject(\"HOURLY_PULLBACK_5M_RECLAIM_NOT_CONFIRMED\",{side,lastClose:last.c,previousClose:previous.c,previousHigh:previous.h,previousLow:previous.l,ema9:fast5,earlyRecoveryBodyAtr:Math.abs(last.c-last.o)/atr});",
  "add a separate closed-candle EMA9 recovery path"
);

once(
  '  const requiredVolume=avgVolume>0?Math.max(avgVolume*0.35,touchAverageVolume*1.10):touchAverageVolume*1.10;',
  '  const requiredVolume=avgVolume>0?Math.max(avgVolume*(earlyReclaim?0.85:0.35),touchAverageVolume*(earlyReclaim?1.25:1.10)):touchAverageVolume*(earlyReclaim?1.25:1.10);',
  "require stronger relative volume for early EMA9 recovery"
);

once(
  '  const targetPct=Math.max(0.25,stopPct*1.6);',
  '  const targetPct=Math.max(0.30,stopPct*1.8);',
  "keep a fee-aware reward target for the earlier entry"
);

once(
  '    scoreComponents:["1H_EMA9_EMA21_TREND","1H_6H_MOMENTUM","5M_EMA9_PULLBACK_TOUCH","5M_RECLAIM","5M_VOLUME_CONFIRMATION",...(fourHourDirection===side?["4H_TREND_ALIGNMENT"]:[])],',
  '     scoreComponents:["1H_EMA9_EMA21_TREND","1H_6H_MOMENTUM","5M_EMA9_PULLBACK_TOUCH",earlyReclaim?"5M_RECLAIM_EMA9_RECOVERY":"5M_RECLAIM_PREVIOUS_HIGH","5M_VOLUME_CONFIRMATION",...(fourHourDirection===side?["4H_TREND_ALIGNMENT"]:[])],',
  "record which reclaim type confirmed the setup"
);

once(
  '    chartEvidence:{hourlyEma9:hFast,hourlyEma21:hSlow,hourlyReturn6hPct:return6h,fourHourDirection,ema9m5:fast5,ema21m5:slow5,atr5m:atr,volumeRatio:avgVolume>0?last.v/avgVolume:null,touchVolumeRatio:touchAverageVolume>0?last.v/touchAverageVolume:null,touchCount:touched.length},',
  '     chartEvidence:{hourlyEma9:hFast,hourlyEma21:hSlow,hourlyReturn6hPct:return6h,fourHourDirection,ema9m5:fast5,ema21m5:slow5,atr5m:atr,volumeRatio:avgVolume>0?last.v/avgVolume:null,touchVolumeRatio:touchAverageVolume>0?last.v/touchAverageVolume:null,touchCount:touched.length,reclaimType},',
  "expose the reclaim type in evidence"
);

once(
  '    reason:"A confirmed 1h EMA9/EMA21 trend and six-hour direction align with a closed 5m EMA9 pullback, fresh reclaim and volume confirmation."};',
  '     reason:earlyReclaim?"A confirmed 1h trend and six-hour move align with a closed 5m EMA9 pullback, a strong recovery candle above/below EMA9, and elevated relative volume. It need not clear the previous candle\'s entire high/low.":"A confirmed 1h EMA9/EMA21 trend and six-hour direction align with a closed 5m EMA9 pullback, fresh previous-candle break and volume confirmation."};',
  "describe early and strict reclaim paths accurately"
);

source = source.slice(0, start) + detector + source.slice(end + endMarker.length);
await writeFile(file, source);
console.log("Applied hourly early-reclaim path. Strict trend direction, pullback touch, stronger early-reclaim volume, 0.45% stop cap, and existing market-quality/risk checks remain in place.");