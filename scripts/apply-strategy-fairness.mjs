import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count === 0 && source.includes(after)) {
    console.log("Strategy fairness patch already present: " + label);
    return;
  }
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
  console.log("Applied strategy fairness patch: " + label);
}

once(
  "  if (paperTradingEnabled && paperStorage) {",
  "  if (paperTradingEnabled && !liveMode && paperStorage) {",
  "keep supplemental 1H strategies paper-only; never generate them in live mode"
);

once(
  '        if (isPullback) {\n' +
    '          scanDiagnostics.push({ symbol, strategy: "1H_TREND+5M_PULLBACK+RECLAIM", reason: "SUPPLEMENTAL_PAPER_PULLBACK_SHADOW_ONLY_AFTER_NEGATIVE_LEDGER", side: setup.side || null, stopPct: setup.stopPct ?? null, targetPct: setup.targetPct ?? null });\n' +
    '          continue;\n' +
    '        }\n' +
    '        if (!isBreakout) continue;',
  '        if (!isPullback && !isBreakout) continue;',
  "remove the permanent 1H pullback shadow-only ban and re-enable validated paper candidates"
);

once(
  "  const strategyQueueOrder = [...strategyCandidateQueues.entries()].sort((a, b) => Number(b[1][0]?.adaptiveScore || b[1][0]?.confidence || 0) - Number(a[1][0]?.adaptiveScore || a[1][0]?.confidence || 0));",
  `  // Stable strategy-level round robin. Adaptive scores still rank candidates within
  // a symbol, but no strategy owns the first review slot on every advisor cycle.
  const strategyQueueEntries = [...strategyCandidateQueues.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const strategyRoundRobinKey = "ciel:advisor:strategy-round-robin:v1";
  const previousStrategyStart = String(await env.CIEL_STATE.get(strategyRoundRobinKey).catch(() => "") || "");
  let strategyStartIndex = strategyQueueEntries.findIndex(([strategy]) => strategy.localeCompare(previousStrategyStart) > 0);
  if (strategyStartIndex < 0) strategyStartIndex = 0;
  const strategyQueueOrder = strategyQueueEntries.length
    ? strategyQueueEntries.slice(strategyStartIndex).concat(strategyQueueEntries.slice(0, strategyStartIndex))
    : [];
  if (strategyQueueOrder.length) {
    await env.CIEL_STATE.put(strategyRoundRobinKey, strategyQueueOrder[0][0], { expirationTtl: 7 * 86400 }).catch(() => void 0);
  }`,
  "rotate the first strategy review slot across cycles using KV rather than adaptive-score priority"
);

once(
  "  const scanSnapshot = { at: now, scanStatus:",
  `  const strategyOpportunitySummary = {
    generatedCandidatesByStrategy: {},
    riskApprovedCandidatesByStrategy: {},
    rejectionReasonsByStrategy: {}
  };
  for (const candidate of initialRiskCandidates) {
    const key = String(candidate.strategy || candidate.mode || "UNKNOWN");
    strategyOpportunitySummary.generatedCandidatesByStrategy[key] = (strategyOpportunitySummary.generatedCandidatesByStrategy[key] || 0) + 1;
  }
  for (const candidate of candidates) {
    const key = String(candidate.strategy || candidate.mode || "UNKNOWN");
    strategyOpportunitySummary.riskApprovedCandidatesByStrategy[key] = (strategyOpportunitySummary.riskApprovedCandidatesByStrategy[key] || 0) + 1;
  }
  for (const item of scanDiagnostics) {
    if (!item.strategy || !item.reason) continue;
    const key = String(item.strategy);
    if (!strategyOpportunitySummary.rejectionReasonsByStrategy[key]) strategyOpportunitySummary.rejectionReasonsByStrategy[key] = {};
    strategyOpportunitySummary.rejectionReasonsByStrategy[key][item.reason] = (strategyOpportunitySummary.rejectionReasonsByStrategy[key][item.reason] || 0) + 1;
  }
  const scanSnapshot = { at: now, scanStatus:`,
  "summarize generated, risk-approved and rejected opportunities per strategy"
);

once(
  "candidateCount: candidates.length, supplementalPaperSetupCount: supplementalPaperSetups.length,",
  "candidateCount: candidates.length, rawCandidateCount: initialRiskCandidates.length, strategyOpportunitySummary, supplementalPaperSetupCount: supplementalPaperSetups.length,",
  "persist strategy opportunity telemetry in the existing KV scan snapshot"
);

await writeFile(file, source);
console.log("Applied strategy fairness recovery. No entry thresholds, paper collateral floors, stop-risk budgets, existing positions, D1 data, or live-trading controls were changed.");
