import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("production/ciel2.worker.js", "utf8");
const a = source.indexOf("function formatMonPaperTelegramReport(");
const b = source.indexOf("__name(formatMonPaperTelegramReport", a);
assert.ok(a >= 0 && b > a, "MON formatter must exist");
const formatter = source.slice(a, b);
for (const key of ["starterBalanceMon", "availableBalanceMon", "openMarginMon", "realizedPnlMon", "unrealizedPnlMon", "totalPnlMon", "equityMon"]) assert.ok(formatter.includes(key), "Missing " + key);
assert.ok(formatter.includes("100 MON"));
assert.ok(formatter.includes("structural stop risk"));
assert.ok(!formatter.includes("starterBalanceUSDC"));
assert.ok(!formatter.includes("5 USDC collateral"));

const advisorStart = source.indexOf("async function handleAdvisorCommand(");
const advisorEnd = source.indexOf("__name(handleAdvisorCommand", advisorStart);
const advisor = source.slice(advisorStart, advisorEnd);
const profitsStart = advisor.indexOf('if (cmd === "/profits")');
const purgeStart = advisor.indexOf('if (cmd === "/purge")', profitsStart);
const profits = advisor.slice(profitsStart, purgeStart);
assert.ok(profits.includes("currency=MON"));
assert.ok(profits.includes("formatMonPaperTelegramReport(data)"));
assert.ok(!profits.includes("starterBalanceUSDC"));

const paperStart = source.indexOf("async function handlePaperBalanceCommand(");
const paperEnd = source.indexOf("__name(handlePaperBalanceCommand", paperStart);
const paper = source.slice(paperStart, paperEnd);
assert.ok(paper.includes("currency=MON"));
assert.ok(paper.includes("formatMonPaperTelegramReport(data)"));
assert.ok(!paper.includes("starterBalanceUSDC"));

const commandStart = source.indexOf("async function handleCommand(");
const commandEnd = source.indexOf("__name(handleCommand", commandStart);
const help = source.slice(commandStart, commandEnd);
assert.ok(help.includes("400 MON start; 100 MON per position"));
assert.ok(help.includes("detailed MON paper balance"));

const context = vm.createContext({ fmt: value => Number(value).toFixed(4) });
vm.runInContext(formatter + "\nglobalThis.report = formatMonPaperTelegramReport;", context);
const output = context.report({
  starterBalanceMon:400, availableBalanceMon:300, openMarginMon:100, openStopRiskMon:12,
  realizedPnlMon:2, unrealizedPnlMon:-0.5, totalPnlMon:1.5, equityMon:401.5, returnPct:0.375,
  openCount:1, closedCount:4, wins:3, losses:1, breakeven:0, feeDataUnavailableCount:0, fresh:true,
  strategyStats:{trendHold:{closed:4,wins:3,losses:1,winRatePct:75,realizedPnlMon:2}},
  openTrades:[{side:"LONG",symbol:"BTC",mode:"TREND_HOLD",leverage:20,marginMON:100,entryPrice:100,currentPrice:101,pnlMON:-0.5,roiPct:-0.5,stopPrice:98,targetPrice:105,signalId:"ABC"}],
  recentClosed:[]
});
for (const value of ["CIEL MON PAPER TRADER","400.000 MON","100 MON","+2.000 MON","-0.500 MON","401.500 MON","OPEN MON PAPER POSITIONS"]) assert.ok(output.includes(value),"Missing output: "+value);
assert.ok(!output.includes("USDC"));
console.log("PASS: /profits and /paperbalance report the MON paper ledger, 400 MON start and 100 MON per-position margin.");
