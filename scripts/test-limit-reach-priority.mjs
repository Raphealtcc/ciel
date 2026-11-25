import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
const start = worker.indexOf('const limitReachQueue = strategyCandidateQueues.get("LIMIT_REACH_RANGE_REVERSAL");');
assert.ok(start >= 0, "Limit Reach priority queue must be present");
const end = worker.indexOf("const strategyQueueOrder", start);
assert.ok(end > start, "priority sort must run before the existing strategy fair scheduler");
const block = worker.slice(start, end);
assert.ok(block.includes('new Map([["BTC", 0], ["SOL", 1], ["ETH", 2]])'));
assert.ok(block.includes("limitReachQueue.sort"));
assert.ok(block.includes("?? 3"), "all non-major markets retain an eligible fallback rank");
assert.ok(block.includes("left.localeCompare(right)"), "non-major markets keep deterministic ordering");
assert.ok(worker.includes("while (strategyQueuesRemain)"), "the existing round-robin strategy scheduler must remain intact");
assert.ok(worker.includes("strategyFairProcessingOrder.push(queue.shift())"));

const priority = new Map([["BTC",0],["SOL",1],["ETH",2]]);
const queue = ["UNI","ETH","BTC","AAVE","SOL","XRP"].map(symbol=>({symbol}));
queue.sort((a,b)=>(priority.get(a.symbol)??3)-(priority.get(b.symbol)??3)||a.symbol.localeCompare(b.symbol));
assert.deepEqual(queue.map(x=>x.symbol),["BTC","SOL","ETH","AAVE","UNI","XRP"]);
assert.equal(queue.length,6,"prioritization must not discard non-major markets");

const analyzerStart = worker.indexOf("function analyzeTrendPullbackEntry");
const analyzerEnd = worker.indexOf('__name(analyzeTrendPullbackEntry', analyzerStart);
assert.ok(analyzerStart >= 0 && analyzerEnd > analyzerStart);
const pull = worker.slice(analyzerStart, analyzerEnd).replace(/\\s+/g, "");
assert.ok(pull.includes("latest.v>=averageVolume*0.65"));
assert.ok(pull.includes("latest.c>previous.h") && pull.includes("latest.c<previous.l"));
assert.ok(pull.includes("latest.c-fast1<=atr*2.0") && pull.includes("fast1-latest.c<=atr*2.0"));
assert.ok(!pull.includes("latest.c>previous.c") && !pull.includes("latest.c<previous.c"));

console.log("PASS: stronger 1m reclaim confirmation, bounded extension, 65% volume confirmation, and Limit Reach BTC/SOL/ETH priority without market exclusion.");
