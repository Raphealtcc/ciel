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
  '    if (!Array.isArray(state.trades)) state.trades = [];\n' +
    '    if (state.trades.some((trade) => trade.signalId === params.signalId)) {',
  '    if (!Array.isArray(state.trades)) state.trades = [];\n' +
    '    const reentryCooldown = shouldSuppressRecentPaperReentry({\n' +
    '      trades: state.trades,\n' +
    '      candidate: { symbol, side: params.side, strategy: params.strategy, entry: Number(params.entryPrice), rejectionAtMs: Number(params.rejectionAtMs) || null },\n' +
    '      now,\n' +
    '    });\n' +
    '    if (reentryCooldown.suppress) {\n' +
    '      result = { opened: false, reentryCooldown: true, reason: reentryCooldown.reason, ageMs: reentryCooldown.ageMs, displacementPct: reentryCooldown.displacementPct, rearmPct: reentryCooldown.rearmPct, availableBalanceMon: Number(state.availableBalanceMon) || 0 };\n' +
    '      return;\n' +
    '    }\n' +
    '    if (state.trades.some((trade) => trade.signalId === params.signalId)) {',
  "durable paper-ledger re-entry guard inside the atomic open transaction"
);

await writeFile(file, source);
console.log("Applied profitability recovery: durable paper-ledger re-entry protection.");
