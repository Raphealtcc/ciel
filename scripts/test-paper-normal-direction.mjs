import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
const count = (value) => worker.split(value).length - 1;

assert.equal(count('const paperSide = String(candidate.side || "").toUpperCase();'), 1,
  "both account paths must use the direction produced by the research engine");
assert.equal(count("if (!requiredSide || side !== requiredSide)"), 1,
  "Limit Reach must enforce the range-edge direction without an inversion bypass");
assert.equal(count("inverseResearchTest: false,"), 1,
  "the live paper-entry path must explicitly disable inversion metadata");
assert.equal(count('"RESEARCH DIRECTION"'), 1,
  "paper-entry alerts must identify normal research-direction execution");

assert.equal(count('const paperSide = isLimitReachStrategy ? "SHORT"'), 0,
  "Limit Reach must not be forced SHORT");
assert.equal(count("!params.inverseResearchTest && side !== requiredSide"), 0,
  "Limit Reach direction validation must not be bypassable");
assert.equal(count("inverseResearchTest: true"), 0,
  "the production paper-entry path must not enable inverted research execution");
assert.equal(count("INVERSE RESEARCH TEST"), 0,
  "new paper-entry alerts must not identify as inversion tests");

const entryCall = worker.indexOf("paperResult = liveMode");
assert.ok(entryCall > 0, "the scheduled account-aware paper-entry path must remain present");
const entryEnd = worker.indexOf("} else if (paperTradingEnabled)", entryCall);
assert.ok(entryEnd > entryCall, "paper entry must retain an explicit sizing-rejection branch");
const commonParamsStart = worker.lastIndexOf("const commonPaperParams = {", entryCall);
assert.ok(commonParamsStart > 0, "the account branches must share one direction-safe parameter object");
const entryWindow = worker.slice(commonParamsStart, entryEnd);
assert.ok(entryWindow.includes("openPaperTrade(paperStorage"), "legacy USDC account path remains available");
assert.ok(entryWindow.includes("openMonPaperTrade(paperStorage"), "normal paper mode uses the MON-denominated account");
assert.ok(entryWindow.includes("side: paperSide"), "both account paths must use the selected research direction");
assert.ok(entryWindow.includes("stopPrice: paperStop"), "stop must be recalculated for the research direction");
assert.ok(entryWindow.includes("targetPrice: paperTarget"), "target must be recalculated for the research direction");


assert.equal(count('vetoes.push("TREND_DIRECTION_OPPOSED_BY_TRADE_FLOW_AND_BOOK");'), 1,
  "trend continuation entries must be rejected when reliable trade flow and book both oppose direction");
assert.ok(worker.includes('tradeCount >= 5 &&'), "trend direction guard must require a minimum trade sample");
assert.ok(worker.includes('flowBookEvents >= 2 &&'), "trend direction guard must require multiple book events");
assert.ok(worker.includes('flowActiveBuckets >= 2 &&'), "trend direction guard must require multiple active flow buckets");
assert.ok(worker.includes('liquidityStatus === "READY";'), "trend direction guard must require fresh ready book depth");
assert.ok(worker.includes('candidate?.mode === "TREND_HOLD" && !counter'), "new flow veto must remain scoped to non-countertrend trend holds");
assert.ok(worker.includes('!/(LIMIT_REACH|LEVEL_SWEEP|SWING_REVERSAL)/.test(strategy);'),
  "Limit Reach and other reversal strategies must be excluded from the new trend-only veto");
assert.ok(worker.includes('tradeImbalance <= -0.55 : tradeImbalance >= 0.55'),
  "trend flow conflict must be direction-aware for both LONG and SHORT");
assert.ok(worker.includes('flowBookImbalance <= -0.15 : flowBookImbalance >= 0.15'),
  "trend book conflict must be direction-aware for both LONG and SHORT");


assert.ok(worker.includes("orderFlowEvidence"), "adaptive snapshots must persist order-flow evidence metadata");
assert.ok(worker.includes("tradeCount:adaptiveFinite(flow.tradeCount)"), "adaptive snapshots must persist the trade sample count using safe numeric conversion");
assert.ok(worker.includes("bookEvents:adaptiveFinite(flow.bookEvents)"), "adaptive snapshots must persist the book event count using safe numeric conversion");
assert.ok(worker.includes("active10sBuckets:adaptiveFinite(flow.active10sBuckets)"), "adaptive snapshots must persist active flow bucket count using safe numeric conversion");
assert.ok(worker.includes('liquidityStatus:String(liquidity.status||"UNKNOWN").toUpperCase()'),
  "adaptive snapshots must persist the liquidity-map readiness status");
assert.ok(worker.includes("liquiditySnapshots30s:adaptiveFinite(liquidity.snapshots30s)"),
  "adaptive snapshots must persist the recent order-book snapshot count using safe numeric conversion");

console.log("PASS: normal paper direction, strict Limit Reach direction validation, and direction-matched stop/target are enforced.");
