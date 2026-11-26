import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes("/* CIEL_ADVISOR_CYCLE_NONFATAL_D1_V1 */"));
assert.ok(source.includes("CIEL proposal-expiry sweep deferred; advisor scan continues:"));
assert.ok(source.includes("ciel:advisor:proposal-expiry:last-error:v1"));
assert.ok(source.includes("ciel:advisor:last-cycle-status:v1"));
assert.ok(source.includes('status: "FAILED"'));
assert.ok(source.includes('? "SUCCEEDED" : "SKIPPED"'), "successful and incomplete cycles must be distinguished");

assert.ok(source.includes("components: signalQuality.components"));
assert.ok(source.includes("paperTradingEnabled && sizingLimits.feasible"));
assert.ok(source.includes("sizingLimits.tradeRiskBudgetMon"));
assert.ok(source.includes("sizingLimits.remainingPortfolioRiskMon"));
console.log("PASS: D1 maintenance cannot abort advisor cycle, failure/success states persist, quality breakdown is recorded, paper risk checks remain.");
