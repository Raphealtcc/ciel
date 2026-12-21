import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
const start = source.indexOf("function evaluateAdaptiveMarketPosition2(");
const end = source.indexOf("__name(evaluateAdaptiveMarketPosition2", start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({ adaptiveMarketFinitePositive: value => Number.isFinite(Number(value)) && Number(value) > 0 });
vm.runInContext(source.slice(start, end) + "\nglobalThis.evaluate = evaluateAdaptiveMarketPosition2;", context);

const now = 1_800_000_000_000;
const makeHistory = prices => prices.map((price, index) => ({ at: now - (prices.length - index) * 1_000, price }));
const baseState = (prices, overrides = {}) => ({
  history: makeHistory(prices), highWaterPrice: Math.max(...prices), lowWaterPrice: 98.4,
  peakFavourablePct: 1.6, dynamicNetProfitProtectionArmed: true, dynamicNetProfitPeakPct: 1.54,
  dynamicNetProfitFloorPct: 0.46, dynamicNetProfitStopPrice: 98.6, ...overrides
});
const args = { side: "SHORT", entryPrice: 100, stopPrice: 103, targetPrice: 97, trailProfile: "STRUCTURE",
  sampleLimit: 24, sampleIntervalMs: 180e3, now, enablePositiveThesisInvalidation: true };

const intact = context.evaluate({ ...args, currentPrice: 98.61, trailingStopBreached: true,
  state: baseState([99.2,99.1,99.0,98.9,98.8,98.7,98.6,98.5]),
  thesisContext: { confirmedRegimeAgainst: false, higherTimeframesAgainst: false } });
assert.equal(intact.action, "HOLD");
assert.equal(intact.reason, "PROFIT_TRAIL_BREACHED_THESIS_INTACT_HOLD");

const invalidated = context.evaluate({ ...args, currentPrice: 100.1,
  state: baseState([99.3,99.36,99.42,99.48,99.54,99.6,99.66,99.72]),
  thesisContext: { confirmedRegimeAgainst: false, higherTimeframesAgainst: false } });
assert.equal(invalidated.action, "CLOSE");
assert.equal(invalidated.reason, "PROFIT_THESIS_INVALIDATED_EXIT");
assert.ok(invalidated.currentNetProfitPct < 0);
assert.equal(invalidated.localThesisInvalidation, true);

const broadInvalidation = context.evaluate({ ...args, currentPrice: 98.61,
  state: baseState([99.2,99.1,99.0,98.9,98.8,98.7,98.6,98.5]),
  thesisContext: { confirmedRegimeAgainst: true, higherTimeframesAgainst: true } });
assert.equal(broadInvalidation.action, "CLOSE");
assert.equal(broadInvalidation.reason, "PROFIT_THESIS_INVALIDATED_EXIT");
assert.equal(broadInvalidation.broadThesisInvalidation, true);

// A target hit must not close a STRUCTURE position while its thesis remains valid.
const targetThesisIntact = context.evaluate({ ...args, currentPrice: 97,
  state: baseState([98.0,97.9,97.8,97.7,97.6,97.5,97.4,97.3]),
  thesisContext: { confirmedRegimeAgainst: false, higherTimeframesAgainst: false }
});
assert.notEqual(targetThesisIntact.reason, "TAKE_PROFIT_TRIGGERED");
assert.notEqual(targetThesisIntact.action, "CLOSE");

const hardStop = context.evaluate({ ...args, currentPrice: 103.1,
  state: baseState([99.3,99.36,99.42,99.48,99.54,99.6,99.66,99.72]) });
assert.equal(hardStop.action, "CLOSE");
assert.equal(hardStop.reason, "HARD_STOP_TRIGGERED");

const negativeReviewPath = context.evaluate({ ...args, enablePositiveThesisInvalidation: false, currentPrice: 100.1,
  state: baseState([99.3,99.36,99.42,99.48,99.54,99.6,99.66,99.72]) });
assert.notEqual(negativeReviewPath.reason, "PROFIT_THESIS_INVALIDATED_EXIT");
assert.equal((source.match(/enablePositiveThesisInvalidation: true/g) || []).length, 1);
assert.ok(source.includes('decision.reason === "PROFIT_THESIS_INVALIDATED_EXIT" ? "PROFIT_THESIS_INVALIDATED_EXIT"'));
assert.ok(source.includes('reason === "PROFIT_LOCKED_TRAILING_STOP" && pnlMon <= 0 && !initialStopHit'));
assert.ok(source.includes('reason: "PROFIT_TRAIL_BREACHED_BELOW_NET_BREAKEVEN"'));
console.log("PASS: thesis-led positive exits, ledger reason, intact thesis hold, local/broad invalidation, hard stop, and negative-review isolation.");
