import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync("production/ciel2.worker.js", "utf8");
const wrangler = readFileSync("wrangler.jsonc", "utf8");
const advisor = readFileSync("src/leverup-advisor.js", "utf8");
const readonly = readFileSync("src/leverup-readonly.js", "utf8");
const oneClick = readFileSync("src/leverup-1ct.js", "utf8");

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error("Function not found: " + name);
  let end = source.indexOf(`\n__name(${name},`, start);
  if (end < 0) {
    const candidates = [
      source.indexOf("\nfunction ", start + 1),
      source.indexOf("\nasync function ", start + 1),
      source.indexOf("\nexport function ", start + 1),
      source.indexOf("\nexport async function ", start + 1),
      source.indexOf("\nexport {", start + 1),
    ].filter((value) => value > start);
    end = candidates.length ? Math.min(...candidates) : source.length;
  }
  return source.slice(start, end);
}

const newline = String.fromCharCode(10);
const policy = new Function(
  extractFunction(worker, "minimumExecutionLeverageForSymbol") + newline +
  extractFunction(worker, "selectInferredLeverage") + newline +
  extractFunction(worker, "paperCollateralUsdForLeverage") + newline +
  extractFunction(worker, "leverUpCollateralUsdForLeverage") +
  newline + "return { minimumExecutionLeverageForSymbol, selectInferredLeverage, paperCollateralUsdForLeverage, leverUpCollateralUsdForLeverage };"

)();

assert.equal(policy.minimumExecutionLeverageForSymbol("MON"), 25);
assert.equal(policy.minimumExecutionLeverageForSymbol("MON/USDC"), 25);
assert.equal(policy.minimumExecutionLeverageForSymbol("ETH"), 50);
assert.equal(policy.minimumExecutionLeverageForSymbol("ETHUSDC"), 50);
assert.equal(policy.selectInferredLeverage(25, 25, 25, "MON"), 25);
assert.equal(policy.selectInferredLeverage(50, 100, 100, "ETH"), 50);
assert.throws(() => policy.selectInferredLeverage(25, 25, 25, "ETH"));
assert.throws(() => policy.selectInferredLeverage(50, 50, 25, "ETH"));
assert.equal(policy.paperCollateralUsdForLeverage(25), 0.86);
assert.equal(policy.paperCollateralUsdForLeverage(50), 0.43);
assert.equal(policy.leverUpCollateralUsdForLeverage({ leverage: 25, minimumNotionalUsd: 20 }), 0.86);
assert.equal(policy.leverUpCollateralUsdForLeverage({ leverage: 50, minimumNotionalUsd: 20 }), 0.43);

assert.match(worker, /USDC_PAPER_STARTING_BALANCE\\s*=\\s*20/);
assert.match(worker, /USDC_PAPER_COLLATERAL\\s*=\\s*5/);
assert.match(worker, /USDC_PAPER_LEVERAGE\\s*=\\s*20/);
assert.match(worker, /const sizingLeverage = String\\(candidate\\.symbol\\)\\.toUpperCase\\(\\) === "MON" \\? 25 : 50;/);
assert.ok(worker.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'));
assert.ok(worker.includes('"VIRTUAL", "MON"'), "MON must be in the USDC paper allowlist");
assert.ok(worker.includes('monTradeCeilingUsd = candidateSymbol === "MON" ? Math.min(0.90, Number(env?.LEVERUP_MON_MAX_TRADE_MARGIN_USD ?? 0.90)) : null;'));
assert.ok(worker.includes("MON_LIVE_MARGIN_EXCEEDS_0_90_USD_CEILING"));
assert.ok(worker.includes("SHARED_PAPER_RISK_NOT_FEASIBLE"));
assert.ok(worker.includes("PAPER_POSITION_ALREADY_OPEN"));
assert.ok(worker.includes("PAPER_DUPLICATE_SIGNAL"));
assert.ok(worker.includes("PAPER_TRADE_STOP_RISK_EXCEEDED"));
assert.ok(worker.includes("PAPER_PORTFOLIO_STOP_RISK_EXCEEDED"));
assert.ok(worker.includes("paperReentryCooldown.suppress"));
assert.ok(worker.includes("GEMINI_PAPER_POSITION_CLOSE_MIN_CONFIDENCE || 85"));
assert.ok(worker.includes("const maxHoldAdverseClose = false;"));

assert.ok(readonly.includes('return normalized === "MON" ? 25 : MIN_EXECUTION_LEVERAGE'));
assert.ok(oneClick.includes('return normalized === "MON" ? 25 : 50'));
assert.ok(advisor.includes('LEVERUP_MON_MAX_TRADE_MARGIN_USD'));
assert.ok(advisor.includes('const reserveMon = monOnly ? 0 :'));
assert.ok(advisor.includes('candidateSymbol === "MON" ? 25 : Number(env?.LEVERUP_MIN_LEVERAGE || 50)'));

assert.match(wrangler, /"WATCH_SYMBOLS": "[^"]*,MON"/);
assert.equal((wrangler.match(/"LEVERUP_MON_MAX_TRADE_MARGIN_USD": "0\\.90"/g) || []).length, 2,
  "both production and preview configs must carry the MON-only 0.90 USD margin cap");

console.log("PASS: MON is eligible at 25x with a $0.90 live-only margin cap; all other live markets retain 50x; USDC paper sizing remains $5 collateral at 20x; live entries inherit paper risk restrictions.");
