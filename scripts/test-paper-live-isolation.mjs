import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("reconstructed/patched-worker.js", "utf8");
const live = await readFile("src/leverup-advisor.js", "utf8");
const coordinator = await readFile("src/leverup-coordinator.js", "utf8");
const adaptive = await readFile("scripts/apply-adaptive-market-fix.mjs", "utf8");
const integration = await readFile("scripts/apply-leverup-integration.mjs", "utf8");
const isolation = await readFile("scripts/apply-paper-live-isolation.mjs", "utf8");

assert.ok(worker.includes('const paperOverride = await readTradingControl(env, "ciel:control:paper-enabled", null);'));
assert.ok(worker.includes('const paperTradingEnabled = String(paperOverride ?? env?.PAPER_TRADING_ENABLED ?? "false").toLowerCase() === "true";'));
assert.ok(worker.includes("paperTradeRiskLimitPct(strategy)"));
assert.ok(worker.includes('String(strategy || "").toUpperCase() === "5M_TREND+1M_PULLBACK+RECLAIM" ? 7.5 : 5'));
assert.ok(worker.includes("paperMarginLimits(sizingMinimumMargin, paperCash, paperStartingBalance, sizingLeverage, candidate.stopPct, openPaperRiskMon, candidate.strategy)"));
assert.ok(worker.includes("remaining portfolio allowance is"));
assert.ok(isolation.includes("const selectedPaperMargin = sizingLimits.feasible ?"));
assert.ok(!isolation.includes("const selectedPaperMargin = paperTradingEnabled && sizingLimits.feasible"));
assert.ok(worker.includes("if (paperTradingEnabled && sizingLimits.feasible)"), "paper entries use the paper engine eligibility check only");
const paperStart = worker.indexOf("let paperResult = null;");
const paperEnd = worker.indexOf("const paperLine", paperStart);
assert.ok(paperStart >= 0 && paperEnd > paperStart);
const paperEntryBlock = worker.slice(paperStart, paperEnd);
assert.ok(!paperEntryBlock.includes("sharedVenueSizingEligible"));
assert.ok(!paperEntryBlock.includes("venueMinimumMarginMon"));
assert.ok(worker.includes("paper_trading_enabled: paperTradingEnabled"));
assert.ok(worker.includes("PAPER TRADING PAUSED"));

assert.ok(integration.includes("const paperSizing = { ...sizingLimits"));
assert.ok(integration.includes("selectedMarginMon: selectedPaperMargin"));
assert.ok(integration.includes("openRiskMon: openPaperRiskMon"));
assert.ok(integration.includes("prepareLeverUpAdvisorPlan({ env, candidate, reviewed, paperSizing, signalId: id, now })"));
assert.ok(!integration.includes("liveEntrySubmittedThisCycle"), "no live-only one-entry-per-scan cap");
assert.ok(!adaptive.includes("liveEntrySubmittedThisCycle"), "the live-only one-entry-per-scan cap must be removed");

assert.ok(live.includes("paperSizing.selectedMarginMon"));
assert.ok(live.includes("paperSizing.leverage"));
assert.ok(live.includes("const desiredMarginMon = Number(paperSizing.selectedMarginMon)"));
assert.ok(live.includes("const maxTradeMarginMon = Number(paperSizing.maxMarginMon)"));
assert.ok(live.includes("const samePaperSymbolAlreadyOpen = paperSizing.sameSymbolAlreadyOpen === true"));

assert.ok(!live.includes("reviewed?.liveMarginMon"), "live must not use a separate AI margin");
assert.ok(!live.includes('reviewed?.verdict !== "APPROVE" || technicalOnly'), "live must not add a second approval veto");
assert.ok(!live.includes("BLOCKED_MAX_CONCURRENT_POSITIONS"), "live must not add a global position-count cap absent from paper");

const entryExecution = coordinator.slice(coordinator.indexOf("export async function executeLeverUpEntry("), coordinator.indexOf("export async function reconcileLeverUpIntent"));
assert.ok(entryExecution.includes("paperSizing?.riskBudgetMon"));
assert.ok(entryExecution.includes("paperSizing?.tradeRiskBudgetMon"));
assert.ok(entryExecution.includes("paperSizing?.portfolioRiskBudgetMon"));
const liveManager = coordinator.slice(coordinator.indexOf("export async function runLeverUpPositionManager("));
assert.ok(liveManager.includes("liveSampling.sampleLimit"), "live manager must use the saved strategy's sample limit");
assert.ok(liveManager.includes("liveSampling.sampleIntervalMs"), "live manager must use the saved strategy's sample interval");
assert.ok(!liveManager.includes("isScalpPosition") && !liveManager.includes("isLimitReachPosition"), "live manager has no short-term or Limit Reach-specific exit path");
assert.ok(liveManager.includes("liquidityImbalance"), "live adaptive exit must use paper-equivalent fresh-book imbalance");
assert.ok(liveManager.includes('const maxHoldAdverseClose = liveTrailProfile !== "STRUCTURE" && fixedAction.maxHoldReached === true'),
  "structural trend expiry is a thesis review checkpoint rather than an automatic adverse close");
assert.ok(!liveManager.includes("scalpTimeExit"), "short-term positions do not use the specialized early time-exit path");
assert.ok(liveManager.includes('maxHoldReviewAtMs: now + 60 * 60_000'), "all strategies use the general one-hour review extension");
assert.ok(!liveManager.includes('liveTrailProfile !== "LIMIT_REACH" && fixedAction.maxHoldReached === true'), "Limit Reach must not have a separate live max-hold exclusion");

assert.ok(!entryExecution.includes("evaluateLeverUpPortfolioRisk("));
assert.ok(!entryExecution.includes("maxConcurrentPositions"));
assert.ok(!entryExecution.includes("dailyRealizedLossMon"));
assert.ok(!entryExecution.includes("rollingDrawdownMon"));
const claim = coordinator.slice(coordinator.indexOf("async function claimIntent("), coordinator.indexOf("function decodeLeverUpIntentFailureReason"));
assert.ok(!claim.includes("activeCount"));
assert.ok(!claim.includes("MAX_CONCURRENT_POSITIONS_REACHED"));

assert.ok(worker.includes("compactCielSetupMessage(position, candidate, reviewed, monUsdPrice, forecast, leverUpPlan)"));
assert.ok(worker.includes("formatLeverUpAdvisorLine(leverUpPlan)"));
console.log("PASS: paper/live share eligibility, selected margin, leverage, per-trade stop-risk and aggregate stop-risk; actual paper ledger remains separately switched.");
