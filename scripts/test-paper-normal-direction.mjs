import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
const count = (value) => worker.split(value).length - 1;

assert.equal(count("const paperSide = researchSide;"), 1,
  "paper execution must use the direction produced by the research engine");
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

const entryCall = worker.indexOf("paperResult = await openPaperTrade(paperStorage");
assert.ok(entryCall > 0, "the scheduled paper-entry path must remain present");
const entryWindow = worker.slice(entryCall, entryCall + 1800);
assert.ok(entryWindow.includes("side: paperSide"), "paper entry must use the selected research direction");
assert.ok(entryWindow.includes("stopPrice: paperStop"), "stop must be recalculated for the research direction");
assert.ok(entryWindow.includes("targetPrice: paperTarget"), "target must be recalculated for the research direction");

console.log("PASS: normal paper direction, strict Limit Reach direction validation, and direction-matched stop/target are enforced.");
