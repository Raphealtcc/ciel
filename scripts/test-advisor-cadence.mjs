import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.match(source, /var CYCLE = 1\s*\*\s*60e3;/);
assert.ok(source.includes("Math.min(30 * 6e4, setting(env.ADVISORY_TREND_REVIEW_COOLDOWN_MINUTES, 30, 10, 30 ) * 6e4);"));
assert.ok(source.includes("const shortHorizonStrategy = /^(1M_|5M_)|LIMIT_REACH|MULTI_MARKET_LEVEL_SWEEP_RECLAIM|TREND_PULLBACK_ENTRY|TREND_BREAKOUT_RETEST/.test(strategyKey);"));
assert.ok(source.includes('strategyKey.includes("LIMIT_REACH") ? 1 * 6e4'));
assert.ok(source.includes("shortHorizonStrategy ? 5 * 6e4 : trendCooldownMs"));
console.log("PASS: Limit Reach reviews each one-minute cycle; other short-term and higher-timeframe cadences are unchanged.");
