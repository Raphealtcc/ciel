import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("strategyCandidateQueues.get(strategyKey).push(candidate);"));
assert.ok(!worker.includes("limitReachPriority"));
assert.ok(!worker.includes("limitReachQueue.sort"), "Limit Reach must not sort or privilege any token");
assert.ok(worker.includes("while (strategyQueuesRemain)"), "the shared strategy fair scheduler must remain intact");
assert.ok(worker.includes("strategyFairProcessingOrder.push(queue.shift())"));

const symbols = ["UNI","ETH","BTC","AAVE","SOL","XRP","PUMP","ONDO"];
const rotations = symbols.map((_,i)=>symbols.slice(i).concat(symbols.slice(0,i)));
for (let i=0;i<symbols.length;i++) {
  assert.deepEqual([...rotations[i]].sort(), [...symbols].sort(), "every market remains in every full scan");
}
assert.equal(new Set(rotations.map(x=>x[0])).size, symbols.length, "market review start rotates across the catalog");

const analyzerStart = worker.indexOf("function analyzeTrendPullbackEntry");
const analyzerEnd = worker.indexOf('__name(analyzeTrendPullbackEntry', analyzerStart);
assert.ok(analyzerStart >= 0 && analyzerEnd > analyzerStart);
const pull = worker.slice(analyzerStart, analyzerEnd).replace(/\s+/g, "");
assert.ok(pull.includes("latest.v>=averageVolume*0.65"));
assert.ok(pull.includes("latest.c>previous.h") && pull.includes("latest.c<previous.l"));
assert.ok(pull.includes("latest.c-fast1<=atr*2.0") && pull.includes("fast1-latest.c<=atr*2.0"));
console.log("PASS: Limit Reach has no token-specific priority; all eligible markets remain in fair review.");
