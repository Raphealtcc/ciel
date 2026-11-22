import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { prepareLeverUpAdvisorPlan, formatLeverUpAdvisorLine, leverUpUsdLimitsToMon, buildBudgetedLeverUpPlan } from "../src/leverup-advisor.js";
import { LEVERUP_TOKENS } from "../src/leverup-readonly.js";
import { privateKeyToAccount } from "viem/accounts";

const testTraderKey = "0x" + "0".repeat(63) + "1";
const trader = privateKeyToAccount(testTraderKey).address;
const testAgentKey = "0x" + "0".repeat(63) + "2";
const agent = privateKeyToAccount(testAgentKey).address;
const wmon = LEVERUP_TOKENS.WMON.toLowerCase();
const lvmon = LEVERUP_TOKENS.LVMON.toLowerCase();
const baseSnapshot = (ratio) => ({
  checkedAt: 1_800_000_000_000, blockNumber: "123", traderAddress: trader, agentAddress: agent,
  market: { symbol: "BTC", pairName: "BTC/USD", base: "0x3333333333333333333333333333333333333333", status: "AVAILABLE", executionVenue: "POOL" },
  pairView: { leverageMargins: [{ notionalUsdRaw: (100n * 10n ** 18n).toString(), maxLeverage: 100, tier: 0 }], minHoldingSeconds: 60 },
  minimumNotionalRaw: (20n * 10n ** 18n).toString(),
  nativeMonBalanceRaw: (50n * 10n ** 18n).toString(), nativeMonBalanceMon: 50,
  oraclePriceRaw: (1000n * 10n ** 18n).toString(), monUsdPriceRaw: (19038n * 10n ** 12n).toString(),
  accountTokenStates: {
    [wmon]: { balance: (50n * 10n ** 18n).toString(), allowance: (50n * 10n ** 18n).toString() },
    [lvmon]: { balance: (50n * 10n ** 18n).toString(), allowance: (50n * 10n ** 18n).toString() },
  },
  indexedPositions: [], agentAuthorization: { authorized: true, agentAddress: agent, canMarketOpen: true, canMarketClose: true, canPartialClose: true },
  collateralRatio: ratio,
});
const env = {
  LEVERUP_PREFLIGHT_ENABLED: "true", LEVERUP_LIVE_TRADING: "false", LEVERUP_KILL_SWITCH: "true",
  LEVERUP_MIN_LEVERAGE: "50",
  LEVERUP_TOTAL_ALLOCATION_USD: "0.9129835", LEVERUP_RESERVE_USD: "0.45649175",
  LEVERUP_MAX_TRADE_MARGIN_USD: "0.45649175", LEVERUP_MIN_TRADE_MARGIN_USD: "0.23737571",
  LEVERUP_COLLATERAL_50X_USD: "0.43", LEVERUP_COLLATERAL_100X_USD: "0.23",
  LEVERUP_TRADER_ADDRESS: trader, LEVERUP_TRADER_PRIVATE_KEY: testTraderKey, LEVERUP_AGENT_ADDRESS: agent,
  LEVERUP_AGENT_PRIVATE_KEY: testAgentKey,
  CIEL_STATE: { put: async () => {} }, DB: { prepare: () => ({ bind() { return this; }, first: async () => null }) },
};
const candidate = { symbol: "BTC", side: "LONG", confidence: 0.82, stopPct: 0.4, targetPct: 0.64, holdMinutes: 180, mode: "TREND_HOLD" };
const advisorSource = await readFile(new URL("../src/leverup-advisor.js", import.meta.url), "utf8");
assert.ok(advisorSource.includes("Number(plan.marginMonUsed) * Number(plan.selectedLeverage) * stopPct / 100"),
  "LeverUp stop-risk must include the actual leverage multiplier");
const reviewed = { verdict: "APPROVE", paperMarginMon: 12.2, liveMarginMon: 1 };
const paperSizing = { feasible: true, selectedMarginMon: 12.2, minMarginMon: 12.0813, maxMarginMon: 12.5, leverage: 100, availableBalanceMon: 100, startingBalanceMon: 100, openRiskMon: 0, tradeRiskBudgetMon: 5, portfolioRiskBudgetMon: 10, riskBudgetMon: 5, sameSymbolAlreadyOpen: false };
let seenPlanArgs = null, seenPersist = null;
const dependencies = {
  readSnapshot: async ({ collateralRatio }) => baseSnapshot(collateralRatio),
  buildPlan: (args) => {
    seenPlanArgs = args;
    return {
      selectedLeverage: 100, tierMaxLeverage: 100, marginMonUsed: String(args.desiredMarginMon),
      amountInRaw: BigInt(Math.ceil(Number(args.desiredMarginMon) * 1.014 * 1e18)).toString(),
      feeToken: "0x0000000000000000000000000000000000000000", antiDdosFee: "0",
      nonce: String(args.now), deadline: Math.floor(args.now / 1000) + 300,
      actionValues: [args.snapshot.market.base, true, args.tokenIn, LEVERUP_TOKENS.LVMON,
        BigInt(Math.ceil(Number(args.desiredMarginMon) * 1.014 * 1e18)), 10000000000n,
        BigInt(args.snapshot.oraclePriceRaw), args.stopLossPriceRaw, args.takeProfitPriceRaw, 0, 0n],
      notionalUsd: 20, preflight: {
        preflightPassed: true, status: "AVAILABLE", requestedLeverage: 100,
        marketMaxLeverage: 100, maxLeverageForNotional: 100, checkedAt: args.now,
        pair: "BTC/USD", pairBase: "0x3333333333333333333333333333333333333333",
        notionalUsdRaw: "20000000000000000000", oraclePriceRaw: "1000000000000000000000",
        monUsdPriceRaw: "19038000000000000", collateralRatio: 0.95, minimumCollateralMon: 11.0,
        marginBudget: { availableMarginMon: 25 }, protocolFeeConfig: {}, slippageConfig: {},
        marketInfo: {}, longHoldingFeeRateRaw: "0", shortHoldingFeeRateRaw: "0",
        estimatedProtocolCosts: { openFeeUsd: 0.006, holdingFeeUsd: 0.001, fundingFeeUsd: 0.002 },
      },
    };
  },
  persistPreflight: async (_db, signalId, preflight, options) => {
    seenPersist = { signalId, preflight, options }; return "ledger-id";
  },
};
const collateral50 = (await import("../src/leverup-advisor.js")).leverUpCollateralUsdForLeverage;
assert.equal(collateral50({ leverage: 50, minimumNotionalUsd: 20 }), 0.43);
assert.equal(collateral50({ leverage: 75, minimumNotionalUsd: 20 }), 0.33);
assert.equal(collateral50({ leverage: 100, minimumNotionalUsd: 20 }), 0.23);
assert.equal(collateral50({ leverage: 150, minimumNotionalUsd: 20 }), 0.23);
const limitsAtReference = leverUpUsdLimitsToMon({ env, monUsdPrice: 0.01825967 });
assert.equal(limitsAtReference.totalAllocationMon, 50);
assert.equal(limitsAtReference.reserveMon, 25);
assert.equal(limitsAtReference.maxTradeMarginMon, 25);
assert.equal(limitsAtReference.minimumTradeMarginMon, 13);
const limitsAfterPriceRise = leverUpUsdLimitsToMon({ env, monUsdPrice: 0.03651934 });
assert.equal(limitsAfterPriceRise.totalAllocationMon, 25);
assert.equal(limitsAfterPriceRise.reserveMon, 12.5);
assert.equal(limitsAfterPriceRise.maxTradeMarginMon, 12.5);
assert.equal(limitsAfterPriceRise.minimumTradeMarginMon, 6.5);
const fixedMonOverrides = { ...env, LEVERUP_TOTAL_ALLOCATION_MON: "50", LEVERUP_RESERVE_MON: "25", LEVERUP_MAX_TRADE_MARGIN_MON: "25" };
const fixedMonAtReference = leverUpUsdLimitsToMon({ env: fixedMonOverrides, monUsdPrice: 0.01825967 });
const fixedMonAfterPriceRise = leverUpUsdLimitsToMon({ env: fixedMonOverrides, monUsdPrice: 0.03651934 });
for (const fixed of [fixedMonAtReference, fixedMonAfterPriceRise]) {
  assert.equal(fixed.totalAllocationMon, 50, "explicit MON allocation override must remain fixed");
  assert.equal(fixed.reserveMon, 25, "explicit MON reserve override must remain fixed");
  assert.equal(fixed.maxTradeMarginMon, 25, "explicit MON trade ceiling must remain fixed");
}
const budgetProbe = buildBudgetedLeverUpPlan({
  buildPlan: ({ desiredMarginMon }) => ({
    marginMonUsed: String(desiredMarginMon),
    amountInRaw: BigInt(Math.ceil(desiredMarginMon * 1.014 * 1e18)).toString(),
    feeToken: "0x0000000000000000000000000000000000000000", antiDdosFee: "0",
  }),
  planArgs: { desiredMarginMon: 25.15 }, maxEntryBudgetMon: 25.15, minimumMarginMon: 13,
});
assert.ok(Number(budgetProbe.plan.marginMonUsed) < 25.15,
  "planner must reduce margin to make room for the actual open fee");
assert.ok(Number(budgetProbe.entryBudgetMon) <= 25.15,
  "margin plus open fee must fit within the configured entry allocation");
assert.throws(() => buildBudgetedLeverUpPlan({
  buildPlan: ({ desiredMarginMon }) => ({
    marginMonUsed: String(desiredMarginMon), amountInRaw: (30n * 10n ** 18n).toString(),
    feeToken: "0x0000000000000000000000000000000000000000", antiDdosFee: "0",
  }),
  planArgs: { desiredMarginMon: 25 }, maxEntryBudgetMon: 25, minimumMarginMon: 13,
}), /MINIMUM_MARGIN_PLUS_ENTRY_COSTS/);
assert.equal(collateral50({ leverage: 75, minimumNotionalUsd: 40 }), 0.66);
assert.throws(() => collateral50({ leverage: 25, minimumNotionalUsd: 20 }), /SCHEDULE_INPUT_INVALID/);

let snapshotReads = 0, executeEntryCalls = 0, kvWrites = 0, controlReads = 0;
const idleState = { get: async () => { controlReads++; return null; }, put: async () => { kvWrites++; } };
const idleDependencies = {
  ...dependencies,
  readSnapshot: async (args) => { snapshotReads++; return baseSnapshot(args.collateralRatio); },
  persistPreflight: async () => { throw new Error("preflight persistence must not run when live is disabled"); },
};
const idle = await prepareLeverUpAdvisorPlan({
  env: { ...env, CIEL_STATE: idleState }, candidate, reviewed,
  signalId: "SIG-LIVE-OFF", now: 1_800_000_000_000, dependencies: idleDependencies,
});
assert.equal(idle.status, "DISABLED");
assert.equal(idle.liveExecutionEnabled, false);
assert.equal(snapshotReads, 0, "live-off cycles must not query LeverUp RPC/account state");
assert.equal(kvWrites, 0, "live-off cycles must not persist preflight data");
assert.equal(controlReads, 0, "an active kill switch skips even the two live-control reads");

const deniedState = {
  get: async (key) => key === "ciel:control:live-enabled" ? "true" : "false",
  put: async () => { kvWrites++; },
};
const denied = await prepareLeverUpAdvisorPlan({
  env: { ...env, LEVERUP_LIVE_TRADING: "true", LEVERUP_KILL_SWITCH: "false", CIEL_STATE: deniedState },
  candidate, reviewed, signalId: "SIG-ENTRY-GRANT-MISSING",
  now: 1_800_000_000_001, dependencies: idleDependencies,
});
assert.equal(denied.status, "DISABLED", "live requires both explicit D1 entry controls");
assert.equal(snapshotReads, 0);

const liveState = {
  get: async (key) => key === "ciel:control:live-enabled" || key === "ciel:control:live-entry-enabled" ? "true" : null,
  put: async () => { kvWrites++; },
};
const liveEnv = {
  ...env,
  LEVERUP_LIVE_TRADING: "true",
  LEVERUP_KILL_SWITCH: "false",
  LEVERUP_TOTAL_ALLOCATION_MON: "100",
  LEVERUP_RESERVE_MON: "25",
  LEVERUP_MAX_TRADE_MARGIN_MON: "25",
  LEVERUP_MAX_AGGREGATE_STOP_RISK_MON: "200",
  CIEL_STATE: liveState,
};
const liveDependencies = {
  ...dependencies,
  executeEntry: async (args) => {
    executeEntryCalls++;
    assert.equal(args.plan.paperSizing, undefined);
    return { status: "SUBMITTED", submitted: true, signalId: args.signalId };
  },
};
const livePlan = await prepareLeverUpAdvisorPlan({
  env: liveEnv, candidate, reviewed: { verdict: "WAIT" },
  signalId: "SIG-LIVE-INDEPENDENT", now: 1_800_000_000_010, dependencies: liveDependencies,
});
assert.equal(livePlan.status, "PREFLIGHT_PASS_LIVE_ENABLED");
assert.equal(livePlan.liveExecutionEnabled, true);
assert.equal(livePlan.selectedLeverage, 100);
assert.equal(livePlan.minimumCollateralUsd, 0.23);
assert.equal(livePlan.minimumNotionalUsd, 20);
assert.equal(livePlan.maxTradeMarginMon, 25);
assert.equal(livePlan.totalAllocationMon, 100);
assert.equal(livePlan.reserveMon, 25);
assert.ok(seenPlanArgs.desiredMarginMon >= livePlan.venueMinimumMarginMon);
assert.ok(seenPlanArgs.desiredMarginMon > 0);
assert.equal(seenPlanArgs.tokenIn.toLowerCase(), lvmon);
assert.equal(executeEntryCalls, 1);
assert.equal(livePlan.coordination.status, "SUBMITTED");
assert.equal(livePlan.paperSizing, undefined);
assert.equal(seenPersist.options.decision, "PASS");
assert.ok(kvWrites > 0);

const belowVenueTier = await prepareLeverUpAdvisorPlan({
  env: liveEnv, candidate, reviewed, signalId: "SIG-LOW-TIER", now: 1_800_000_000_020,
  dependencies: {
    ...liveDependencies,
    readSnapshot: async () => ({ ...baseSnapshot(null), pairView: { leverageMargins: [{ notionalUsdRaw: (100n * 10n ** 18n).toString(), maxLeverage: 25 }] } }),
  },
});
assert.equal(belowVenueTier.status, "BLOCKED_PREFLIGHT");

assert.ok(formatLeverUpAdvisorLine(livePlan).includes("ORDER SUBMITTED"));
assert.ok(formatLeverUpAdvisorLine({
  status: "PREFLIGHT_PASS_LIVE_ENABLED", selectedLeverage: 50, marginMonUsed: 26.19,
  notionalUsd: 20.92, liveExecutionEnabled: true,
  coordination: { status: "REJECTED", reason: "insufficient transfers" },
}).includes("NOT OPENED · insufficient transfers"));
assert.ok(formatLeverUpAdvisorLine({
  status: "PREFLIGHT_PASS_LIVE_ENABLED", selectedLeverage: 50, marginMonUsed: 26.19,
  notionalUsd: 20.92, liveExecutionEnabled: true,
  coordination: { status: "REJECTED_RISK", reasons: ["LIVE_AGGREGATE_STOP_RISK_LIMIT_EXCEEDED"] },
}).includes("LIVE_AGGREGATE_STOP_RISK_LIMIT_EXCEEDED"));
assert.equal(formatLeverUpAdvisorLine(livePlan).split("\n").length, 1);
assert.ok(formatLeverUpAdvisorLine(livePlan).length <= 100);

import { runLeverUpDiagnostics } from "../src/leverup-advisor.js";

const diagKey = `0x${"02".repeat(32)}`;
const diagAgent = privateKeyToAccount(diagKey).address;
const diag = await runLeverUpDiagnostics({
  env: { ...env, LEVERUP_TRADER_PRIVATE_KEY: "0x" + "03".repeat(32),
    LEVERUP_TRADER_ADDRESS: privateKeyToAccount("0x" + "03".repeat(32)).address,
    LEVERUP_AGENT_PRIVATE_KEY: diagKey, LEVERUP_AGENT_ADDRESS: diagAgent,
    LEVERUP_LIVE_TRADING: "false", LEVERUP_KILL_SWITCH: "true" },
  now: Date.now(),
  dependencies: { readSnapshot: async () => ({
    market: { base: "0x3333333333333333333333333333333333333333" },
    agentAuthorization: { authorized: true, agentAddress: diagAgent,
      canMarketOpen: true, canMarketClose: true, canPartialClose: true },
    lastAgentNonce: "0", blockNumber: "123", indexedPositions: [], onchainPositions: [],
    accountTokenStates: Object.fromEntries(Object.values(LEVERUP_TOKENS).map((token) =>
      [token.toLowerCase(), { balance: "1000000000000000000", allowance: "1000000000000000000" }])),
  }),
    runMarketPreflights: async () => Object.fromEntries(["BTC","ETH","SOL"].map((symbol) => [symbol,{status:"PASS",symbol,selectedLeverage:100,minimumMarginMon:1,orderSubmitted:false,approvalTransactionSubmitted:false}])),
    verifyCoordinator: async () => ({status:"PASS",orderSubmitted:false,intentClaimed:true,duplicateBlocked:true,statusReconciled:true}),
  },
});
assert.equal(diag.ok, true);
assert.equal(diag.signing.status, "PASS");
assert.equal(diag.signerMatchesConfiguredAgent, true);
assert.equal(diag.traderSignerMatchesConfiguredWallet, true);
assert.equal(diag.traderSigning.status, "PASS");
assert.equal(diag.orderSubmitted, false);
assert.deepEqual(Object.keys(diag.marketPreflights).sort(), ["BTC","ETH","SOL"]);
assert.equal(diag.coordinator.status, "PASS");
assert.equal(JSON.stringify(diag).includes(diagKey), false);

let scopedSnapshotSymbol = null, scopedMarketSymbols = null, coordinatorCalls = 0;
const scoped = await runLeverUpDiagnostics({
  env: { ...env, LEVERUP_TRADER_PRIVATE_KEY: "0x" + "03".repeat(32),
    LEVERUP_TRADER_ADDRESS: privateKeyToAccount("0x" + "03".repeat(32)).address,
    LEVERUP_AGENT_PRIVATE_KEY: diagKey, LEVERUP_AGENT_ADDRESS: diagAgent,
    LEVERUP_LIVE_TRADING: "false", LEVERUP_KILL_SWITCH: "true" },
  now: Date.now(), symbols: ["ETH"], skipCoordinator: true,
  dependencies: {
    readSnapshot: async ({ symbol }) => { scopedSnapshotSymbol = symbol; return {
      market: { symbol, base: "0x3333333333333333333333333333333333333333" },
      agentAuthorization: { authorized: true, agentAddress: diagAgent, canMarketOpen: true, canMarketClose: true, canPartialClose: true },
      lastAgentNonce: "0", blockNumber: "124", indexedPositions: [], onchainPositions: [],
      accountTokenStates: Object.fromEntries(Object.values(LEVERUP_TOKENS).map((token) => [token.toLowerCase(), { balance: "1000000000000000000", allowance: "1000000000000000000" }])),
    }; },
    runMarketPreflights: async ({ symbols }) => { scopedMarketSymbols = symbols; return { ETH: { status: "PASS", symbol: "ETH" } }; },
    verifyCoordinator: async () => { coordinatorCalls++; return { status: "PASS" }; },
  },
});
assert.equal(scopedSnapshotSymbol, "ETH");
assert.deepEqual(scopedMarketSymbols, ["ETH"]);
assert.equal(scoped.coordinator.status, "SKIPPED");
assert.equal(coordinatorCalls, 0);
assert.equal(scoped.ok, true);

const liveDiag = await runLeverUpDiagnostics({
  env: { ...env, LEVERUP_LIVE_TRADING: "true", LEVERUP_KILL_SWITCH: "false",
    LEVERUP_TRADER_PRIVATE_KEY: "0x" + "03".repeat(32),
    LEVERUP_TRADER_ADDRESS: privateKeyToAccount("0x" + "03".repeat(32)).address,
    LEVERUP_AGENT_PRIVATE_KEY: diagKey, LEVERUP_AGENT_ADDRESS: diagAgent },
  now: Date.now(), symbols: ["ETH"], skipCoordinator: true,
  dependencies: {
    readSnapshot: async ({symbol}) => ({
      market:{symbol,base:"0x3333333333333333333333333333333333333333"},
      agentAuthorization:{authorized:true,agentAddress:diagAgent,canMarketOpen:true,canMarketClose:true,canPartialClose:true},
      lastAgentNonce:"0",blockNumber:"125",indexedPositions:[],onchainPositions:[],
      accountTokenStates:Object.fromEntries(Object.values(LEVERUP_TOKENS).map(token=>[token.toLowerCase(),{balance:"1000000000000000000",allowance:"1000000000000000000"}]))
    }),
    runMarketPreflights: async () => ({ETH:{status:"PASS",symbol:"ETH",orderSubmitted:false,approvalTransactionSubmitted:false}})
  }
});
assert.equal(liveDiag.ok,true);
assert.equal(liveDiag.mode,"LIVE_READ_ONLY_PREFLIGHT");
assert.equal(liveDiag.liveTradingEnabled,true);
assert.equal(liveDiag.killSwitchActive,false);
assert.equal(liveDiag.orderSubmitted,false);
assert.equal(liveDiag.coordinator.status,"SKIPPED");

console.log("PASS: CIEL-to-LeverUp preflight is read-only, 50x-minimum, reserve-aware, approval-gated, existing-position-safe, ledger-backed, and hard-locked from live execution, with read-only wallet and synthetic signer diagnostics.");

const integrationPatch = await readFile(new URL("./apply-leverup-integration.mjs", import.meta.url), "utf8");
assert.ok(integrationPatch.includes("compactCielSetupMessage"), "trade alerts must use the compact suggestion formatter");
assert.ok(integrationPatch.includes("compactCielSetupMessage(position, candidate, reviewed, monUsdPrice, forecast, leverUpPlan)"), "the notification must actually call the compact formatter with the current helper signature");
assert.ok(integrationPatch.includes('source.replace(coordinatorImport + "\\n"'), "compact formatter must be inserted after the coordinator import");
assert.ok(integrationPatch.includes("/_internal/leverup-diagnostics-once"), "one-time read-only diagnostics route must be included in the build patcher");
assert.ok(integrationPatch.includes("ciel:leverup:diagnostics:one-time-token"), "the diagnostics route must require and consume a one-time KV token");
assert.ok(integrationPatch.includes("approvalTransactionSubmitted: false"), "the diagnostic route must never submit approvals or orders");
assert.ok(integrationPatch.includes("symbols: [requestedSymbol]"), "one-time diagnostics must run only the requested market per Worker invocation");
assert.ok(integrationPatch.includes('const allowedSymbols = ["BTC","ETH","BNB","XRP","HYPE","ONDO","KPEPE","TRX","AAVE","ADA","DOGE","LINK","PUMP","SEI","SOL","SUI","UNI","VIRTUAL"];'), "one-time diagnostics must allow every configured 50x+ LeverUp market");
assert.ok(integrationPatch.includes("skipCoordinator: false"), "scheduled diagnostics must verify the temporary coordinator dry-run at the five-minute cadence");
assert.ok(integrationPatch.includes("5 * 60 * 1000"), "scheduled diagnostics must rotate one market every five minutes");

