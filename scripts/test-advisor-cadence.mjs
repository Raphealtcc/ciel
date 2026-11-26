import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.match(source, /var CYCLE = 1\s*\*\s*60e3;/);
assert.ok(source.includes("Math.min(30 * 6e4, setting(env.ADVISORY_TREND_REVIEW_COOLDOWN_MINUTES, 30, 10, 30 ) * 6e4);"));
console.log("PASS: Advisor cycle is one minute and trend review cooldown is capped at 30 minutes.");
