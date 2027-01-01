import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile("production/ciel2.worker.js", "utf8");
const wrangler = await readFile("wrangler.jsonc", "utf8");
assert.ok(source.includes("function analyzeMultiDayTrendPullback("));
assert.ok(source.includes("function analyzeHourlyTrendPullback("));
const hourlyStart = source.indexOf("function analyzeHourlyTrendPullback(");
const hourlyEnd = source.indexOf("__name(analyzeHourlyTrendPullback", hourlyStart);
const multiStart = source.indexOf("function analyzeMultiDayTrendPullback(");
const multiEnd = source.indexOf("__name(analyzeMultiDayTrendPullback", multiStart);
assert.ok(hourlyStart >= 0 && hourlyEnd > hourlyStart);
assert.ok(multiStart >= 0 && multiEnd > multiStart);
assert.ok(source.slice(hourlyStart, hourlyEnd).includes("if (!entryLocation.allowed)"),
  "restore the rollback-era hourly range-location veto");
assert.ok(source.slice(multiStart, multiEnd).includes("if (!entryLocation.allowed)"),
  "restore the rollback-era Multiday range-location veto");
assert.ok(source.includes("function analyzeLimitReach("));
assert.ok(!source.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'));
assert.ok(source.includes("MON_PAPER_STARTING_BALANCE_MON = 400"));
assert.ok(source.includes("MON_PAPER_MARGIN_PER_TRADE_MON = 100"));
assert.ok(source.includes("MON: 25"), "MON keeps its 25x market cap");
assert.ok(wrangler.includes('"LEVERUP_MON_MAX_TRADE_MARGIN_USD": "0.90"'),
  "the existing MON live-only margin ceiling remains configured");
assert.ok(source.includes('"VIRTUAL", "MON"]);'));
assert.ok(source.includes("await openMonPaperTrade(paperStorage"));
assert.ok(source.includes("marketBreadthContext, MON_PAPER_ACCOUNT_KEY"));
assert.ok(source.includes('accountKey = MON_PAPER_ACCOUNT_KEY, currency = "MON"'));
assert.ok(source.includes("currency=MON") && source.includes("formatMonPaperTelegramReport(data)"));
assert.ok(source.includes("400 MON start; 100 MON per position"));
console.log("PASS: Dec 29 rollback strategy baseline with an isolated 400 MON / 100 MON paper ledger and MON tradability.");
