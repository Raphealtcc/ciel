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
assert.ok(worker.includes("paperMarginLimits(sizingMinimumMargin, paperCash, paperStartingBalance, sizingLeverage, candidate.stopPct, openPaperRiskMon, candidate.strategy)"));
const paperStart = worker.indexOf("let paperResult = null;");
assert.ok(paperStart >= 0);
const paperEnd = worker.indexOf("const paperLine", paperStart);
assert.ok(paperEnd > paperStart);
const paperBlock = worker.slice(paperStart, paperEnd);
assert.ok(paperBlock.includes("if (paperTradingEnabled && sizingLimits.feasible)"), "paper entries depend only on paper sizing and its own switch");
assert.ok(!paperBlock.includes("venueMinimumMarginMon"));
assert.ok(!paperBlock.includes("sharedVenueSizingEligible"));
assert.ok(!paperBlock.includes("leverUpPlan"));
assert.ok(!isolation.includes("sharedVenueSizingEligible"));
assert.ok(!isolation.includes("venueMinimumMarginMon"));

assert.ok(!integration.includes("const paperSizing ="));
assert.ok(!integration.includes("paperSizing"));
assert.ok(integration.includes("prepareLeverUpAdvisorPlan({ env, candidate, reviewed, signalId: id, now })"));
assert.ok(!integration.includes("liveEntrySubmittedThisCycle"));
assert.ok(!adaptive.includes("liveEntrySubmittedThisCycle"));

assert.ok(!live.includes("paperSizing"));
assert.ok(live.includes('if (!liveMode) return result("DISABLED"'));
assert.ok(live.includes("leverUpUsdLimitsToMon({ env, monUsdPrice })"));
assert.ok(live.includes("dependencies.executeEntry || executeLeverUpEntry"));
assert.ok(!coordinator.includes("paperSizing"));
const entryExecution = coordinator.slice(coordinator.indexOf("export async function executeLeverUpEntry("), coordinator.indexOf("export async function reconcileLeverUpIntent"));
assert.ok(entryExecution.includes("LEVERUP_MAX_TRADE_MARGIN_MON"));
assert.ok(entryExecution.includes("LEVERUP_MAX_AGGREGATE_STOP_RISK_MON"));
assert.ok(entryExecution.includes("REAL_COLLATERAL_DOES_NOT_COVER_MARGIN_AND_FEES"));
assert.ok(entryExecution.includes("LEVERUP_ACCOUNT_SNAPSHOT_STALE"));

const liveManager = coordinator.slice(coordinator.indexOf("export async function runLeverUpPositionManager("));
assert.ok(liveManager.includes("sampleLimit: isLimitReachPosition ? 24 : 16, sampleIntervalMs: 45_000"));
assert.ok(liveManager.includes("liquidityImbalance"));
assert.ok(liveManager.includes('liveTrailProfile !== "LIMIT_REACH" && fixedAction.maxHoldReached === true'));

const claim = coordinator.slice(coordinator.indexOf("async function claimIntent("), coordinator.indexOf("function decodeLeverUpIntentFailureReason"));
assert.ok(!claim.includes("activeCount"));
assert.ok(!claim.includes("MAX_CONCURRENT_POSITIONS_REACHED"));

console.log("PASS: paper entries are paper-only; LeverUp live preflight and execution use independent live configuration and venue/account checks.");
