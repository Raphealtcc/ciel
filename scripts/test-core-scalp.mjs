import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes('new Set(["BTC", "ETH", "MON", "SOL", "BNB", "HYPE", "XRP", "ONDO", "KPEPE", "TRX", "AAVE", "ADA", "DOGE", "LINK", "PUMP", "SEI", "SUI", "UNI", "VIRTUAL"])'), "all eligible 50x+ candle history must be added without dropping MON");
assert.ok(source.includes('const coreScalpSymbols = ["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"]'), "core scalp feed must exclude ZEC while retaining ADA and PUMP");
assert.ok(source.includes('interval: "1m"'));
assert.ok(source.includes("this.coreScalpCandles[symbol]"), "1m scalp candles must be retained in Durable Object state");
assert.ok(source.includes('this.state.storage.put("coreScalpCandles", this.coreScalpCandles)'), "1m scalp candle history must survive Durable Object restarts");
assert.ok(source.includes('this.xyzQntMid = values[24] || null;'), "QNT mid must restore from its own storage slot after adding core candle state");
assert.ok(source.includes('this.lastXyzQntRefreshAt = Number(values[25]) || 0;'), "QNT refresh timestamp must restore from its own slot to avoid excess REST polling");
assert.ok(source.includes('this.historyBootstrapDone = values[26] === true;'), "history bootstrap completion flag must restore from its own slot");
assert.ok(source.includes('this.lastHistoryBootstrapAt = Number(values[27]) || 0;'), "history bootstrap timestamp must restore from its own slot");
assert.ok(!source.includes("processedCandidateSymbols"), "trend candidates must not reserve a symbol before scalp evaluation");
assert.ok(source.includes('const isLimitReachCandidate = String(candidate.strategy || "").toUpperCase().includes("LIMIT_REACH");'), "Limit Reach retains its original symbol-level cooldown policy");
assert.ok(source.includes('const strategyCooldownSlug = String(candidate.strategy || candidate.mode || "UNKNOWN").toUpperCase()'), "trend cooldowns must be separated by strategy");
assert.ok(source.includes('"ciel:advisor:review:v2:" + strategyCooldownSlug + ":" + candidate.symbol + ":" + candidate.side'), "review cooldown is keyed by strategy, symbol and side");
assert.ok(source.includes('analyzeTrendPullbackEntry(sym,candles.one,candles.five,now,side,scanDiagnostics)'), "both directional setups emit detailed rejection diagnostics");
assert.ok(source.includes("analyzeOneMinuteMomentumContinuation(sym,candles.one,candles.five,now,scanDiagnostics)"), "momentum continuation is evaluated independently of pullback entries");
assert.ok(!source.includes('"ciel:advisor:review:ai:" + candidate.symbol'), "trend-only execution does not create a separate scalp/AI cooldown path");
assert.ok(source.includes('const isScalpMode = false;'), "trend entries use the standard trend review path");
assert.ok(source.includes("if (!isScalpMode) { if (forecastChecks >= 6) continue;"), "all markets share the same bounded forecast review budget");
assert.ok(source.includes("const cooldownMs = trendCooldownMs;"), "trend entries use the configured trend cooldown");
assert.ok(source.includes("1M_SWING_REVERSAL+RECLAIM"), "counter-trend reversal detector must be present");
const blockedReview = source.match(/if \(reviewed\.verdict === "REJECT" \|\| reviewed\.verdict === "WAIT" && !waitFallback\) \{([\s\S]*?)\n    \}/);
assert.ok(blockedReview && /continue;/.test(blockedReview[1]) && !/return;/.test(blockedReview[1]), "a blocked candidate must not abort the whole advisor cycle");
assert.ok(source.includes('interval: "1m"'));
assert.ok(source.includes('mode:"CORE_PULLBACK_SCALP",holdMinutes:240'));
assert.ok(source.includes('mode:"SWING_REVERSAL",holdMinutes:240'));
assert.ok(!source.includes('mode:"RANGE_SCALP"'), "range strategy cannot generate new entries");
assert.ok(!source.includes("function analyzeMicroMomentumContinuation"), "micro-momentum breakout strategy is removed");
assert.ok(source.includes("const baseSignals = [analyzeCandleLevelReversal"), "level-reversal and trend analyzers must run independently; a truthy first result must not hide the second");
assert.ok(source.includes("Math.max(averageVolume*0.35,touchAverageVolume*1.10)"), "trend pullbacks require a 35% baseline floor and 10% pickup over pullback-touch volume");
assert.ok(source.includes("const recent=m1.slice(-9,-1)"), "pullback touches remain visible across the ten-minute advisor review cadence");
assert.ok(source.includes("const touchedBars=recent.filter"), "stop placement must use the actual pullback/rejection touch candles");
assert.ok(source.includes('"5M_TREND_FILTER","1M_PULLBACK","1M_RECLAIM","VOLUME_CONFIRMATION"'));
assert.ok(source.includes('requiredPaperMargin === null'));
assert.ok(source.includes('candidate.strategy === "5M_TREND+1M_PULLBACK+RECLAIM"'));

const start = source.indexOf("function analyzeTrendPullbackEntry");
const end = source.indexOf("async function runAdvisorCycle", start);
assert.ok(start >= 0 && end > start, "Trend pullback analyzer must be present before the advisor cycle");
const context = vm.createContext({ __name() {} });
vm.runInContext(source.slice(start, end) + "\nglobalThis.analyze = analyzeTrendPullbackEntry;", context);
const analyze = context.analyze;
vm.runInContext("globalThis.momentum = analyzeOneMinuteMomentumContinuation;", context);
const momentum = context.momentum;

const coreScalpCall = 'if (now - this.lastCoreScalpCandleAt >= 55e3) background.push(this.writeCoreScalpCandles(now));';
const sampleMethodAt = source.indexOf("async samplePrices(now)");
const backgroundDeclarationAt = source.indexOf("const background = [];", sampleMethodAt);
const coreScalpCallAt = source.indexOf(coreScalpCall, sampleMethodAt);
assert.equal(source.split(coreScalpCall).length - 1, 1, "trend-entry candle background task must be scheduled exactly once");
assert.ok(backgroundDeclarationAt >= 0 && coreScalpCallAt > backgroundDeclarationAt,
  "core candle background task must be queued after initialization; prevents the deployed background TDZ ReferenceError");

const now = 1_800_000_000_000;
const candles = (count, step, interval, base, closeOffset=0) => Array.from({length:count},(_,i)=>{
  const close=base+i*step+closeOffset;
  const open=close-step*0.2;
  return {open_ts_ms:now-(count-i)*interval,close_ts_ms:now-(count-i)*interval+interval-1,
    open_price:open,high_price:Math.max(open,close)+Math.abs(step)*0.25,
    low_price:Math.min(open,close)-Math.abs(step)*0.25,close_price:close,volume:100};
});
const five = candles(300,0.012,300_000,100);
const one = candles(30,0.025,60_000,103);
assert.equal(analyze("BTC",one,five,now),null,"monotonic trend without a pullback/reclaim must not trigger");
assert.equal(analyze("BTC",one,five,now+10*60_000),null,"stale candles must never trigger");
const insufficientPullbackDiagnostics=[];
assert.equal(analyze("BTC",one.slice(-10),five,now,null,insufficientPullbackDiagnostics),null,"insufficient 1m history must never trigger");
assert.equal(insufficientPullbackDiagnostics[0]?.reason,"PULLBACK_INSUFFICIENT_CLOSED_CANDLE_HISTORY");


const impulseOne=Array.from({length:40},(_,i)=>{
  const center=103.58+(i%2?0.003:-0.003);
  return {open_ts_ms:now-(40-i)*60e3,close_ts_ms:now-(39-i)*60e3-1,
    open_price:center-0.002,high_price:center+0.035,low_price:center-0.035,close_price:center,volume:100};
});
Object.assign(impulseOne[39],{open_price:103.58,high_price:103.67,low_price:103.57,close_price:103.66,volume:180});
const momentumDiagnostics=[];
const impulse=momentum("BTC",impulseOne,five,now,momentumDiagnostics);
assert.ok(impulse,"high-volume 1m range expansion in a confirmed 5m trend should trigger without pullback");
assert.equal(impulse.side,"LONG");
assert.equal(impulse.strategy,"1M_TREND_MOMENTUM_CONTINUATION");
assert.ok(impulse.stopPct>0&&impulse.stopPct<=0.45);
assert.ok(impulse.scoreComponents.includes("1M_RANGE_EXPANSION"));
const weakImpulse=impulseOne.map(c=>({...c}));
weakImpulse[39].volume=100;
const weakImpulseDiagnostics=[];
assert.equal(momentum("BTC",weakImpulse,five,now,weakImpulseDiagnostics),null);
assert.equal(weakImpulseDiagnostics[0]?.reason,"MOMENTUM_1M_VOLUME_CONFIRMATION_FAILED");

const flatFive = candles(36,0,300_000,100);
assert.equal(analyze("ETH",one,flatFive,now),null,"flat 5m regime must not trigger");

// Positive fixture: rising 5m regime, several red 1m pullback candles near EMA9,
// then a closed bullish reclaim that closes above the previous candle's high.
const validLong = one.map(c => ({...c}));
const pullback = [
  {open_price:103.650,high_price:103.655,low_price:103.580,close_price:103.600},
  {open_price:103.620,high_price:103.625,low_price:103.560,close_price:103.580},
  {open_price:103.600,high_price:103.605,low_price:103.550,close_price:103.580},
  {open_price:103.600,high_price:103.605,low_price:103.560,close_price:103.580},
  {open_price:103.580,high_price:103.630,low_price:103.570,close_price:103.609}
];
for (let j=0;j<pullback.length;j++) Object.assign(validLong[25+j],pullback[j]);
for (let j=25;j<29;j++) validLong[j].volume=50;
validLong[29].volume=60;
const longSignal = analyze("BTC",validLong,five,now);
assert.ok(longSignal, "valid closed-candle long pullback/reclaim should trigger");
assert.equal(longSignal.side,"LONG");
assert.equal(analyze("BTC",validLong,five,now,"SHORT"),null,"a long-only setup must not be relabelled as a short when the opposite side is evaluated");
assert.equal(longSignal.mode,"CORE_PULLBACK_SCALP");
assert.ok(longSignal.stopPct>0 && longSignal.stopPct<=0.45, "long stop must fit the risk ceiling");
const noPickup=validLong.map(c=>({...c}));
noPickup[29].volume=50;
assert.equal(analyze("BTC",noPickup,five,now),null,"reclaim volume that does not exceed the pullback touch average must be rejected");
const veryThin=validLong.map(c=>({...c}));
for(let j=25;j<29;j++)veryThin[j].volume=10;
veryThin[29].volume=20;
assert.equal(analyze("BTC",veryThin,five,now),null,"a relative volume pickup below 35% of the broader baseline must be rejected");

// Earlier-entry fixture: the 5m EMA trend remains bullish while the latest
// 5m close has pulled below EMA9 but remains above EMA21. The 1m reclaim
// should be allowed before price fully recovers the 5m fast EMA.
const emaOf = (values, period) => {
  const k=2/(period+1); let value=values[0];
  for(let i=1;i<values.length;i++) value=values[i]*k+value*(1-k);
  return value;
};
const earlyFive = five.map(c=>({...c}));
const priorFiveCloses=earlyFive.slice(-30,-1).map(c=>c.close_price);
const priorFast=emaOf(priorFiveCloses,9), priorSlow=emaOf(priorFiveCloses,21);
const earlyClose=(priorFast+priorSlow)/2;
const earlyLast=earlyFive[earlyFive.length-1];
earlyLast.close_price=earlyClose;
earlyLast.low_price=Math.min(earlyLast.low_price,earlyClose);
earlyLast.high_price=Math.max(earlyLast.high_price,earlyClose);
const earlySignal=analyze("BTC",validLong,earlyFive,now);
assert.ok(earlySignal,"5m pullback above EMA21 should not wait for a full EMA9 recovery");
assert.equal(earlySignal.side,"LONG");
assert.ok(analyze("BTC",validLong,five.slice(-90),now),
  "a fully aligned 1h history must not be mandatory when 5m and available 15m trend agree");

const mirror = (rows) => rows.map((c) => ({
  ...c,
  open_price: 200 - c.open_price,
  high_price: 200 - c.low_price,
  low_price: 200 - c.high_price,
  close_price: 200 - c.close_price,
}));
const shortSignal = analyze("SOL", mirror(validLong), mirror(five), now);
assert.ok(shortSignal, "valid closed-candle short pullback/reclaim should trigger");
assert.equal(shortSignal.side, "SHORT");
assert.equal(analyze("SOL",validLong,five,now,"SHORT"),null,"a long-only setup must not leak into the short candidate pass");
assert.equal(shortSignal.mode, "CORE_PULLBACK_SCALP");
assert.ok(shortSignal.stopPct > 0 && shortSignal.stopPct <= 0.45, "short stop must fit the risk ceiling");
const thinVolume = validLong.map(c=>({...c}));
thinVolume[thinVolume.length-1].volume=1;
assert.equal(analyze("BTC",thinVolume,five,now),null,"pullback reclaim must reject below-average volume");


// Counter-trend reversal fixtures: a declining market bottoms, retests, then reclaims.
const reversalLong = Array.from({length:30},(_,i)=>{
  let close=i<=23?101-i*0.04:i===24?100.05:i===25?100.02:i===26?99.98:i===27?99.95:i===28?99.92:100.30;
  let open=close+0.01,high=open+0.02,low=close-0.02,volume=100;
  if(i===27){open=100.02;high=100.04;low=99.92;close=99.95;volume=120;}
  if(i===28){open=99.97;high=100.01;low=99.95;close=99.96;volume=140;}
  if(i===29){open=99.90;high=100.35;low=99.95;close=100.30;volume=220;}
  return {open_ts_ms:now-(30-i)*60e3,close_ts_ms:now-(30-i)*60e3+60e3-1,open_price:open,high_price:high,low_price:low,close_price:close,volume};
});
assert.equal(analyze("BTC",reversalLong,flatFive,now),null,"1m reversal without a closed 5m reversal confirmation must be rejected");
const reversalFive = flatFive.map(c => ({...c}));
Object.assign(reversalFive[35], {open_price:100.0,high_price:100.25,low_price:99.99,close_price:100.2});
const reversalSignal=analyze("BTC",reversalLong,reversalFive,now);
assert.ok(reversalSignal,"counter-trend 1m reversal with a closed 5m reversal confirmation should trigger");
assert.equal(reversalSignal.side,"LONG");
assert.equal(reversalSignal.strategy,"1M_SWING_REVERSAL+RECLAIM");
assert.ok(reversalSignal.scoreComponents.includes("5M_REVERSAL_CONFIRMATION"));
assert.ok(reversalSignal.confidence>=0.72&&reversalSignal.stopPct<=0.45);
const reversalShort=analyze("SOL",mirror(reversalLong),mirror(reversalFive),now);
assert.ok(reversalShort,"mirrored counter-trend short reversal with 5m confirmation should trigger");
assert.equal(reversalShort.side,"SHORT");
assert.equal(reversalShort.strategy,"1M_SWING_REVERSAL+RECLAIM");
assert.ok(reversalShort.scoreComponents.includes("5M_REVERSAL_CONFIRMATION"));

console.log("PASS: core scalp rejects stale, incomplete, flat and no-pullback data, accepts long and short pullback/reclaims, and evaluates scalp/trend candidates independently.");
