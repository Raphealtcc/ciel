import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
const before = '    const cooldownMs = String(candidate.strategy || "").toUpperCase().includes("MARKET_BREADTH_IMPULSE") ? 3 * 6e4 : trendCooldownMs;';
const after = `    const strategyKey = String(candidate.strategy || "").toUpperCase();
    const shortHorizonStrategy = /^(1M_|5M_)|LIMIT_REACH|MULTI_MARKET_LEVEL_SWEEP_RECLAIM|TREND_PULLBACK_ENTRY|TREND_BREAKOUT_RETEST/.test(strategyKey);
    const cooldownMs = strategyKey.includes("MARKET_BREADTH_IMPULSE") ? 3 * 6e4 : strategyKey.includes("LIMIT_REACH") ? 1 * 6e4 : shortHorizonStrategy ? 5 * 6e4 : trendCooldownMs;`;
const count = source.split(before).length - 1;
if (count !== 1) throw new Error("Expected exactly one strategy review cooldown block, found " + count);
source = source.replace(before, after);
const required = [
  "const shortHorizonStrategy = /^(1M_|5M_)|LIMIT_REACH|MULTI_MARKET_LEVEL_SWEEP_RECLAIM|TREND_PULLBACK_ENTRY|TREND_BREAKOUT_RETEST/.test(strategyKey);",
  "strategyKey.includes(\"LIMIT_REACH\") ? 1 * 6e4",
  "shortHorizonStrategy ? 5 * 6e4 : trendCooldownMs",
  "strategyKey.includes(\"MARKET_BREADTH_IMPULSE\") ? 3 * 6e4"
];
for (const item of required) if (!source.includes(item)) throw new Error("Missing cooldown rule: " + item);
if (!source.includes("const trendCooldownMs = Math.min(30 * 6e4")) throw new Error("Higher-timeframe 30-minute review cooldown was not preserved.");
await writeFile(file, source);
console.log("Applied fair review cadence: 1m/5m, Limit Reach and level-sweep reviews every 5 minutes; breadth impulse every 3 minutes; higher-timeframe reviews retain their configured 10–30 minute cooldown.");
