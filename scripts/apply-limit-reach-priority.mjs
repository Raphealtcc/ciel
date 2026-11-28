import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");

if (!worker.includes("analyzeLimitReach(sym,candles.five,now,scanDiagnostics,candles.one)") &&
    !worker.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics, candles.one)") &&
    !worker.includes("analyzeLimitReach(sym,candles.five,now,scanDiagnostics)") &&
    !worker.includes("analyzeLimitReach(sym, candles.five, now, scanDiagnostics)")) {
  throw new Error("The independent Limit Reach detector is not connected to the all-market 5m scan.");
}
if (!worker.includes("function adaptiveStrategyPriority(_candidate)") ||
    !worker.includes("return 0;")) {
  throw new Error("Strategy-level score bonuses must remain neutral; scheduling priority is handled separately.");
}
if (!worker.includes("const rotatedSymbols = symbols.slice(symbolRotationOffset)")) {
  throw new Error("Market review order must rotate across the eligible catalog.");
}
if (worker.includes("limitReachPriority") || worker.includes("limitReachQueue.sort") ||
    worker.includes('new Map([["BTC", 0], ["SOL", 1], ["ETH", 2]])')) {
  throw new Error("A token-specific Limit Reach sort remains in the Worker.");
}
console.log("PASS: Limit Reach uses the normal rotating market scan; no token is privileged.");
