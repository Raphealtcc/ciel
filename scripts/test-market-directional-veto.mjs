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

const mixedBreadth = helpers.classifyBroadDirectionalRegime(fixture("LONG", 11));
assert.equal(mixedBreadth.confirmed, false, "sub-65% fast breadth must not establish a broad regime");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, mixedBreadth), false);

const majorsDisagree = helpers.classifyBroadDirectionalRegime(fixture("LONG", 14, {
  ETH: { direction: "SHORT", fiveMinuteDirection: "SHORT" },
}));
assert.equal(majorsDisagree.confirmed, false, "BTC and ETH must both agree with broad direction");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, majorsDisagree), false);

const incomplete = helpers.classifyBroadDirectionalRegime({
  direction:"LONG", marketCount:8, expectedMarketCount:18, isConfirmed:true,
  breadthPct:100, bySymbol:{BTC:{direction:"LONG",fiveMinuteDirection:"LONG"},ETH:{direction:"LONG",fiveMinuteDirection:"LONG"}},
});
assert.equal(incomplete.confirmed, false, "insufficient market coverage must fail open");
assert.equal(helpers.shouldVetoAgainstBroadRegime({side:"SHORT"}, incomplete), false);

assert.ok(source.includes('if (shouldVetoAgainstBroadRegime(candidate, broadMarketRegime))'),
  "the veto must be wired into the final candidate-review path");
console.log("Broad-market directional veto tests passed.");
