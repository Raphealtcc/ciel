import { readFile, writeFile } from "node:fs/promises";
const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}
function replaceFunction(name, endMarker, replacement, appendName = true, preserveEndMarker = false) {
  const start = source.indexOf("function " + name + "(");
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error("Missing function boundary: " + name);
  const suffix = source.slice(preserveEndMarker ? end : end + endMarker.length);
  source = source.slice(0, start) + replacement + (appendName ? "\n__name(" + name + ", " + JSON.stringify(name) + ");\n" : "\n") + suffix;
}
replaceFunction("aggregateCachedCandleLevels", "function getCandleStructureMap", `function aggregateCachedCandleLevels(candles, now) {
  const rows = (Array.isArray(candles) ? candles : [])
    .filter((c) => Number(c?.close_ts_ms) <= now && Number(c?.open_ts_ms) > 0 &&
      Number(c?.low_price) > 0 && Number(c?.high_price) >= Number(c?.low_price))
    .sort((a,b)=>Number(a.open_ts_ms)-Number(b.open_ts_ms));
  if (!rows.length) return null;
  const byHour = new Map(), by15m = new Map();
  for (const c of rows) {
    const openAt=Number(c.open_ts_ms), low=Number(c.low_price), high=Number(c.high_price);
    const hourBucket=Math.floor(openAt/36e5)*36e5;
    const h=byHour.get(hourBucket)||{bucket_ms:hourBucket,low_price:Infinity,high_price:-Infinity};
    h.low_price=Math.min(h.low_price,low);h.high_price=Math.max(h.high_price,high);byHour.set(hourBucket,h);
    const bucket15=Math.floor(openAt/9e5)*9e5;
    const q=by15m.get(bucket15)||{bucket_ms:bucket15,low_price:Infinity,high_price:-Infinity,count:0};
    q.low_price=Math.min(q.low_price,low);q.high_price=Math.max(q.high_price,high);q.count++;by15m.set(bucket15,q);
  }
  const hours=[...byHour.values()].sort((a,b)=>a.bucket_ms-b.bucket_ms);
  const bars15=[...by15m.values()].sort((a,b)=>a.bucket_ms-b.bucket_ms);
  const hour=Math.floor(now/36e5)*36e5, current=hours.find(x=>x.bucket_ms===hour);
  const prior=hours.find(x=>x.bucket_ms===hour-36e5);
  const current4h=Math.floor(now/(4*36e5))*4*36e5;
  const prior4hRows=hours.filter(x=>x.bucket_ms>=current4h-4*36e5&&x.bucket_ms<current4h);
  const prior15Bucket=Math.floor(now/9e5)*9e5-9e5;
  const prior15=bars15.find(x=>x.bucket_ms===prior15Bucket);
  const prior15Rows=bars15.filter(x=>x.bucket_ms>=prior15Bucket-3*9e5&&x.bucket_ms<=prior15Bucket);
  const previous5=rows.at(-1), prior5=rows.at(-2);
  const swing5=rows.slice(-7,-1);
  const recent24=rows.filter(x=>Number(x.close_ts_ms)>=now-24*36e5);
  const trueRanges=rows.slice(-16).map((c,i)=>{
    const previous=rows[Math.max(0,rows.length-16+i-1)];
    return Math.max(Number(c.high_price)-Number(c.low_price),
      Math.abs(Number(c.high_price)-Number(previous?.close_price||c.close_price)),
      Math.abs(Number(c.low_price)-Number(previous?.close_price||c.close_price)));
  });
  const atr5m=trueRanges.length?trueRanges.reduce((a,b)=>a+b,0)/trueRanges.length:null;
  return {
    dayLow:recent24.length?Math.min(...recent24.map(x=>Number(x.low_price))):Math.min(...rows.map(x=>Number(x.low_price))),
    dayHigh:recent24.length?Math.max(...recent24.map(x=>Number(x.high_price))):Math.max(...rows.map(x=>Number(x.high_price))),
    currentHourLow:current?.low_price??null,currentHourHigh:current?.high_price??null,
    priorHourLow:prior?.low_price??null,priorHourHigh:prior?.high_price??null,
    priorFourHourLow:prior4hRows.length?Math.min(...prior4hRows.map(x=>x.low_price)):null,
    priorFourHourHigh:prior4hRows.length?Math.max(...prior4hRows.map(x=>x.high_price)):null,
    currentFourHourLow:hours.filter(x=>x.bucket_ms>=current4h).length?Math.min(...hours.filter(x=>x.bucket_ms>=current4h).map(x=>x.low_price)):null,
    currentFourHourHigh:hours.filter(x=>x.bucket_ms>=current4h).length?Math.max(...hours.filter(x=>x.bucket_ms>=current4h).map(x=>x.high_price)):null,
    prior15mLow:prior15?.low_price??null,prior15mHigh:prior15?.high_price??null,
    prior15mSwingLow:prior15Rows.length?Math.min(...prior15Rows.map(x=>x.low_price)):null,
    prior15mSwingHigh:prior15Rows.length?Math.max(...prior15Rows.map(x=>x.high_price)):null,
    prior5mLow:prior5?Number(prior5.low_price):null,prior5mHigh:prior5?Number(prior5.high_price):null,
    rolling30mLow:swing5.length?Math.min(...swing5.map(x=>Number(x.low_price))):null,
    rolling30mHigh:swing5.length?Math.max(...swing5.map(x=>Number(x.high_price))):null,
    atr5m,latestBucket:hours.length?hours.at(-1).bucket_ms:0,buckets:hours.length
  };
}`, false, true);
replaceFunction("analyzeCandleLevelReversal", '__name(analyzeCandleLevelReversal,"analyzeCandleLevelReversal");', `function analyzeCandleLevelReversal(symbol, rows, levels, now) {
  const reject=(reason,details={})=>null;
  if(!levels)return null;
  const points=(Array.isArray(rows)?rows:[]).map(x=>({t:Number(x.ts_ms),p:Number(x.mid_price)}))
    .filter(x=>x.t>0&&x.p>0&&x.t<=now).sort((a,b)=>a.t-b.t);
  if(points.length<8)return null;
  const last=points.at(-1);
  if(now-last.t>120000||last.t>now+30000)return null;
  const pointAt=(minutes)=>{for(let i=points.length-2;i>=0;i--)if(points[i].t<=last.t-minutes*60000)return points[i];return null;};
  const p3=pointAt(3),p5=pointAt(5);
  if(!p3||!p5)return null;
  const r3=(last.p/p3.p-1)*100,r5=(last.p/p5.p-1)*100;
  const recent=points.filter(x=>x.t>=last.t-15*60000);
  if(recent.length<4)return null;
  const recentLow=Math.min(...recent.map(x=>x.p)),recentHigh=Math.max(...recent.map(x=>x.p));
  const atrPct=Number(levels.atr5m)>0?Number(levels.atr5m)/last.p*100:0.08;
  const candidates=[
    ["5M_SWING_LOW",Number(levels.rolling30mLow),"LOW"],
    ["PREVIOUS_5M_LOW",Number(levels.prior5mLow),"LOW"],
    ["15M_SWING_LOW",Number(levels.prior15mSwingLow),"LOW"],
    ["PREVIOUS_15M_LOW",Number(levels.prior15mLow),"LOW"],
    ["PREVIOUS_HOUR_LOW",Number(levels.priorHourLow),"LOW"],
    ["PREVIOUS_4H_LOW",Number(levels.priorFourHourLow),"LOW"],
    ["24H_LOW",Number(levels.dayLow),"LOW"],
    ["5M_SWING_HIGH",Number(levels.rolling30mHigh),"HIGH"],
    ["PREVIOUS_5M_HIGH",Number(levels.prior5mHigh),"HIGH"],
    ["15M_SWING_HIGH",Number(levels.prior15mSwingHigh),"HIGH"],
    ["PREVIOUS_15M_HIGH",Number(levels.prior15mHigh),"HIGH"],
    ["PREVIOUS_HOUR_HIGH",Number(levels.priorHourHigh),"HIGH"],
    ["PREVIOUS_4H_HIGH",Number(levels.priorFourHourHigh),"HIGH"],
    ["24H_HIGH",Number(levels.dayHigh),"HIGH"]
  ].filter(x=>Number.isFinite(x[1])&&x[1]>0);
  const unique=[];
  for(const item of candidates){
    if(unique.some(x=>x[2]===item[2]&&Math.abs(x[1]/item[1]-1)*100<=Math.max(atrPct*0.35,0.025)))continue;
    unique.push(item);
  }
  const minSweepPct=clamp(atrPct*0.10,0.015,0.08);
  const maxSweepPct=clamp(atrPct*1.10,0.12,0.65);
  const lowSweeps=unique.filter(([name,level,side])=>{
    if(side!=="LOW")return false;
    const breachPct=(level-recentLow)/level*100, reclaimPct=(last.p/level-1)*100;
    return breachPct>=minSweepPct&&breachPct<=maxSweepPct&&reclaimPct>=0.012&&reclaimPct<=0.65&&last.p>level;
  }).map(([name,level])=>({name,level,breachPct:(level-recentLow)/level*100,reclaimPct:(last.p/level-1)*100}));
  const highSweeps=unique.filter(([name,level,side])=>{
    if(side!=="HIGH")return false;
    const breachPct=(recentHigh-level)/level*100, reclaimPct=(level/last.p-1)*100;
    return breachPct>=minSweepPct&&breachPct<=maxSweepPct&&reclaimPct>=0.012&&reclaimPct<=0.65&&last.p<level;
  }).map(([name,level])=>({name,level,breachPct:(recentHigh-level)/level*100,reclaimPct:(level/last.p-1)*100}));
  let side=null,sweeps=[],pivot=0;
  if(lowSweeps.length&&r3>=0.025&&r5>=0.015){
    side="LONG";sweeps=lowSweeps;
    pivot=recentLow;
  }else if(highSweeps.length&&r3<=-0.025&&r5<=-0.015){
    side="SHORT";sweeps=highSweeps;
    pivot=recentHigh;
  }
  if(!side)return null;
  sweeps.sort((a,b)=>Math.abs(last.p/a.level-1)-Math.abs(last.p/b.level-1));
  const selected=sweeps[0],distinctSources=new Set(sweeps.map(x=>x.name.replace(/^PREVIOUS_/,"").replace(/_LOW|_HIGH$/,""))).size;
  const buffer=Math.max(Number(levels.atr5m||0)*0.10,last.p*0.00035);
  const stopPrice=side==="LONG"?pivot-buffer:pivot+buffer;
  const stopPct=Math.abs(last.p-stopPrice)/last.p*100;
  const oppositeLevels=unique.filter(x=>x[2]===(side==="LONG"?"HIGH":"LOW")&&
    (side==="LONG"?x[1]>last.p:x[1]<last.p)).map(x=>x[1]);
  const nextOpposing=side==="LONG"?Math.min(...oppositeLevels):Math.max(...oppositeLevels);
  const structuralTarget=Number.isFinite(nextOpposing)&&nextOpposing>0?Math.abs(nextOpposing/last.p-1)*100:0;
  const targetPct=structuralTarget>0
    ? Math.min(1.25,structuralTarget*0.85,stopPct*2.4)
    : Math.min(1.25,Math.max(0.30,stopPct*1.8));
  if(!(stopPct>=0.12&&stopPct<=0.45&&targetPct>=stopPct*1.35))return null;
  const confluence=clamp(sweeps.length/4,0,1),reaction=clamp((Math.abs(r3)+Math.abs(r5))*0.5/0.30,0,1);
  const marketSelectionScore=clamp(0.48+confluence*0.30+reaction*0.22,0,1);
  const confidence=Math.min(0.90,0.75+confluence*0.08+reaction*0.05);
  return {
    symbol:String(symbol||"").toUpperCase(),side,entry:last.p,stopPct,targetPct,confidence,
    marketSelectionScore,levelsSwept:sweeps.map(x=>x.name),levelConfluence:sweeps.length,
    scoreComponents:["MULTI_TIMEFRAME_LIQUIDITY_SWEEP","LEVEL_RECLAIM","3M_REVERSAL","5M_CONFIRMATION",...(sweeps.length>1?["MULTIPLE_LEVEL_CONFLUENCE"]:[])],
    scoreModel:"multi-timeframe-liquidity-sweep-v2",strategy:"MULTI_MARKET_LEVEL_SWEEP_RECLAIM",
    regime:"LEVEL_REVERSAL",mode:"TREND_HOLD",holdMinutes:180,rsi:null,bounce:null,cci:null,stochRsi:null,rangePositionPct:null,
    reason:side+" swept and reclaimed "+selected.name.replaceAll("_"," ").toLowerCase()+
      (sweeps.length>1?" with "+sweeps.length+" aligned timeframe levels":"")+
      "; 3m "+r3.toFixed(3)+"%, 5m "+r5.toFixed(3)+"%. A sweep without reclaim is not an entry."
  };
}`);
once('if (strategy === "LIMIT_REACH_RANGE_REVERSAL") return 0.08;',
     'if (strategy.startsWith("LIMIT_REACH_")) return 0.08;',
     "apply equal token-neutral strategy priority to both Limit Reach pattern types");
once('const strategyKey = String(candidate.strategy || candidate.mode || "UNKNOWN");',
     'const rawStrategyKey = String(candidate.strategy || candidate.mode || "UNKNOWN");\n    const strategyKey = rawStrategyKey.startsWith("LIMIT_REACH_") ? "LIMIT_REACH_RECURRING_PATTERN" : rawStrategyKey;',
     "place both Limit Reach pattern types in one fair-scheduling queue");
once('const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];',
     'const primaryStrategyOrder = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RECURRING_PATTERN","5M_TREND+1M_PULLBACK+RECLAIM"];',
     "schedule the unified recurring-pattern engine as one strategy");
once('candidate.adaptiveScore=Number(candidate.confidence)*candidate.adaptiveMultiplier+candidate.strategyPriority+feeEdgePriority;',
     'const providedMarketFit=Number(candidate.marketSelectionScore);\n    const evidenceFit=Array.isArray(candidate.scoreComponents)?Math.min(1,candidate.scoreComponents.length/6):0.35;\n    const fallbackMarketFit=clamp(0.35+Math.min(0.25,Math.max(0,Number(candidate.confidence)||0)*0.25)+evidenceFit*0.20+Math.min(0.20,Math.max(0,Number(candidate.feeAdjustedRewardRisk||0)-1)*0.10),0,1);\n    candidate.marketSelectionScore=Number.isFinite(providedMarketFit)?clamp(providedMarketFit,0,1):fallbackMarketFit;\n    candidate.adaptiveScore=Number(candidate.confidence)*candidate.adaptiveMultiplier+candidate.strategyPriority+feeEdgePriority+(candidate.marketSelectionScore-0.5)*0.08;',
     "rank all markets dynamically by setup-specific fit without changing eligibility or risk gates");
await writeFile(file,source);
console.log("Applied CIEL2 strategy redesign: multi-timeframe sweep/reclaim, shared recurring-pattern queue, and token-neutral market-fit ranking. Existing position-management code and hard risk controls are untouched.");
