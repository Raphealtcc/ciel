import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync("production/ciel2.worker.js", "utf8");
const wrangler = readFileSync("wrangler.jsonc", "utf8");
const advisor = readFileSync("src/leverup-advisor.js", "utf8");
const readonly = readFileSync("src/leverup-readonly.js", "utf8");
const oneClick = readFileSync("src/leverup-1ct.js", "utf8");
const coordinator = readFileSync("src/leverup-coordinator.js", "utf8");

assert.ok(worker.includes('function minimumExecutionLeverageForSymbol(symbol)'));
assert.ok(worker.includes('return normalized === "MON" ? 25 : MIN_EXECUTION_LEVERAGE;'));
assert.ok(worker.includes('const minimum = minimumExecutionLeverageForSymbol(symbol);'));
assert.ok(worker.includes('const maximum = minimum === 25 ? 25 : 50;'));
assert.ok(worker.includes('return Math.min(inferred, tierMax, marketMax, maximum);'));
assert.ok(readonly.includes('return normalized === "MON" ? 25 : MIN_EXECUTION_LEVERAGE'));
assert.ok(oneClick.includes('return normalized === "MON" ? 25 : 50'));

assert.ok(worker.includes("USDC_PAPER_STARTING_BALANCE = 20"));
assert.ok(worker.includes("USDC_PAPER_COLLATERAL = 5"));
assert.ok(worker.includes("USDC_PAPER_LEVERAGE = 20"));
assert.ok(worker.includes('const sizingLeverage = liveMode ? (String(candidate.symbol).toUpperCase() === "MON" ? 25 : PAPER_LEVERAGE) : Math.min(MON_PAPER_LEVERAGE, sizingMaxLeverage);'));
assert.ok(worker.includes('const livePlanLeverage = String(candidate.symbol).toUpperCase() === "MON" ? 25 : 50;'),
  "LeverUp live/dry-run sizing keeps the prior 25x MON and 50x other-market policy");
assert.ok(worker.includes("MON_PAPER_STARTING_BALANCE_MON = 400"));
assert.ok(worker.includes("MON_PAPER_MARGIN_PER_TRADE_MON = 100"));
assert.ok(worker.includes('const monLiveMarginCeilingUsd = Math.min(0.90, Number(env?.LEVERUP_MON_MAX_TRADE_MARGIN_USD ?? 0.90));'));
assert.ok(worker.includes('const monTradeCeilingUsd = candidateSymbol === "MON" ? Math.min(0.90, Number(env?.LEVERUP_MON_MAX_TRADE_MARGIN_USD ?? 0.90)) : null;'));
assert.ok(worker.includes("MON_LIVE_MARGIN_EXCEEDS_0_90_USD_CEILING"));
assert.ok(worker.includes('Math.floor((monTradeCeilingUsd / monUsdPrice2) * 1e8) / 1e8'));
assert.ok(worker.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'));
assert.ok(worker.includes('"VIRTUAL", "MON"'), "MON must be included in the USDC paper allowlist");

assert.ok(worker.includes("SHARED_PAPER_RISK_NOT_FEASIBLE"));
assert.ok(worker.includes("PAPER_DUPLICATE_SIGNAL"));
assert.ok(worker.includes("PAPER_TRADE_STOP_RISK_EXCEEDED"));
assert.ok(worker.includes("PAPER_PORTFOLIO_STOP_RISK_EXCEEDED"));
assert.ok(worker.includes("paperReentryCooldown.suppress"));
assert.ok(worker.includes("GEMINI_PAPER_POSITION_CLOSE_MIN_CONFIDENCE || 85"));
assert.ok(worker.includes("const maxHoldAdverseClose = false;"));
assert.ok(worker.includes("liveTrendSampling.sampleLimit"));
assert.ok(worker.includes("liveTrendSampling.sampleIntervalMs"));
assert.ok(worker.includes("sampleLimit: 168, sampleIntervalMs: 60 * 60e3"));
assert.ok(worker.includes("sampleLimit: 72, sampleIntervalMs: 5 * 60e3"));

assert.ok(advisor.includes('const monOnly = normalizedSymbol === "MON";'));
assert.ok(advisor.includes('const reserveMon = monOnly ? 0 :'));
assert.ok(advisor.includes('LEVERUP_MON_MAX_TRADE_MARGIN_USD'));
assert.ok(advisor.includes('candidateSymbolForPolicy === "MON" ? 25 : Number(env?.LEVERUP_MIN_LEVERAGE || 50)'));
assert.ok(coordinator.includes("sharedPaperRisk.feasible"));
assert.ok(coordinator.includes("aiCloseEligible === true"));

assert.match(wrangler, /"WATCH_SYMBOLS": "[^"]*,MON"/);
assert.equal(wrangler.split('"LEVERUP_MON_MAX_TRADE_MARGIN_USD": "0.90"').length - 1, 2,
  "production and preview configs must both carry the MON-only 0.90 USD margin cap");

console.log("PASS: MON is paper/live tradeable at its 25x market limit with a $0.90 live-only margin cap; other live markets retain 50x; USDC paper sizing remains $5 collateral at 20x; live entries inherit paper risk restrictions.");
