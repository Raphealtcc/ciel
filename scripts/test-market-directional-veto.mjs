import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");
function extractFunction(name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing production helper: " + name);
  const marker = source.indexOf("\n__name(" + name + ",", start);
  assert.ok(marker > start, "missing generated function marker for " + name);
  return source.slice(start, marker);
}
const helpers = new Function(
  extractFunction("classifyBroadDirectionalRegime") + "\n" +
  extractFunction("shouldVetoAgainstBroadRegime") +
  "; return { classifyBroadDirectionalRegime, shouldVetoAgainstBroadRegime };"
)();

const symbols = ["BTC","ETH","SOL","BNB","HYPE","XRP","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SUI","UNI","VIRTUAL"];
function fixture(direction, alignedCount = 14, majorsOverride = {}) {
  const bySymbol = {};
  symbols.forEach((symbol, index) => {
    const aligned = index < alignedCount;
    bySymbol[symbol] = {
      direction: aligned ? direction : (direction === "LONG" ? "SHORT" : "LONG"),
      fiveMinuteDirection: aligned ? direction : (direction === "LONG" ? "SHORT" : "LONG"),
      fifteenMinuteDirection: direction === "LONG" ? "SHORT" : "LONG",
    };
  });
  Object.assign(bySymbol.BTC, majorsOverride.BTC || {});
  Object.assign(bySymbol.ETH, majorsOverride.ETH || {});
  return {
    direction,
    marketCount: symbols.length,
    expectedMarketCount: symbols.length,
    isConfirmed: true,
    breadthPct: alignedCount / symbols.length * 100,
    bySymbol,
  };
}

const bullishRecovery = helpers.classifyBroadDirectionalRegime(fixture("LONG"));
assert.equal(bullishRecovery.confirmed, true);
assert.equal(bullishRecovery.direction, "LONG");
assert.equal(bullishRecovery.reason, "BROAD_BULLISH_RECOVERY");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, bullishRecovery), true);
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"LONG"}, bullishRecovery), false);

const bearishRegime = helpers.classifyBroadDirectionalRegime(fixture("SHORT"));
assert.equal(bearishRegime.confirmed, true);
assert.equal(bearishRegime.direction, "SHORT");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"LONG"}, bearishRegime), true);
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, bearishRegime), false);

const mixedBreadth = helpers.classifyBroadDirectionalRegime(fixture("LONG", 10));
assert.equal(mixedBreadth.confirmed, false, "sub-60% five-minute breadth must not establish a directional veto");
assert.equal(mixedBreadth.fiveMinute.direction, "MIXED");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, mixedBreadth), false);

const majorsDisagree = helpers.classifyBroadDirectionalRegime(fixture("LONG", 14, {
  ETH: { direction: "SHORT", fiveMinuteDirection: "SHORT" },
}));
assert.equal(majorsDisagree.confirmed, false, "BTC and ETH must both agree for full multi-timeframe confirmation");
assert.equal(majorsDisagree.fiveMinute.direction, "LONG", "qualified 5m breadth can detect recovery before BTC/ETH confirm");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, majorsDisagree), true,
  "shorts must be vetoed against qualified early 5m recovery");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"LONG"}, majorsDisagree), false,
  "longs must remain eligible during qualified early 5m recovery");

const incomplete = helpers.classifyBroadDirectionalRegime({
  direction:"LONG", marketCount:8, expectedMarketCount:18, isConfirmed:true,
  breadthPct:100, bySymbol:{BTC:{direction:"LONG",fiveMinuteDirection:"LONG"},ETH:{direction:"LONG",fiveMinuteDirection:"LONG"}},
});
assert.equal(incomplete.confirmed, false, "insufficient market coverage must fail open");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, incomplete), false);

assert.ok(source.includes('qualified 5m breadth; 15m and BTC/ETH may still lag'),
  "early five-minute regime veto must identify itself in diagnostics");
assert.ok(source.includes('if (shouldVetoAgainstBroadRegime(candidate, broadMarketRegime))'),
  "the veto must be wired into the final candidate-review path");

const sourceWithNewGate = await readFile("production/ciel2.worker.js", "utf8");
const extendedHelpers = new Function(
  extractFunction("getPullbackBreadthVeto") + "\n" +
  extractFunction("limitReachEmpiricalGate") +
  "; return { getPullbackBreadthVeto, limitReachEmpiricalGate };"
)();
const pullback = (side) => ({ strategy: "5M_TREND+1M_PULLBACK+RECLAIM", side });
const freshUp5 = { status: "READY", n5: 18, n15: 18, up5Pct: 70, up15Pct: 35, asOf: 1_000_000 };

// Strong early recovery: reject shorts, but don't require lagging 15m breadth.
assert.equal(extendedHelpers.getPullbackBreadthVeto(pullback("LONG"), freshUp5, {}, 1_001_000), null);
const shortAgainstRecovery = extendedHelpers.getPullbackBreadthVeto(pullback("SHORT"), freshUp5, {}, 1_001_000);
assert.ok(shortAgainstRecovery);
assert.equal(shortAgainstRecovery.source, "STRONG_5M_BREADTH");

// Mixed/ordinary breadth must preserve two-sided eligibility.
const mixedUp5 = { status: "READY", n5: 18, n15: 18, up5Pct: 62, up15Pct: 35, asOf: 1_000_000 };
assert.equal(extendedHelpers.getPullbackBreadthVeto(pullback("LONG"), mixedUp5, {}, 1_001_000), null);
assert.equal(extendedHelpers.getPullbackBreadthVeto(pullback("SHORT"), mixedUp5, {}, 1_001_000), null);

// The same test must work in reverse during a selloff.
const freshDown5 = { status: "READY", n5: 18, n15: 18, up5Pct: 35, up15Pct: 70, asOf: 1_000_000 };
assert.ok(extendedHelpers.getPullbackBreadthVeto(pullback("LONG"), freshDown5, {}, 1_001_000));
assert.equal(extendedHelpers.getPullbackBreadthVeto(pullback("SHORT"), freshDown5, {}, 1_001_000), null);

// Without fresh 5m values, only a confirmed peer-wide direction is used.
assert.ok(extendedHelpers.getPullbackBreadthVeto(
  pullback("SHORT"), { status: "STALE" },
  { isConfirmed: true, marketCount: 18, direction: "LONG" }, 1_001_000
));
assert.equal(extendedHelpers.getPullbackBreadthVeto(
  pullback("SHORT"), { status: "STALE" },
  { isConfirmed: false, marketCount: 7, direction: "LONG" }, 1_001_000
), null);

// Directional eligibility is symmetric across both entry variants.
const strongUp = { status: "READY", n5: 18, n15: 18, up5Pct: 85, up15Pct: 82 };
const strongDown = { status: "READY", n5: 18, n15: 18, up5Pct: 15, up15Pct: 18 };
const mixed = { status: "READY", n5: 18, n15: 18, up5Pct: 54, up15Pct: 46 };
for (const variant of ["INTRADAY_REPEATED_LEVEL", "OUTER_RANGE_BASELINE"]) {
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "LONG", entryVariant: variant }, strongUp).allowed, true);
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "SHORT", entryVariant: variant }, strongUp).allowed, false);
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "LONG", entryVariant: variant }, strongDown).allowed, false);
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "SHORT", entryVariant: variant }, strongDown).allowed, true);
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "LONG", entryVariant: variant }, mixed).allowed, true);
  assert.equal(extendedHelpers.limitReachEmpiricalGate({ side: "SHORT", entryVariant: variant }, mixed).allowed, true);
}

assert.ok(sourceWithNewGate.includes('breadthStrongDown && side === "LONG"'),
  "confirmed bearish breadth must veto longs symmetrically");
assert.ok(sourceWithNewGate.includes('eventIntel?.marketImpact === "BROAD_RISK_ON" && side === "SHORT"'),
  "risk-on event regime must veto shorts symmetrically");
assert.ok(!sourceWithNewGate.includes("LIMIT_REACH_INTRADAY_LONG_NEGATIVE_PAPER_EXPECTANCY"),
  "no unconditional long-only negative-expectancy exclusion may remain");
assert.ok(!sourceWithNewGate.includes("LIMIT_REACH_BASELINE_SHORT_NEGATIVE_PAPER_EXPECTANCY"),
  "no unconditional short-only negative-expectancy exclusion may remain");

console.log("Broad-market directional symmetry tests passed.");
