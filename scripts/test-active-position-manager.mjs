import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateAdaptiveMarketPosition, resolveAdaptivePositionProfile } from "../src/adaptive-market-position.js";
import { evaluateHardStopReversal } from "../src/adaptive-hard-stop-reversal.js";
import { hyperliquidPriceRawForPosition, selectLeverUpPositionAction, runLeverUpPositionManager } from "../src/leverup-coordinator.js";
import {
  normalizePositionReversalQueue,
  reconcilePositionReversalQueue,
  matchPositionReversalRequest,
  updatePositionReversalRequest,
  shouldQueuePaperReversalWatch,
  shouldQueueLiveReversalWatch,
} from "../src/position-reversal-queue.js";

const samples = (prices, start = 1_000) => prices.map((price, i) => ({ at: start + i * 60_000, price }));
assert.equal(shouldQueuePaperReversalWatch({
  strategy: "5M_TREND+1M_PULLBACK+RECLAIM", reason: "MARKET_REVERSAL_EXIT", reverseConfirmed: false,
}), true, "market-reversal exits should create a paper reversal watch");
assert.equal(shouldQueuePaperReversalWatch({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", reason: "MARKET_REVERSAL_EXIT", reverseConfirmed: false,
}), false, "Limit Reach market-reversal exit handling must remain unchanged");
assert.equal(shouldQueuePaperReversalWatch({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", reason: "MARKET_REVERSAL_EXIT", reverseConfirmed: true,
}), true, "existing explicitly confirmed Limit Reach reversal-watch behavior must remain unchanged");
for (const reason of ["EMERGENCY_STOP_LOSS", "PROFIT_LOCKED_TRAILING_STOP", "STOP_LOSS", "MARKET_REVERSAL_EXIT"]) {
  assert.equal(shouldQueuePaperReversalWatch({
    strategy: "TREND_HOLD", reason, reverseConfirmed: false,
  }), true, reason + " must create an opposite-side paper reassessment watch");
}
assert.equal(shouldQueuePaperReversalWatch({
  strategy: "LIMIT_REACH_RANGE_REVERSAL", reason: "EMERGENCY_STOP_LOSS", reverseConfirmed: false,
}), false, "Limit Reach stop exits retain their original no-watch behavior");
assert.equal(shouldQueueLiveReversalWatch({strategy:"5M_TREND+1M_PULLBACK+RECLAIM",reason:"ADAPTIVE_PROFIT_REVERSAL",reverseConfirmed:false}),true,"live market-reversal exits must queue an opposite-side watch even before strict reversal confirmation");
for (const reason of ["STOP_LOSS_TRIGGERED", "PROFIT_LOCKED_TRAILING_STOP", "ADAPTIVE_PROFIT_REVERSAL", "MARKET_REVERSAL_EXIT"]) {
  assert.equal(shouldQueueLiveReversalWatch({
    strategy: "DEFAULT", reason, reverseConfirmed: false,
  }), true, reason + " must create an opposite-side live reassessment watch");
}
assert.equal(shouldQueueLiveReversalWatch({strategy:"LIMIT_REACH_RANGE_REVERSAL",reason:"ADAPTIVE_PROFIT_REVERSAL",reverseConfirmed:false}),false,"Limit Reach live reversal policy must remain unchanged");
assert.equal(shouldQueueLiveReversalWatch({strategy:"LIMIT_REACH",reason:"ADAPTIVE_PROFIT_REVERSAL",reverseConfirmed:false}),false,"the live trail-profile name must also preserve Limit Reach behaviour");
assert.equal(shouldQueueLiveReversalWatch({strategy:"LIMIT_REACH_RANGE_REVERSAL",reason:"ADAPTIVE_PROFIT_REVERSAL",reverseConfirmed:true}),true,"existing explicitly confirmed Limit Reach live reversal behaviour must remain unchanged");

const retracedThroughEntry = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 99, stopPrice: 97, targetPrice: 108,
  state: { history: samples([110,109.8,109.5,109,108,107,106,105,104,103.5]), highWaterPrice: 110 },
  now: 541_000,
});
assert.notEqual(retracedThroughEntry.reason, "ADAPTIVE_PROFIT_REVERSAL",
  "a trade that has crossed below entry must not be closed or labelled as profit protection");
assert.ok(retracedThroughEntry.action !== "CLOSE" || retracedThroughEntry.reason === "ADAPTIVE_ADVERSE_CUT",
  "a losing trade may only close through the separate adverse-loss path or hard stop");

const unconfirmedMarketReversal = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 103.5, stopPrice: 97, targetPrice: 108,
  state: { history: samples([110,109.8,109.5,109,108,107,106,105,104,103.5]), highWaterPrice: 110 },
  now: 541_000,
});
assert.equal(unconfirmedMarketReversal.action, "CLOSE");
assert.equal(unconfirmedMarketReversal.reason, "ADAPTIVE_PROFIT_REVERSAL");
assert.equal(unconfirmedMarketReversal.reverseConfirmed, false,
  "a profit-reversal exit can occur before the stricter opposite-direction confirmation threshold");
assert.equal(shouldQueuePaperReversalWatch({
  strategy: "5M_TREND+1M_PULLBACK+RECLAIM",
  reason: "MARKET_REVERSAL_EXIT",
  reverseConfirmed: unconfirmedMarketReversal.reverseConfirmed,
}), true, "the exit must still create a watch for a later fresh opposite-side candidate");

assert.equal(hyperliquidPriceRawForPosition({ symbol: "BTC" }, [{ symbol: "BTC", price: 65000 }]), "65000000000000000000000");
assert.equal(hyperliquidPriceRawForPosition({ symbol: "ETH-USD" }, [{ coin: "ETH", mid: "3000.5" }]), "3000500000000000000000");
assert.equal(hyperliquidPriceRawForPosition({ symbol: "UNKNOWN" }, [{ symbol: "BTC", price: 65000 }]), null);
const trailSamples = samples([100.3,100.4,100.5,100.6,100.7,100.8,100.9,101.0],1_000);
const genericTrail = evaluateAdaptiveMarketPosition({side:"LONG",entryPrice:100,currentPrice:101.1,stopPrice:99.7,targetPrice:110,state:{history:trailSamples,highWaterPrice:101},now:1_481_000,trailProfile:"DEFAULT"});
const trendTrail = evaluateAdaptiveMarketPosition({side:"LONG",entryPrice:100,currentPrice:101.1,stopPrice:99.7,targetPrice:110,state:{history:trailSamples,highWaterPrice:101},now:1_481_000,trailProfile:"TREND"});
assert.equal(genericTrail.action,"UPDATE_LEVELS");
assert.equal(trendTrail.action,"UPDATE_LEVELS");
assert.ok(trendTrail.stopPrice<genericTrail.stopPrice,"trend trail should leave more room than default");
assert.ok(trendTrail.stopPrice>100,"trend trail should still lock a portion of profit");
const extension = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 103.1, stopPrice: 98.8, targetPrice: 103,
  state: { history: samples([100, 100.2, 100.4, 100.7, 101, 101.4, 101.8, 102.2, 102.7, 103]), highWaterPrice: 103 },
  now: 601_000,
});
assert.equal(extension.action, "UPDATE_LEVELS");
assert.equal(extension.reason, "TREND_CONTINUATION_TARGET_EXTENSION");
assert.ok(extension.targetPrice > 103);
assert.equal(extension.state.targetExtended, true);

const noSecondExtension = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 103.2, stopPrice: 98.8, targetPrice: extension.targetPrice,
  state: { ...extension.state, targetExtended: true }, now: 661_000,
});
assert.notEqual(noSecondExtension.reason, "TREND_CONTINUATION_TARGET_EXTENSION");

const reversal = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 103.5, stopPrice: 97, targetPrice: 108,
  state: { history: samples([110,109.8,109.5,109,108,107,106,105,104.5,104,103.8]), highWaterPrice: 110, peakFavourablePct: 10 },
  now: 661_000,
});
assert.equal(reversal.action, "CLOSE");
assert.equal(reversal.reason, "ADAPTIVE_PROFIT_REVERSAL");
assert.equal(reversal.reverseConfirmed, true);

const adverse = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 97.9, stopPrice: 97, targetPrice: 105,
  state: { history: samples([100,99.8,99.6,99.4,99.2,99,98.8,98.6,98.4,98.2,98,97.9]), highWaterPrice: 100 },
  now: 661_000,
});
assert.equal(adverse.action, "CLOSE");
assert.equal(adverse.reason, "ADAPTIVE_ADVERSE_CUT");

const hardStopReversal=evaluateHardStopReversal({side:"LONG",entryPrice:100,currentPrice:97,stopPrice:97,state:{history:samples([100,99.8,99.6,99.4,99.2,99,98.8,98.6,98.4,98.2,98,97.8,97.6,97.4,97.2]),highWaterPrice:100},now:1_901_000});
assert.equal(hardStopReversal.reverseConfirmed,true,"strong opposite evidence is captured on the stop tick");
assert.equal(hardStopReversal.reason,"ADAPTIVE_ADVERSE_CUT");
const hardStopNoReversal=evaluateHardStopReversal({side:"LONG",entryPrice:100,currentPrice:97,stopPrice:97,state:{history:samples([100,100.1,100.2,100.1,100.2,100.1,100.2,100.1,100.2,100.1,100.2,100.1,100.2,100.1,100.2]),highWaterPrice:100.2},now:1_901_000});
assert.equal(hardStopNoReversal.reverseConfirmed,false,"stop hit alone must not queue a reversal");

const recovery = evaluateAdaptiveMarketPosition({
  side: "LONG", entryPrice: 100, currentPrice: 98.7, stopPrice: 97, targetPrice: 105,
  state: { history: samples([100,99.8,99.6,99.4,99.2,99,98.8,98.6,98.4,98.3,98.5,98.7]), highWaterPrice: 100 },
  now: 661_000,
});
assert.notEqual(recovery.reason, "ADAPTIVE_ADVERSE_CUT");

const queue = [{ id: "live:old", status: "WAITING_CLOSE_CONFIRMATION", positionHash: "0xold", symbol: "BTC", side: "SHORT", requestedAt: 1, expiresAt: 999_999 }];
const stillOpen = reconcilePositionReversalQueue(queue, [{ positionHash: "0xold", symbol: "BTC", side: "LONG" }], 10_000);
assert.equal(stillOpen.queue[0].status, "WAITING_CLOSE_CONFIRMATION");
const closed = reconcilePositionReversalQueue(queue, [], 20_000);
assert.equal(closed.queue[0].status, "CLOSE_CONFIRMED");
const request = matchPositionReversalRequest([{...closed.queue[0],nextAttemptAt:900_000}], { symbol: "BTC", side: "SHORT" }, 20_000);
assert.equal(request.id,"live:old","a future retry timestamp must not hide a queued reversal from cooldown bypass and matching");
const limitReachCandidate = matchPositionReversalRequest([{...closed.queue[0],nextAttemptAt:900_000}], {symbol:"BTC",side:"SHORT",strategy:"LIMIT_REACH_RANGE_REVERSAL"},20_000);
assert.equal(limitReachCandidate,null,"Limit Reach candidates retain the pre-existing reversal retry gate");
const limitReachRequest = matchPositionReversalRequest([{...closed.queue[0],strategy:"LIMIT_REACH_RANGE_REVERSAL",nextAttemptAt:900_000}], {symbol:"BTC",side:"SHORT",strategy:"5M_TREND+1M_PULLBACK+RECLAIM"},20_000);
assert.equal(limitReachRequest,null,"Limit Reach reversal requests retain the pre-existing retry gate");

assert.equal(request.id, "live:old");
assert.equal(matchPositionReversalRequest(closed.queue, { symbol: "BTC", side: "LONG" }, 20_000), null);

const submitted = updatePositionReversalRequest(closed.queue, "live:old", { status: "ENTRY_SUBMITTED", entrySignalId: "new-entry" }, 30_000);
const wrongEntry = reconcilePositionReversalQueue(submitted.queue, [{ symbol: "BTC", side: "SHORT", signalId: "unrelated" }], 40_000);
assert.equal(wrongEntry.queue[0].status, "ENTRY_SUBMITTED");
const correctEntry = reconcilePositionReversalQueue(submitted.queue, [{ symbol: "BTC", side: "SHORT", signalId: "new-entry" }], 50_000);
assert.equal(correctEntry.queue[0].status, "COMPLETED");
assert.equal(normalizePositionReversalQueue([{ ...queue[0], expiresAt: 1 }], 2).length, 0);

assert.equal(selectLeverUpPositionAction({ fixedAction: { action: "HOLD" }, adaptive: { action: "HOLD" }, aiReview: { status: "REVIEWED", action: "CLOSE", confidence: 99 } }).action, "HOLD", "AI must not independently force an early close");


const minorPullback = evaluateAdaptiveMarketPosition({ side: "LONG", entryPrice: 100, currentPrice: 104.2, stopPrice: 96, targetPrice: 110, state: { history: samples([100,101,102,103,104,104.4,104.1,104.3]), highWaterPrice: 104.4, peakFavourablePct: 4.4 }, now: 481_000 });
assert.notEqual(minorPullback.action, "CLOSE", "ordinary pullback must not trigger an early close");
const sustainedReversal = evaluateAdaptiveMarketPosition({ side: "LONG", entryPrice: 100, currentPrice: 103, stopPrice: 96, targetPrice: 110, state: { history: samples([110,109,108,107,106,105,104.5,104,103.8,103.5,103.2]), highWaterPrice: 110, peakFavourablePct: 10 }, now: 661_000 });
assert.equal(sustainedReversal.action, "CLOSE", "sustained reversal should still close");
const worker = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(worker.includes("t.exitDiagnostics=exitDiagnostics"),"paper exit diagnostics must persist");
assert.ok(worker.includes("peak favourable"),"paper close notification must report peak and stop context");
const coordinator = await readFile("src/leverup-coordinator.js", "utf8");
assert.ok(coordinator.includes('const expectedTarget = 0n;'),"live manager clears fixed take profits");
assert.ok(coordinator.includes('const expectedStop = actualStop > 0n ? actualStop'),"live manager must preserve an already-trailed exchange stop");
assert.ok(coordinator.includes('const partials = [];'),"live manager disables automatic partial take profits");
assert.equal(selectLeverUpPositionAction({fixedAction:{action:"MARKET_CLOSE",reason:"PROFIT_LOCKED_TRAILING_STOP"},adaptive:{action:"HOLD"}}).reason,
  "PROFIT_LOCKED_TRAILING_STOP","a profit-locked exchange stop must outrank discretionary hold logic");
assert.equal(typeof runLeverUpPositionManager, "function", "live position manager must be exported to the Worker entrypoint");
assert.ok(worker.includes('import { runLeverUpPositionManager } from "../src/leverup-coordinator.js";'), "Worker must import the source-module live manager");
assert.ok(worker.includes("runLeverUpPositionManager({ env, db: env.DB, now, dependencies: { hyperliquidMarketData: marketSnapshot } })"), "scheduled manager must receive the fresh Hyperliquid snapshot");
assert.ok(worker.includes("function evaluateAdaptiveMarketPosition("), "paper manager must include the shared adaptive evaluator");
assert.ok(worker.includes("function evaluateHardStopReversal("), "paper manager must assess hard-stop reversals");
assert.ok(worker.includes('t.strategy!=="LIMIT_REACH_RANGE_REVERSAL"'), "new assessment explicitly excludes Limit Reach");
const managerStart = coordinator.indexOf("export async function runLeverUpPositionManager(");
assert.ok(managerStart >= 0, "source module must export the live position manager");
const managerSource = coordinator.slice(managerStart);
assert.ok(managerSource.includes("hyperliquidPriceRawForPosition(position, marketData.markets)"), "live decisions must use Hyperliquid market prices");
assert.ok(coordinator.includes('import { evaluateHardStopReversal } from "./adaptive-hard-stop-reversal.js";'));
assert.ok(managerSource.includes("fixedStopTriggered && !isLimitReachPosition"), "live hard-stop reversal watch must use the same strategy-scoped policy as paper");
assert.ok(managerSource.includes("fixedAction.reverseConfirmed = hardStopAssessment.reverseConfirmed === true"));
assert.ok(managerSource.includes("const liveTrailProfile = resolveAdaptivePositionProfile"), "live positions must resolve an explicit strategy-specific management profile");
assert.ok(managerSource.includes("trailProfile: liveTrailProfile"), "the same resolved profile must reach the adaptive exit evaluator");
assert.ok(managerSource.includes('strategy: liveTrailProfile === "LIMIT_REACH"'), "reversal queue records must retain the Limit Reach profile distinction");
assert.ok(!managerSource.includes("(dependencies.fetchPrices || fetchLatestOraclePrices)"), "live manager must not poll LeverUp oracle prices");
assert.ok(managerSource.includes("(dependencies.readPair || readPairByBaseV4)(position.pairBase"), "LeverUp pair metadata may only be read at execution time");

const limitReachLong = evaluateAdaptiveMarketPosition({side:"LONG",entryPrice:100,currentPrice:101.4,stopPrice:99.9,targetPrice:110,trailProfile:"LIMIT_REACH",state:{history:samples([100,100.2,100.4,100.6,100.8,101,101.2,101.4]),highWaterPrice:101.4},now:481_000});
assert.equal(limitReachLong.action,"UPDATE_LEVELS");
assert.ok((101.4-limitReachLong.stopPrice)/101.4*100>=0.27,"Limit Reach long trail must retain wider distance");
const limitReachShort = evaluateAdaptiveMarketPosition({side:"SHORT",entryPrice:100,currentPrice:98.6,stopPrice:100.1,targetPrice:90,trailProfile:"LIMIT_REACH",state:{history:samples([100,99.8,99.6,99.4,99.2,99,98.8,98.6]),lowWaterPrice:98.6},now:481_000});
assert.equal(limitReachShort.action,"UPDATE_LEVELS");
assert.ok((limitReachShort.stopPrice-98.6)/98.6*100>=0.27,"Limit Reach short trail must mirror long-side distance");
const paperPatch=await readFile("scripts/apply-active-position-manager.mjs","utf8");
assert.ok(paperPatch.includes("resolveAdaptivePositionProfile") && paperPatch.includes("managementProfile") && paperPatch.includes("peakFavourablePct"), "paper positions must use explicit strategy profiles and retain exit diagnostics");
assert.ok(paperPatch.includes("t.exitDiagnostics=exitDiagnostics"));
assert.ok(paperPatch.includes("exitPrice:exit,entryPrice:entry,exitDiagnostics"),"close notification records must carry the persisted exit diagnostics");
assert.ok(paperPatch.includes("peak favourable"));
assert.ok(paperPatch.includes("targetPrice:managementProfile===\\\"LIMIT_REACH\\\"?(Number(t.targetPrice)||0):0"));
assert.ok(paperPatch.includes('liquidityImbalance:managementProfile===\\\"LIMIT_REACH\\\"?false:imbalance'));
assert.ok(paperPatch.includes('sampleLimit:managementProfile===\\\"LIMIT_REACH\\\"?24:managementProfile===\\\"SCALP\\\"?12:16'));
assert.ok(coordinator.includes('maxHoldAdverseClose = !isScalpPosition && fixedAction.maxHoldReached === true'), "longer-horizon max-hold close remains distinct from short-term scalp expiry");
assert.ok(coordinator.includes('scalpTimeExit = isScalpPosition && fixedAction.maxHoldReached === true'), "short-term expiry requires continuation confirmation to extend");
assert.ok(coordinator.includes('maxHoldReviewAtMs: now + (isScalpPosition ? 15 : 60) * 60_000'), "only confirmed scalp continuation receives a shorter 15-minute extension");
assert.ok(coordinator.includes('nextPositionActionIntentId(db, baseSignalId)'));
assert.ok(paperPatch.includes('if(!reason&&now>=Number(t.expiresAtMs)){'));

assert.ok(paperPatch.includes("closed.filter(x=>x.reverseWatch)"), "paper manager must queue eligible reversal watches independently of strict reverse confirmation");
assert.ok(paperPatch.includes("request.lastCandidateAt = now; request.lastCandidateSide = candidate.side; request.lastCandidateStrategy = candidate.strategy"),"matching a reversal must not push nextAttemptAt into the future before the candidate is reviewed");
assert.ok(paperPatch.includes('source==="LIVE"'),"live reversal queue completion must wait for a live entry submission, not a paper fill");
assert.ok(paperPatch.includes('source!=="LIVE"'),"a live reversal request must not be marked complete by a paper fill");
assert.ok(paperPatch.includes("shouldQueuePaperReversalWatch"), "paper manager must use strategy-scoped reversal watch policy");
const liveAdapter=await readFile("src/leverup-adaptive-exits.js","utf8");
const liveCoordinator=await readFile("src/leverup-coordinator.js","utf8");
assert.ok(liveAdapter.includes('trailProfile = "DEFAULT"'));
assert.ok(liveCoordinator.includes("trailProfile: liveTrailProfile"));
assert.ok(liveCoordinator.includes("shouldQueueLiveReversalWatch"),"LeverUp live position exits must enqueue adaptive reversal watches through the shared queue policy");
assert.ok(liveCoordinator.includes('strategy: liveTrailProfile === "LIMIT_REACH"'),"live reversal queue records the strategy profile for isolated matching");
assert.ok(paperPatch.includes("strategy:t.strategy"),"paper reversal queue records the originating strategy for isolated matching");



assert.equal(resolveAdaptivePositionProfile({strategy:"1M_TREND_MOMENTUM_CONTINUATION"}),"SCALP");
assert.equal(resolveAdaptivePositionProfile({strategy:"1M_TREND_MOMENTUM_CONTINUATION",mode:"TREND_HOLD"}),"SCALP");
assert.equal(resolveAdaptivePositionProfile({strategy:"5M_TREND+1M_PULLBACK+RECLAIM",mode:"TREND_HOLD"}),"SCALP");
assert.equal(resolveAdaptivePositionProfile({strategy:"1H_TREND+5M_PULLBACK+RECLAIM",mode:"TREND_HOLD"}),"STRUCTURE");
assert.equal(resolveAdaptivePositionProfile({strategy:"5M_TREND+1M_PULLBACK+RECLAIM"}),"SCALP");
assert.equal(resolveAdaptivePositionProfile({strategy:"TREND_PULLBACK_ENTRY",timeframe:"5m"}),"SCALP");
assert.equal(resolveAdaptivePositionProfile({strategy:"1H_TREND+5M_PULLBACK+RECLAIM"}),"STRUCTURE",
  "the higher timeframe must take precedence over the lower-timeframe pullback leg");
assert.equal(resolveAdaptivePositionProfile({strategy:"MULTI_MARKET_LEVEL_SWEEP_RECLAIM"}),"STRUCTURE");
assert.equal(resolveAdaptivePositionProfile({strategy:"TREND_HOLD"}),"STRUCTURE");
assert.equal(resolveAdaptivePositionProfile({strategy:"LIMIT_REACH_RANGE_REVERSAL"}),"LIMIT_REACH");

const scalpLoss = evaluateAdaptiveMarketPosition({
  side:"LONG",entryPrice:100,currentPrice:99.8,stopPrice:97,targetPrice:0,trailProfile:"SCALP",
  state:{history:samples([100,99.98,99.95,99.92,99.89,99.86,99.83]),highWaterPrice:100},now:541_000,
});
assert.equal(scalpLoss.action,"CLOSE");
assert.equal(scalpLoss.reason,"SCALP_CONTINUATION_FAILED");

const scalpProfit = evaluateAdaptiveMarketPosition({
  side:"LONG",entryPrice:100,currentPrice:100.7,stopPrice:97,targetPrice:0,trailProfile:"SCALP",
  state:{history:samples([101,100.98,100.95,100.92,100.9,100.87,100.84]),highWaterPrice:101,peakFavourablePct:1},now:541_000,
});
assert.equal(scalpProfit.action,"CLOSE");
assert.equal(scalpProfit.reason,"SCALP_PROFIT_CAPTURE");

const scalpStillRunning = evaluateAdaptiveMarketPosition({
  side:"LONG",entryPrice:100,currentPrice:100.5,stopPrice:99.7,targetPrice:0,trailProfile:"SCALP",
  state:{history:samples([100,100.05,100.1,100.15,100.2,100.25,100.3]),highWaterPrice:100.5},now:541_000,
});
assert.notEqual(scalpStillRunning.action,"CLOSE",
  "a profitable short-term trade with healthy continuation evidence should remain open");

const limitReachNearTarget = evaluateAdaptiveMarketPosition({
  side:"LONG",entryPrice:100,currentPrice:100.8,stopPrice:99.5,targetPrice:101,trailProfile:"LIMIT_REACH",
  state:{history:samples([100,100.1,100.2,100.3,100.4,100.5,100.6]),highWaterPrice:100.8},now:541_000,
});
assert.notEqual(limitReachNearTarget.reason,"TREND_CONTINUATION_TARGET_EXTENSION",
  "Limit Reach must not move its predicted opposite-zone destination farther away");

const limitReachMidJourney = evaluateAdaptiveMarketPosition({
  side:"LONG",entryPrice:100,currentPrice:100.45,stopPrice:99.5,targetPrice:105,trailProfile:"LIMIT_REACH",
  state:{history:samples([100.2,100.25,100.3,100.35,100.4,100.42,100.44]),highWaterPrice:100.5,peakFavourablePct:0.5},now:541_000,
});
assert.notEqual(limitReachMidJourney.action,"CLOSE",
  "Limit Reach must tolerate ordinary mid-range movement before the target zone");

console.log("PASS: strategy-specific scalp, structural and Limit Reach exits plus existing lifecycle checks");
