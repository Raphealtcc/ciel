import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

once(
  "  const higherTrendUp = trend15.up || trend1h.up;\\n  const higherTrendDown = trend15.down || trend1h.down;\\n  const trendUp = fast5 > slow5 && !trend15.down && !trend1h.down && (last5.c > slow5 || higherTrendUp);\\n  const trendDown = fast5 < slow5 && !trend15.up && !trend1h.up && (last5.c < slow5 || higherTrendDown);",
  "  const higherTrendUp = trend15.up || trend1h.up;\\n  const higherTrendDown = trend15.down || trend1h.down;\\n  const recoveringLong = higherTrendUp && !higherTrendDown && fast5 >= priorFast5 && last5.c >= fast5;\\n  const recoveringShort = higherTrendDown && !higherTrendUp && fast5 <= priorFast5 && last5.c <= fast5;\\n  const trendUp = !trend15.down && !trend1h.down && (fast5 > slow5 && (last5.c > slow5 || higherTrendUp) || recoveringLong);\\n  const trendDown = !trend15.up && !trend1h.up && (fast5 < slow5 && (last5.c < slow5 || higherTrendDown) || recoveringShort);",
  "allow aligned higher-timeframe pullbacks to resume as the 5m EMA turns"
);

once(
  "    const fiveLongConfirm = last5.c > last5.o && last5.c > fivePriorHigh && fast5 > priorFast5;\\n    const fiveShortConfirm = last5.c < last5.o && last5.c < fivePriorLow && fast5 < priorFast5;",
  "    const fiveLongConfirm = last5.c > last5.o && last5.c > fast5 && fast5 >= priorFast5 && !trend15.down && !trend1h.down;\\n    const fiveShortConfirm = last5.c < last5.o && last5.c < fast5 && fast5 <= priorFast5 && !trend15.up && !trend1h.up;",
  "replace the unnecessary 3-bar 5m breakout requirement with closed 5m recovery confirmation"
);

once(
  "  const base = rows.slice(-25, -5);\\n  const resistance = Math.max(...base.map((c) => c.h)), support = Math.min(...base.map((c) => c.l));\\n  const averageVolume = rows.slice(-21, -1).reduce((sum, c) => sum + c.v, 0) / 20;",
  "  const base = rows.slice(-22, -2);\\n  const resistance = Math.max(...base.map((c) => c.h)), support = Math.min(...base.map((c) => c.l));\\n  const averageVolume = base.reduce((sum, c) => sum + c.v, 0) / base.length;",
  "use exactly the 20 completed pre-breakout candles for levels and volume baseline"
);

once(
  '        const limitReach = analyzeLimitReach(sym, candles.five, now);\\n        if (limitReach) candidates.push(limitReach);\\n        else scanDiagnostics.push({ symbol: sym, strategy: "LIMIT_REACH_RANGE_REVERSAL", reason: "NO_REPEATED_LEVEL_REJECTION_OR_TARGET_RANGE" });',
  '        const limitReach = analyzeLimitReach(sym, candles.five, now, scanDiagnostics);\\n        if (limitReach) candidates.push(limitReach);',
  "persist detailed Limit Reach reasons instead of a generic rejection"
);

const paperStart = source.indexOf("      let paperResult = null;");
const paperEnd = source.indexOf("      const paperLine =", paperStart);
if (paperStart < 0 || paperEnd < 0) throw new Error("Paper entry section not found");
let paper = source.slice(paperStart, paperEnd);
function paperOnce(before, after, label) {
  const count = paper.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  paper = paper.replace(before, after);
}
paperOnce(
  "          paperResult = await openPaperTrade(paperStorage, { signalId: id, symbol: candidate.symbol, side: candidate.side, entryPrice: candidate.entry, stopPrice: stop, targetPrice: target, stopPct: candidate.stopPct, targetPct: candidate.targetPct, confidence: candidate.confidence, strategy: candidate.strategy, entryMonUsd: monUsdPrice2, marginMon: collateral, leverage, holdMinutes: candidate.holdMinutes || 240, mode: candidate.mode, regime: candidate.regime, now });",
  "          paperResult = await openPaperTrade(paperStorage, { signalId: id, symbol: candidate.symbol, side: candidate.side, entryPrice: candidate.entry, stopPrice: stop, targetPrice: target, stopPct: candidate.stopPct, targetPct: candidate.targetPct, confidence: candidate.confidence, strategy: candidate.strategy, entryMonUsd: monUsdPrice2, marginMon: collateral, leverage, holdMinutes: candidate.holdMinutes || 240, mode: candidate.mode, regime: candidate.regime, now });\\n          scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: paperResult?.opened ? "PAPER_ENTRY_OPENED" : "PAPER_ENTRY_NOT_OPENED", signalId: id, detail: paperResult?.reason || null, availableBalanceMon: paperResult?.availableBalanceMon ?? null });",
  "record automatic paper-entry result"
);
paperOnce(
  '          console.error("Automatic paper entry failed for " + candidate.symbol + ": " + String(error).slice(0, 250));',
  '          console.error("Automatic paper entry failed for " + candidate.symbol + ": " + String(error).slice(0, 250));\\n          scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "PAPER_ENTRY_EXECUTION_FAILED", signalId: id, detail: String(error?.message || error).slice(0, 250) });',
  "record paper execution exceptions"
);
paperOnce(
  "        paperResult = { opened: false, reason: sizingReason, availableBalanceMon: Number.isFinite(paperCash) ? paperCash : 0 };",
  "        paperResult = { opened: false, reason: sizingReason, availableBalanceMon: Number.isFinite(paperCash) ? paperCash : 0 };\\n        scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "PAPER_SIZE_REJECTION_DETAIL", detail: sizingReason });",
  "record paper sizing detail"
);
source = source.slice(0, paperStart) + paper +
  '      if (!paperTradingEnabled) scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "PAPER_ENTRIES_DISABLED" });\\n' +
  source.slice(paperEnd);

await writeFile(file, source);
console.log("Applied multi-strategy entry recovery and paper-entry diagnostics. Existing reclaim, volume minimums, stop limits, fee-adjusted R:R, quality, liquidity, and risk controls remain in place.");
