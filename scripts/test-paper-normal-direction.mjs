import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
const count = value => worker.split(value).length - 1;

assert.equal(count('const paperSide = String(candidate.side || "").toUpperCase();'), 1,
  "automatic paper entries must preserve the research direction");
assert.equal(count("inverseResearchTest: false,"), 1,
  "scheduled paper entries must not invert the research signal");
assert.equal(count('"RESEARCH DIRECTION"'), 0,
  "the alert wording may be part of the rendered line rather than a separate source literal");
assert.equal(count("RESEARCH DIRECTION"), 1,
  "paper alerts must identify the normal research direction");

const cycleStart = worker.indexOf("async function runAdvisorCycle(");
const cycleEnd = worker.indexOf("__name(runAdvisorCycle", cycleStart);
assert.ok(cycleStart >= 0 && cycleEnd > cycleStart, "advisor cycle must exist");
const cycle = worker.slice(cycleStart, cycleEnd);
const paramsStart = cycle.indexOf("const commonPaperParams = {");
const paramsEnd = cycle.indexOf("paperResult = liveMode", paramsStart);
assert.ok(paramsStart >= 0 && paramsEnd > paramsStart, "both paper accounts must share one entry parameter object");
const params = cycle.slice(paramsStart, paramsEnd);
assert.ok(params.includes("side: paperSide"));
assert.ok(params.includes("stopPrice: paperStop"));
assert.ok(params.includes("targetPrice: paperTarget"));
assert.ok(params.includes("inverseResearchTest: false"));

const entryStart = cycle.indexOf("paperResult = liveMode");
const entryEnd = cycle.indexOf("} else if (paperTradingEnabled)", entryStart);
assert.ok(entryStart >= 0 && entryEnd > entryStart, "account-aware entry path must have an explicit rejection branch");
const entry = cycle.slice(entryStart, entryEnd);
assert.ok(entry.includes("openPaperTrade(paperStorage"), "legacy USDC account route remains isolated");
assert.ok(entry.includes("openMonPaperTrade(paperStorage"), "regular paper mode uses the MON-denominated account");
assert.ok(entry.includes("{ ...commonPaperParams, monUsdPrice: monUsdPrice2, marginMon: MON_PAPER_MARGIN_PER_TRADE_MON, leverage: monPaperLeverage }"));
assert.ok(entry.includes("{ ...commonPaperParams, entryMonUsd: 1, marginMon: USDC_PAPER_COLLATERAL, leverage: USDC_PAPER_LEVERAGE, currency: \"USDC\" }"));

console.log("PASS: paper execution uses the research side, matching stop/target, and separate USDC/MON account openers.");
