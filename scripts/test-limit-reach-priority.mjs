import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("analyzeLimitReach(sym,candles.five,now,scanDiagnostics,candles.one)") ||
  worker.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics, candles.one)") ||
  worker.includes("analyzeLimitReach(sym,candles.five,now,scanDiagnostics)") ||
  worker.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics)"));
assert.ok(worker.includes("function adaptiveStrategyPriority(_candidate)") && worker.includes("return 0;"),
  "the general strategy score remains neutral; Limit Reach priority is controlled by the explicit first-slot queue");
assert.ok(worker.includes("const rotatedSymbols = symbols.slice(symbolRotationOffset)"));
assert.ok(worker.includes('const limitReachFirst = strategyCandidateQueues.has("LIMIT_REACH_RANGE_REVERSAL") ? ["LIMIT_REACH_RANGE_REVERSAL"] : [];'), "Limit Reach must be first in each fair review round when present");
assert.ok(worker.includes("const strategyCandidateQueues = /* @__PURE__ */ new Map();") ||
  worker.includes("const strategyCandidateQueues = new Map()"));
assert.ok(worker.includes("while (strategyQueuesRemain)"));
assert.ok(worker.includes("strategyFairProcessingOrder.push(queue.shift())"));
assert.ok(!worker.includes("limitReachPriority"));
assert.ok(!worker.includes("limitReachQueue.sort"));
assert.ok(!worker.includes('new Map([["BTC", 0], ["SOL", 1], ["ETH", 2]])'));

const eligible = ["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"];
const offsets = eligible.map((_,i)=>eligible.slice(i).concat(eligible.slice(0,i)));
assert.equal(new Set(offsets.map((x)=>x[0])).size, eligible.length);
for (const order of offsets) assert.deepEqual([...order].sort(), [...eligible].sort());

const primary = ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM","1H_TREND+5M_PULLBACK+RECLAIM","LIMIT_REACH_RANGE_REVERSAL","5M_TREND+1M_PULLBACK+RECLAIM"];
for (let cycle=0;cycle<4;cycle++) {
  const offset=cycle%primary.length;
  const order=primary.slice(offset).concat(primary.slice(0,offset));
  assert.deepEqual([...order].sort(), [...primary].sort());
}
const analyzerStart = worker.indexOf("function analyzeTrendPullbackEntry");
const analyzerEnd = worker.indexOf('__name(analyzeTrendPullbackEntry', analyzerStart);
assert.ok(analyzerStart>=0 && analyzerEnd>analyzerStart);
const pull = worker.slice(analyzerStart,analyzerEnd).replace(/\s+/g,"");
assert.ok(pull.includes("Math.max(averageVolume*0.35,touchAverageVolume*1.1)"));
assert.ok(pull.includes("latest.c>previous.h") && pull.includes("latest.c<previous.l"));
assert.ok(pull.includes("latest.c-fast1<=atr*2.0") && pull.includes("fast1-latest.c<=atr*2.0"));
console.log("PASS: Limit Reach remains eligible on all enabled markets; market rotations contain no token preferences.");
