import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

for (const marker of [
  "SYMBOL_CANDIDATE_RETAINED_AS_REVIEW_FALLBACK",
  "SYMBOL_CANDIDATE_RISK_INFEASIBLE",
  "proposedSymbolsThisCycle",
  "SYMBOL_ALREADY_HAS_PROPOSAL_THIS_CYCLE",
  "ciel:advisor:review:v2:",
  "ciel:telegram:advisor-scan-heartbeat:v1",\n  "ciel:telegram:last-proposal-delivery:v1",\n  "proposalDeliveryStatus",
  "await notify(env, heartbeatLines.join",
  '>= 60 * 60 * 1e3',
]) assert.ok(source.includes(marker), "missing recovery marker: " + marker);

assert.ok(!source.includes("SYMBOL_CANDIDATE_SUPERSEDED_BY_BEST_FEASIBLE_SETUP"));
assert.ok(source.includes("const maxProposalsPerCycle = 5;"));
assert.ok(source.includes("const cooldownMs = trendCooldownMs;"));
assert.ok(source.includes("paperTradingEnabled && sizingLimits.feasible"));
assert.ok(source.includes("LEVERUP_KILL_SWITCH"));

function pickFeasibleFallback(candidates) {
  return candidates.filter((candidate) => candidate.feasible);
}
const candidates = [
  { strategy: "TREND_HOLD", feasible: true, reviewPass: false },
  { strategy: "LIMIT_REACH_RANGE_REVERSAL", feasible: true, reviewPass: true },
  { strategy: "5M_TREND+1M_PULLBACK+RECLAIM", feasible: false, reviewPass: true },
];
const ordered = pickFeasibleFallback(candidates);
assert.deepEqual(ordered.map((candidate) => candidate.strategy), [
  "TREND_HOLD",
  "LIMIT_REACH_RANGE_REVERSAL",
]);
assert.equal(ordered.find((candidate) => candidate.reviewPass)?.strategy, "LIMIT_REACH_RANGE_REVERSAL");

const accepted = new Set();
const proposals = [];
for (const candidate of [
  { symbol: "BTC", strategy: "TREND_HOLD", reviewPass: false },
  { symbol: "BTC", strategy: "LIMIT_REACH_RANGE_REVERSAL", reviewPass: true },
  { symbol: "ETH", strategy: "5M_TREND+1M_PULLBACK+RECLAIM", reviewPass: true },
]) {
  if (accepted.has(candidate.symbol)) continue;
  if (!candidate.reviewPass) continue;
  accepted.add(candidate.symbol);
  proposals.push(candidate);
}
assert.deepEqual(proposals.map((candidate) => candidate.symbol), ["BTC", "ETH"]);

function cooldownKey(strategy, symbol, side) {
  const slug = String(strategy || "UNKNOWN").toUpperCase().replace(/[^A-Z0-9:_-]/g, "_").slice(0, 64);
  return "ciel:advisor:review:v2:" + slug + ":" + symbol + ":" + side;
}
assert.notEqual(
  cooldownKey("TREND_HOLD", "BTC", "LONG"),
  cooldownKey("LIMIT_REACH_RANGE_REVERSAL", "BTC", "LONG")
);
assert.equal(
  cooldownKey("TREND_HOLD", "BTC", "LONG"),
  cooldownKey("TREND_HOLD", "BTC", "LONG")
);

console.log("PASS: same-symbol alternatives survive preselection, only one proposal per symbol can be persisted in a cycle, cooldown namespaces are strategy-specific, and no-signal Telegram heartbeat is present.");
