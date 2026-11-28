import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(!source.includes("LIMIT_REACH_EXCLUSIVE_TEST_MODE"),
  "Limit Reach must not suppress all other strategies during normal scans");
assert.ok(!source.includes("LIMIT_REACH_EXCLUSIVE_FINAL_GATE"),
  "the fair strategy queue must not be filtered back down to Limit Reach");
assert.ok(source.includes("const limitReachFirst = strategyCandidateQueues.has(\"LIMIT_REACH_RANGE_REVERSAL\")"),
  "Limit Reach must retain its first-slot review priority when candidates exist");
assert.ok(source.includes("const strategyReviewOrder = limitReachFirst.concat(presentPrimaryStrategies, rotatedSecondaryStrategies)"),
  "other primary and secondary strategies must stay in the rotating review order");
assert.ok(source.includes("candidates.splice(0, candidates.length, ...strategyFairProcessingOrder)"),
  "the complete fair queue must be handed to candidate review");
assert.ok(!source.includes("strategyFairProcessingOrder.filter((candidate) => String(candidate?.strategy || \"\").toUpperCase() === \"LIMIT_REACH_RANGE_REVERSAL\")"),
  "the final review queue must not be restricted to Limit Reach");

console.log("PASS: Limit Reach retains first review priority without exclusive-mode suppression of other strategies.");
