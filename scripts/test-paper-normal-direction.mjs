import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
const count = (value) => worker.split(value).length - 1;

const directionStart = worker.indexOf("function resolvePaperResearchDirection(");
const directionEnd = worker.indexOf('__name(resolvePaperResearchDirection, "resolvePaperResearchDirection");', directionStart);
assert.ok(directionStart >= 0 && directionEnd > directionStart, "paper direction resolver must exist");
const context = vm.createContext({});
vm.runInContext(worker.slice(directionStart, directionEnd) + "\nglobalThis.resolveDirection = resolvePaperResearchDirection;", context);

const resolve = context.resolveDirection;
const clearBull = { direction: "LONG", confirmed: true, multiTimeframeConfirmed: true };
const clearBear = { direction: "SHORT", confirmed: true, multiTimeframeConfirmed: true };
const stable = { direction: "MIXED", confirmed: false, multiTimeframeConfirmed: false };
assert.equal(resolve("LONG", clearBull).paperSide, "LONG");
assert.equal(resolve("SHORT", clearBear).paperSide, "SHORT");
assert.equal(resolve("LONG", stable).paperSide, "SHORT", "stable or mixed regime inverses LONG");
assert.equal(resolve("SHORT", stable).paperSide, "LONG", "stable or mixed regime inverses SHORT");
assert.equal(resolve("LONG", { ...clearBull, multiTimeframeConfirmed: false }).paperSide, "SHORT",
  "an early or partially confirmed regime is not sufficient to disable inversion");

assert.equal(count("const paperSide = researchSide;"), 0, "paper direction must not be hardwired to research direction");
assert.equal(count("const paperDirection = resolvePaperResearchDirection(researchSide, broadMarketRegime);"), 1);
assert.equal(count("inverseResearchTest: true, researchSide, inversionApplied: paperDirection.inversionApplied"), 1);
assert.equal(count("!params.inverseResearchTest && side !== requiredSide"), 1);
assert.equal(count("PAPER_SIGNAL_INVERTED_UNCONFIRMED_REGIME"), 1);
assert.equal(count("PAPER_SIGNAL_PRESERVED_CONFIRMED_REGIME"), 1);
assert.equal(count("CONFIRMED BULL/BEAR · RESEARCH DIRECTION FOLLOWED"), 1);
assert.equal(count("INVERTED RESEARCH · NO CONFIRMED BROAD REGIME"), 1);
assert.ok(worker.includes("side: paperSide"));
assert.ok(worker.includes("stopPrice: paperStop"));
assert.ok(worker.includes("targetPrice: paperTarget"));
assert.ok(worker.includes("candidate.side, candidate.entry, stop, target"),
  "advisor/live proposal must retain the research direction");
const liveManagerStart = worker.indexOf("async function runLeverUpPositionManager(");
const paperManagerStart = worker.indexOf("async function managePaperTrades(");
assert.ok(liveManagerStart >= 0 && paperManagerStart > liveManagerStart);
assert.ok(!worker.slice(liveManagerStart, paperManagerStart).includes("resolvePaperResearchDirection"),
  "paper inversion resolver must not be used by the live position manager");

assert.equal(count('vetoes.push("TREND_DIRECTION_OPPOSED_BY_TRADE_FLOW_AND_BOOK");'), 1);
assert.ok(worker.includes('tradeCount >= 5 &&'));
assert.ok(worker.includes('flowBookEvents >= 2 &&'));
assert.ok(worker.includes('flowActiveBuckets >= 2 &&'));
assert.ok(worker.includes('liquidityStatus === "READY";'));
assert.ok(worker.includes('candidate?.mode === "TREND_HOLD" && !counter'));
assert.ok(worker.includes('!/(LIMIT_REACH|LEVEL_SWEEP|SWING_REVERSAL)/.test(strategy);'));
assert.ok(worker.includes('tradeImbalance <= -0.55 : tradeImbalance >= 0.55'));
assert.ok(worker.includes('flowBookImbalance <= -0.15 : flowBookImbalance >= 0.15'));
assert.ok(worker.includes("orderFlowEvidence"));
assert.ok(worker.includes("tradeCount:num2(flow.tradeCount)"));
assert.ok(worker.includes("bookEvents:num2(flow.bookEvents)"));
assert.ok(worker.includes("active10sBuckets:num2(flow.active10sBuckets)"));
assert.ok(worker.includes('liquidityStatus:String(liquidity.status||"UNKNOWN").toUpperCase()'));
assert.ok(worker.includes("liquiditySnapshots30s:num2(liquidity.snapshots30s)"));

console.log("PASS: all paper signals invert outside a confirmed broad bull/bear regime; original signal direction is preserved during confirmed regimes; live path remains separate.");
