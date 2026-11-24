import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

const importLine = 'import { shouldSuppressRecentPaperReentry } from "../src/paper-reentry.js";';
if (!source.includes(importLine)) source = importLine + "\n" + source;

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

once(
  '    await refreshPaperLedgerSnapshot();\n    if (openPaperSymbols.has(candidateSymbolKey)) {',
  '    const paperLedgerSnapshot = await refreshPaperLedgerSnapshot();\n' +
    '    if (!liveMode && paperLedgerSnapshot) {\n' +
    '      const reentryCooldown = shouldSuppressRecentPaperReentry({ trades: paperLedgerSnapshot.trades, candidate, now });\n' +
    '      if (reentryCooldown.suppress) {\n' +
    '        recordCandidateReview(candidate, "PAPER_REENTRY_COOLDOWN", reentryCooldown.reason, { ageMs: reentryCooldown.ageMs, displacementPct: reentryCooldown.displacementPct, rearmPct: reentryCooldown.rearmPct, noTelegram: true, noEntryAttempt: true });\n' +
    '        scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: reentryCooldown.reason, displacementPct: reentryCooldown.displacementPct, rearmPct: reentryCooldown.rearmPct });\n' +
    '        continue;\n' +
    '      }\n' +
    '    }\n' +
    '    if (openPaperSymbols.has(candidateSymbolKey)) {',
  "paper-ledger re-entry guard before proposal review"
);

once(
  '    if (!Array.isArray(state.trades)) state.trades = [];\n' +
    '    if (state.trades.some((trade2) => trade2.signalId === params.signalId)) {',
  '    if (!Array.isArray(state.trades)) state.trades = [];\n' +
    '    const reentryCooldown = shouldSuppressRecentPaperReentry({\n' +
    '      trades: state.trades,\n' +
    '      candidate: { symbol, side: params.side, strategy: params.strategy, entry: Number(params.entryPrice) },\n' +
    '      now,\n' +
    '    });\n' +
    '    if (reentryCooldown.suppress) {\n' +
    '      result = { opened: false, reentryCooldown: true, reason: reentryCooldown.reason, ageMs: reentryCooldown.ageMs, displacementPct: reentryCooldown.displacementPct, rearmPct: reentryCooldown.rearmPct, availableBalanceMon: Number(state.availableBalanceMon) || 0 };\n' +
    '      return;\n' +
    '    }\n' +
    '    if (state.trades.some((trade2) => trade2.signalId === params.signalId)) {',
  "durable paper-ledger re-entry guard inside the atomic open transaction"
);

once(
  '        const isPullback = setup.strategy === "HOURLY_TREND_PULLBACK";\n' +
    '        const isBreakout = setup.strategy === "HOURLY_BREAKOUT_RETEST";\n' +
    '        if (!isPullback && !isBreakout) continue;',
  '        const isPullback = setup.strategy === "HOURLY_TREND_PULLBACK";\n' +
    '        const isBreakout = setup.strategy === "HOURLY_BREAKOUT_RETEST";\n' +
    '        if (isPullback) {\n' +
    '          scanDiagnostics.push({ symbol, strategy: "1H_TREND+5M_PULLBACK+RECLAIM", reason: "SUPPLEMENTAL_PAPER_PULLBACK_SHADOW_ONLY_AFTER_NEGATIVE_LEDGER", side: setup.side || null, stopPct: setup.stopPct ?? null, targetPct: setup.targetPct ?? null });\n' +
    '          continue;\n' +
    '        }\n' +
    '        if (!isBreakout) continue;',
  "pause loss-making supplemental 1h pullback executions while retaining shadow diagnostics and breakout retest"
);

await writeFile(file, source);
console.log("Applied profitability recovery: paper-ledger re-entry protection and 1h pullback shadow-only routing.");
