import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile("production/ciel2.worker.js", "utf8");
const live = await readFile("src/leverup-advisor.js", "utf8");
const readonly = await readFile("src/leverup-readonly.js", "utf8");
const oneClick = await readFile("src/leverup-1ct.js", "utf8");
const coordinator = await readFile("src/leverup-coordinator.js", "utf8");
const wrangler = await readFile("wrangler.jsonc", "utf8");

// Paper execution sizing remains the user's existing $5 collateral at 20x.
assert.ok(worker.includes("USDC_PAPER_COLLATERAL = 5;"));
assert.ok(worker.includes("USDC_PAPER_LEVERAGE = 20;"));
assert.ok(worker.includes("USDC_PAPER_STARTING_BALANCE = 20;"));
assert.ok(worker.includes("const minimumMargin = USDC_PAPER_COLLATERAL;"));
assert.ok(worker.includes("const margin = USDC_PAPER_COLLATERAL;"));
assert.ok(worker.includes("const selectedLeverage = USDC_PAPER_LEVERAGE;"));

// The live signal-selection path consumes the same USDC paper experience and
// the same paper review limits; this does not change paper account sizing.
assert.ok(worker.includes("const paperLedgerTrades = usdcPaperState?.trades;"));
assert.ok(worker.includes("buildAdaptiveLearningProfile(paperLedgerTrades || [], now, Number(usdcPaperState?.resetAtMs) || 0)"));
assert.ok(worker.includes("const leverage = USDC_PAPER_LEVERAGE;"));
assert.ok(worker.includes("const minimumMargin = USDC_PAPER_COLLATERAL;"));
assert.ok(worker.includes("const reviewSizingLimits = usdcPaperLimits;"));
assert.ok(worker.includes("openPaperSymbols.has(candidateSymbol) || usdcOpenPaperSymbols.has(candidateSymbol)"));
assert.ok(worker.includes("SHARED_USDC_PAPER_SIZE_UNAVAILABLE"));

// Paper stop-risk budgets are carried into live planning, but live sizing remains
// venue-specific and MON gets its explicitly separate collateral ceiling.
assert.ok(worker.includes("const sharedPaperRiskBudgetMon = usdcRiskBudgetMon;"));
assert.ok(worker.includes("const sharedPaperTradeRiskBudgetMon = usdcTradeRiskBudgetMon;"));
assert.ok(worker.includes("const sharedPaperPortfolioRiskBudgetMon = usdcPortfolioRiskBudgetMon;"));
assert.ok(worker.includes("LIVE_STOP_RISK_EXCEEDS_PAPER_RESTRICTIONS"));
assert.ok(worker.includes("MON_LIVE_MARGIN_EXCEEDS_0_90_USD_CEILING"));
assert.ok(live.includes('const monTradeCeilingUsd = symbol === "MON" ? Math.min(0.90, configuredMonCeilingUsd) : null;'));
assert.ok(live.includes("proposedStopRiskMon > Number(paperSizing.tradeRiskBudgetMon)"));
assert.ok(live.includes("Number(paperSizing.openRiskMon) + proposedStopRiskMon > Number(paperSizing.portfolioRiskBudgetMon)"));

// MON is tradeable at its supported 25x tier only. All other live markets retain
// the standard 50x execution floor, and exchange tier checks remain mandatory.
assert.ok(readonly.includes('return normalized === "MON" ? 25 : MIN_EXECUTION_LEVERAGE;'));
assert.ok(live.includes('const minimumLeverage = symbol === "MON" ? 25 : Number(env?.LEVERUP_MIN_LEVERAGE || 50);'));
assert.ok(live.includes("const inferredLeverage = symbol === \"MON\" ? 25 : 50;"));
assert.ok(oneClick.includes('preflightSymbol === "MON" ? 25 : 50'));
assert.ok(worker.includes('return normalized === "MON" ? 25 : MIN_EXECUTION_LEVERAGE;'));
assert.ok(worker.includes('const inferredLeverage = isMonLiveMarket ? 25 : 50;'));
assert.ok(worker.includes('const requiredLeverage = normalizedPreflightSymbol === "MON" ? 25 : 50;'));
assert.ok(worker.includes('if (Number.isFinite(lev)') || worker.includes("lev < 25"));
assert.ok(worker.includes('if (Number(leverage) === 25) return 0.86;'));

// MON is in the actual paper entry allowlist, the watchlist, the 1m/5m feeds,
// the trend entry set, and the Limit Reach core universe.
assert.ok(worker.includes('"VIRTUAL", "MON"].includes(String(params?.symbol'));
assert.ok(worker.includes('"BTC", "ETH", "SOL", "MON", "BNB"'));
assert.ok(worker.includes('new Set(["BTC", "ETH", "SOL", "MON", "BNB"'));
assert.ok(worker.includes('"MON", "BNB", "HYPE"'));
assert.ok(wrangler.includes('"WATCH_SYMBOLS": "BTC,ETH,SOL,MON,'));
assert.ok((wrangler.match(/"LEVERUP_MON_MAX_TRADE_MARGIN_USD": "0.90"/g) || []).length >= 2);

// Live exit management uses the strategy-specific cadence, same range context,
// broad-market veto, hard-stop priority and adverse-evidence AI close gate.
assert.ok(worker.includes("const adaptiveCadence = liveTrailProfile === \"LIMIT_REACH\""));
assert.ok(worker.includes("getSharedRangeContext(env, positionSymbol, now, currentPrice)"));
assert.ok(worker.includes("evaluateBroadMarketPositionBias({"));
assert.ok(worker.includes("const aiCloseEligible = !deterministicExitAlreadyTriggered"));
assert.ok(worker.includes("GEMINI_PAPER_POSITION_CLOSE_MIN_CONFIDENCE || 85"));
assert.ok(coordinator.includes("const aiCloseEligible = !deterministicExitAlreadyTriggered"));
assert.ok(coordinator.includes("getSharedRangeContext"));
assert.ok(coordinator.includes("evaluateBroadMarketPositionBias"));
assert.ok(coordinator.includes("aiCloseEligible"));

assert.ok(wrangler.includes('"LEVERUP_LIVE_TRADING": "false"'));
assert.ok(wrangler.includes('"LEVERUP_KILL_SWITCH": "true"'));
console.log("PASS: shared paper signal/risk restrictions, separate sizing, MON 25x/$0.90 exception, candle universe, and live safety-off configuration.");
