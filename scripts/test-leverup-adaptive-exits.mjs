import assert from "node:assert/strict";
import { evaluateAdaptiveLeverUpExit } from "../src/leverup-adaptive-exits.js";
import { evaluateAdaptiveMarketPosition } from "../src/adaptive-market-position.js";

const raw = (price) => String(BigInt(Math.round(price * 1_000_000)) * 10n ** 12n);
const history = (prices, start = 1_000) => prices.map((price, i) => ({ at: start + i * 60_000, price }));
const position = { positionHash: "0x" + "ab".repeat(32), qtyRaw: "1000", entryPriceRaw: raw(100), stopLossRaw: raw(98), takeProfitRaw: raw(103), isLong: true };
const targetExtension = evaluateAdaptiveLeverUpExit({
  position: { ...position, takeProfitRaw: "0" }, currentPriceRaw: raw(103.1),
  state: { history: history([100, 100.2, 100.4, 100.7, 101, 101.4, 101.8, 102.2, 102.7, 103]), highWaterPrice: 103 }, now: 601_000,
});
assert.equal(targetExtension.action, "UPDATE_TP_SL");
assert.equal(targetExtension.reason, "PATIENT_TREND_TRAILING_STOP");
assert.equal(targetExtension.takeProfitRaw, "0", "trailing strategy must never restore a fixed venue TP");
assert.ok(BigInt(targetExtension.stopLossRaw) > BigInt(position.stopLossRaw), "favourable movement should ratchet the emergency stop forward");
const reversal = evaluateAdaptiveLeverUpExit({
  position: { ...position, entryPriceRaw: raw(100), takeProfitRaw: raw(108), stopLossRaw: raw(97) },
  currentPriceRaw: raw(104),
  // Keep the fixture aligned with the production rule: reversal closes are only confirmed
  // after at least 12 samples and four consecutive adverse samples.
  state: { history: history([112, 111, 110, 109, 108, 107, 106, 105, 104.8, 104.5, 104.2]), highWaterPrice: 110, peakFavourablePct: 10 }, now: 661_000,
});
assert.equal(reversal.action, "MARKET_CLOSE");
assert.equal(reversal.reason, "ADAPTIVE_PROFIT_REVERSAL");
assert.equal(reversal.reverseConfirmed, true);
const hardStop = evaluateAdaptiveLeverUpExit({ position, currentPriceRaw: raw(97.5), state: {}, now: 700_000 });
assert.equal(hardStop.action, "MARKET_CLOSE");
assert.equal(hardStop.reason, "HARD_STOP_TRIGGERED");
const noFixedTargetExit=evaluateAdaptiveLeverUpExit({position:{...position,takeProfitRaw:"0"},currentPriceRaw:raw(104),state:{history:history([100,101,102,103]),highWaterPrice:103},now:601_000});
assert.notEqual(noFixedTargetExit.reason,"TAKE_PROFIT_TRIGGERED","dynamic manager must not close on suggested target");
const neutralHistory = history([100,100,100,100,100,100,100,100],1_000);
const withoutBookImbalance = evaluateAdaptiveLeverUpExit({
  position, currentPriceRaw: raw(100), state: { history: neutralHistory }, now: 481_000,
});
const withBookImbalance = evaluateAdaptiveLeverUpExit({
  position, currentPriceRaw: raw(100), state: { history: neutralHistory }, now: 481_000,
  liquidityImbalance: true,
});
assert.equal(withoutBookImbalance.closeScore, 0);
assert.equal(withBookImbalance.closeScore, 1, "live must pass through the same fresh-book imbalance signal as paper");
const cappedSamples = evaluateAdaptiveLeverUpExit({
  position, currentPriceRaw: raw(100),
  state: { history: history(Array.from({length:24},(_,i)=>100+i*0.01),1_000) },
  now: 2_500_000, sampleLimit: 16,
});
assert.equal(cappedSamples.state.history.length, 16, "non-Limit-Reach live adaptive history must use paper's 16-sample limit");
const limitReachSamples = evaluateAdaptiveLeverUpExit({
  position, currentPriceRaw: raw(100),
  state: { history: history(Array.from({length:24},(_,i)=>100+i*0.01),1_000) },
  now: 2_500_000, sampleLimit: 24, trailProfile: "LIMIT_REACH",
});
assert.equal(limitReachSamples.state.history.length, 24, "Limit Reach must retain its previous 24-sample live behaviour");


// Exact paper/live Limit Reach evaluator parity: the live adapter only converts
// raw execution prices and must preserve the same decision and adaptive metrics.
const decodeRaw = (value) => Number(BigInt(value || 0)) / 1e18;
for (const scenario of [
  { side: "LONG", entry: 100, current: 101.4, stop: 99.9, target: 102,
    prices: [100,100.2,100.4,100.6,100.8,101,101.2,101.4], water: 101.4 },
  { side: "SHORT", entry: 100, current: 98.6, stop: 100.1, target: 98,
    prices: [100,99.8,99.6,99.4,99.2,99,98.8,98.6], water: 98.6 },
]) {
  const sharedState = scenario.side === "LONG"
    ? { history: history(scenario.prices), highWaterPrice: scenario.water }
    : { history: history(scenario.prices), lowWaterPrice: scenario.water };
  const paperDecision = evaluateAdaptiveMarketPosition({
    side: scenario.side, entryPrice: scenario.entry, currentPrice: scenario.current,
    stopPrice: scenario.stop, targetPrice: scenario.target, state: sharedState,
    now: 481_000, trailProfile: "LIMIT_REACH", sampleLimit: 24, sampleIntervalMs: 45_000,
  });
  const liveDecision = evaluateAdaptiveLeverUpExit({
    position: {
      ...position,
      isLong: scenario.side === "LONG",
      entryPriceRaw: raw(scenario.entry),
      stopLossRaw: raw(scenario.stop),
      takeProfitRaw: "0",
    },
    currentPriceRaw: raw(scenario.current), targetPrice: scenario.target,
    state: sharedState, now: 481_000, trailProfile: "LIMIT_REACH",
    sampleLimit: 24, sampleIntervalMs: 45_000,
  });
  const expectedAction = paperDecision.action === "CLOSE" ? "MARKET_CLOSE"
    : paperDecision.action === "UPDATE_LEVELS" ? "UPDATE_TP_SL" : "HOLD";
  assert.equal(liveDecision.action, expectedAction, "paper/live Limit Reach action must match for " + scenario.side);
  assert.equal(liveDecision.reason, paperDecision.reason, "paper/live Limit Reach exit reason must match for " + scenario.side);
  assert.deepEqual(liveDecision.state.metrics, paperDecision.state.metrics,
    "paper/live Limit Reach adaptive metrics must match for " + scenario.side);
  if (paperDecision.action === "UPDATE_LEVELS") {
    assert.ok(Math.abs(decodeRaw(liveDecision.stopLossRaw) - paperDecision.stopPrice) < 1e-10,
      "paper/live Limit Reach trailing stop must match for " + scenario.side);
  }
}

const limitReachTargetExtension = evaluateAdaptiveLeverUpExit({
  position: { ...position, takeProfitRaw: "0", stopLossRaw: raw(98) },
  currentPriceRaw: raw(103.1), targetPrice: 103, trailProfile: "LIMIT_REACH",
  state: { history: history([100,100.2,100.4,100.7,101,101.4,101.8,102.2,102.7,103]), highWaterPrice: 103 },
  now: 601_000,
});
assert.equal(limitReachTargetExtension.action, "UPDATE_TP_SL");
assert.equal(limitReachTargetExtension.reason, "TREND_CONTINUATION_TARGET_EXTENSION");
assert.ok(limitReachTargetExtension.state.adaptiveTargetPrice > 103, "live Limit Reach must persist the one-time extended target in adaptive state");
const holdStateRoundTrip = evaluateAdaptiveLeverUpExit({
  position: { ...position, takeProfitRaw: "0" }, currentPriceRaw: raw(100),
  trailProfile: "LIMIT_REACH",
  state: { ...limitReachTargetExtension.state, maxHoldReviewAtMs: 9_999_000 },
});
assert.equal(holdStateRoundTrip.state.maxHoldReviewAtMs, 9_999_000,
  "live adaptive adapter must preserve shared hourly max-hold review state");
assert.equal(limitReachTargetExtension.takeProfitRaw, "0", "extended target remains off-chain advisory; hard stop remains on-chain");
const liveLimitReachTargetHit = evaluateAdaptiveLeverUpExit({
  position: { ...position, takeProfitRaw: "0", stopLossRaw: raw(98) },
  currentPriceRaw: raw(limitReachTargetExtension.state.adaptiveTargetPrice),
  targetPrice: 103, trailProfile: "LIMIT_REACH",
  state: limitReachTargetExtension.state, now: 661_000,
});
assert.equal(liveLimitReachTargetHit.action, "MARKET_CLOSE");
assert.equal(liveLimitReachTargetHit.reason, "TAKE_PROFIT_TRIGGERED",
  "live Limit Reach must close at the persisted extended target just like paper");

console.log("PASS: LeverUp raw-price conversion, no-fixed-TP trailing stop, profit reversal and hard-stop priority");
