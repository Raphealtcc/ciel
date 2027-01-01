import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile("production/ciel2.worker.js", "utf8");
const wrangler = await readFile("wrangler.jsonc", "utf8");

function extractFunction(name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "missing " + name);
  const markers = [
    "\n__name(" + name + ",",
    "\n__name2(" + name + ",",
    "\n__name22(" + name + ",",
    "\nfunction ",
    "\nasync function "
  ].map(marker => source.indexOf(marker, start + 1)).filter(index => index > start);
  const end = markers.length ? Math.min(...markers) : source.length;
  return source.slice(start, end);
}
assert.ok(source.includes("function analyzeMultiDayTrendPullback("));
assert.ok(source.includes("function analyzeHourlyTrendPullback("));
assert.ok(source.includes("function analyzeLimitReach("));
assert.ok(!source.includes("LIMIT_REACH_SUSPENDED_BY_USER"),
  "the later user suspension must not remain in the pre-4:56 rollback baseline");
assert.ok(!source.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'),
  "the later trend-only actionability hard filter must not be restored");
const hourly = extractFunction("analyzeHourlyTrendPullback");
const multiday = extractFunction("analyzeMultiDayTrendPullback");
assert.ok(hourly.includes("if (!entryLocation.allowed)"), "restore the rollback-era hourly range-location veto");
assert.ok(multiday.includes("if (!entryLocation.allowed)"), "restore the rollback-era Multiday range-location veto");
assert.ok(source.includes("MON_PAPER_STARTING_BALANCE_MON = 400"));
assert.ok(source.includes("MON_PAPER_MARGIN_PER_TRADE_MON = 100"));
assert.ok(source.includes("MON: 25"), "MON keeps its 25x market maximum");
assert.ok(wrangler.includes('"LEVERUP_MON_MAX_TRADE_MARGIN_USD": "0.90"'),
  "the existing MON live-only margin ceiling remains configured");
assert.ok(source.includes('"VIRTUAL", "MON"]);'), "MON is in the actionable scanner universe");
assert.ok(source.includes("await openMonPaperTrade(paperStorage"), "paper mode uses the dedicated MON account opener");
assert.ok(source.includes("marketBreadthContext, MON_PAPER_ACCOUNT_KEY"), "MON positions are managed independently");
assert.ok(source.includes('accountKey = MON_PAPER_ACCOUNT_KEY, currency = "MON"'), "paper reports default to the MON ledger");
assert.ok(source.includes("currency=MON") && source.includes("formatMonPaperTelegramReport(data)"));
assert.ok(source.includes("400 MON start; 100 MON per position"));
console.log("PASS: restored Dec 29 strategy baseline, range gates and MON paper/live limits.");
