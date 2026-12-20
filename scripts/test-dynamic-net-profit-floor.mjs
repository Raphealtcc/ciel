import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("production/ciel2.worker.js", "utf8");
const extract = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, "could not extract " + start);
  return source.slice(a, b);
};
const context = vm.createContext({
  adaptiveMarketFinitePositive: value => Number.isFinite(Number(value)) && Number(value) > 0
});

const evaluatorSource = extract("function evaluateAdaptiveMarketPosition2(", '__name(evaluateAdaptiveMarketPosition2, "evaluateAdaptiveMarketPosition2");');
vm.runInContext(evaluatorSource + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);
const thesisSource = extract("function resolvePaperThesisStatus(", '__name(resolvePaperThesisStatus, "resolvePaperThesisStatus");');
vm.runInContext(thesisSource + "\nglobalThis.resolveThesis = resolvePaperThesisStatus;", context);

const now = 1_800_000_000_000;
const history = [100.1,100.2,100.3,100.4,100.5,100.6,100.7,100.8]
  .map((price,index) => ({ at: now - 8 * 180_000 + index * 180_000, price }));
const base = {
  side:"LONG", entryPrice:100, currentPrice:100.15, stopPrice:98, targetPrice:105,
  trailProfile:"STRUCTURE", sampleLimit:24, sampleIntervalMs:180_000, now,
  state:{ history, highWaterPrice:100.8, lowWaterPrice:100.1, peakFavourablePct:0.8 }
};

const invalid = context.evaluate({ ...base, paperThesisStatus:"INVALID" });
assert.equal(invalid.action,"CLOSE");
assert.equal(invalid.reason,"DYNAMIC_NET_PROFIT_FLOOR_EXIT",
  "a fee-adjusted positive STRUCTURE trade must be taken when both higher timeframes invalidate the thesis");
assert.equal(invalid.profitProtectionTriggered,true);

const unknown = context.evaluate({ ...base, paperThesisStatus:"UNKNOWN" });
assert.equal(unknown.action,"CLOSE");
assert.equal(unknown.reason,"DYNAMIC_NET_PROFIT_FLOOR_EXIT",
  "a positive winner must be taken when current higher-timeframe thesis evidence is unavailable");

// Even a small fee-adjusted winner is taken when its STRUCTURE thesis cannot be verified.
const smallPositive = context.evaluate({
  ...base,
  currentPrice:100.08,
  state:{ history, highWaterPrice:100.08, lowWaterPrice:100.1, peakFavourablePct:0.08 }
});
assert.ok(smallPositive.currentNetProfitPct > 0);
assert.equal(smallPositive.dynamicNetProfitProtectionArmed,false);
assert.equal(smallPositive.reason,"DYNAMIC_NET_PROFIT_FLOOR_EXIT",
  "positive net PnL must not require the former 0.25% profit-protection arming threshold");

const valid = context.evaluate({ ...base, paperThesisStatus:"VALID" });
assert.notEqual(valid.action,"CLOSE",
  "a supported higher-timeframe thesis may keep the STRUCTURE winner open through a short-term pullback");
assert.ok(valid.currentNetProfitPct > 0, "the valid-thesis case remains positive after estimated fees");

const negative = context.evaluate({ ...base, currentPrice:99.9, paperThesisStatus:"UNKNOWN" });
assert.notEqual(negative.reason,"DYNAMIC_NET_PROFIT_FLOOR_EXIT",
  "the profit-taking path must never label a negative-net position as a profit exit");

const hardStop = context.evaluate({ ...base, currentPrice:97, paperThesisStatus:"VALID" });
assert.equal(hardStop.action,"CLOSE");
assert.equal(hardStop.reason,"HARD_STOP_TRIGGERED",
  "the original emergency stop retains priority even when the thesis is valid");

const supportedLong = {
  at:now,
  regime:{ direction:"LONG", confirmed:true, multiTimeframeConfirmed:true },
  marketBreadth:{ multiTimeframeComparison:{ bySymbol:{ BTC:{ returns:{ "1h":0.3, "4h":0.4 } } } } }
};
assert.equal(context.resolveThesis({ side:"LONG", symbol:"BTC", context:supportedLong, now }).status,"VALID");
const supportedShort = {
  ...supportedLong,
  regime:{ direction:"MIXED", confirmed:false, multiTimeframeConfirmed:false },
  marketBreadth:{ multiTimeframeComparison:{ bySymbol:{ BTC:{ returns:{ "1h":-0.3, "4h":-0.4 } } } } }
};
assert.equal(context.resolveThesis({ side:"SHORT", symbol:"BTC", context:supportedShort, now }).status,"VALID");
const opposing = {
  ...supportedLong,
  regime:{ direction:"MIXED", confirmed:false, multiTimeframeConfirmed:false },
  marketBreadth:{ multiTimeframeComparison:{ bySymbol:{ BTC:{ returns:{ "1h":-0.3, "4h":-0.4 } } } } }
};
assert.equal(context.resolveThesis({ side:"LONG", symbol:"BTC", context:opposing, now }).status,"INVALID");
assert.equal(context.resolveThesis({ side:"LONG", symbol:"BTC", context:{...supportedLong,at:now-7*60_000}, now }).status,"UNKNOWN");
assert.equal(context.resolveThesis({
  side:"LONG", symbol:"BTC",
  context:{...supportedLong,regime:{direction:"SHORT",confirmed:true,multiTimeframeConfirmed:true}},
  now
}).status,"INVALID");

assert.ok(source.includes('paperThesisStatus: managementProfile === "STRUCTURE" ? paperThesis.status : null'));
assert.ok(source.includes("paperThesisStatus: paperThesis.status, paperThesisReason: paperThesis.reason"));
assert.ok(source.includes('reason: "DYNAMIC_NET_PROFIT_FLOOR_EXIT"'));
assert.ok(source.includes('reason: "PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN_HOLD"'));
console.log("PASS: paper STRUCTURE winners are protected by 1h/4h thesis status; positive profit is taken when the thesis is invalid/unknown; valid theses and hard stops retain priority.");
