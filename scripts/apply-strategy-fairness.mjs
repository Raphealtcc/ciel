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

const strategyQueueAnchor = "  const strategyQueueOrder = [...strategyCandidateQueues.entries()].sort((a, b) => Number(b[1][0]?.adaptiveScore || b[1][0]?.confidence || 0) - Number(a[1][0]?.adaptiveScore || a[1][0]?.confidence || 0));";
const strategyQueueReplacement = [
  "  // User-selected primary strategies receive first review, but they are never the only strategies reviewed.",
  "  // Rotate the first slot within the primary group so no one primary strategy monopolizes it.",
  "  const priorityStrategyRank = new Map([",
  '    ["MULTI_MARKET_LEVEL_SWEEP_RECLAIM", 0],',
  '    ["LIMIT_REACH_RANGE_REVERSAL", 1],',
  '    ["1H_TREND+5M_PULLBACK+RECLAIM", 2]',
  "  ]);",
  "  const strategyQueueEntries = [...strategyCandidateQueues.entries()].sort((a, b) =>",
  "    (priorityStrategyRank.get(a[0]) ?? 3) - (priorityStrategyRank.get(b[0]) ?? 3) || a[0].localeCompare(b[0]));",
  "  const priorityStrategyEntries = strategyQueueEntries.filter(([strategy]) => priorityStrategyRank.has(strategy));",
  "  const generalStrategyEntries = strategyQueueEntries.filter(([strategy]) => !priorityStrategyRank.has(strategy));",
  '  const priorityStrategyRoundRobinKey = "ciel:advisor:priority-strategy-round-robin:v1";',
  '  const previousPriorityStart = String(await env.CIEL_STATE.get(priorityStrategyRoundRobinKey).catch(() => "") || "");',
  "  let priorityStartIndex = priorityStrategyEntries.findIndex(([strategy]) => strategy === previousPriorityStart) + 1;",
  "  if (priorityStartIndex >= priorityStrategyEntries.length) priorityStartIndex = 0;",
  "  const priorityStrategyQueueOrder = priorityStrategyEntries.length",
  "    ? priorityStrategyEntries.slice(priorityStartIndex).concat(priorityStrategyEntries.slice(0, priorityStartIndex))",
  "    : [];",
  "  if (priorityStrategyQueueOrder.length) {",
  "    await env.CIEL_STATE.put(priorityStrategyRoundRobinKey, priorityStrategyQueueOrder[0][0], { expirationTtl: 7 * 86400 }).catch(() => void 0);",
  "  }",
  '  const strategyRoundRobinKey = "ciel:advisor:strategy-round-robin:v1";',
  '  const previousStrategyStart = String(await env.CIEL_STATE.get(strategyRoundRobinKey).catch(() => "") || "");',
  "  let strategyStartIndex = generalStrategyEntries.findIndex(([strategy]) => strategy.localeCompare(previousStrategyStart) > 0);",
  "  if (strategyStartIndex < 0) strategyStartIndex = 0;",
  "  const generalStrategyQueueOrder = generalStrategyEntries.length",
  "    ? generalStrategyEntries.slice(strategyStartIndex).concat(generalStrategyEntries.slice(0, strategyStartIndex))",
  "    : [];",
  "  if (generalStrategyQueueOrder.length) {",
  "    await env.CIEL_STATE.put(strategyRoundRobinKey, generalStrategyQueueOrder[0][0], { expirationTtl: 7 * 86400 }).catch(() => void 0);",
  "  }",
  "  const strategyQueueOrder = priorityStrategyQueueOrder.concat(generalStrategyQueueOrder);"
].join("\n");
once(
  strategyQueueAnchor,
  strategyQueueReplacement,
  "prioritize Level Sweep, Limit Reach and 1H pullback while preserving rotating review for every other strategy"
);

once(
  "  const scanSnapshot = { at: now, scanStatus:",
  [
    "  const strategyOpportunitySummary = {",
    "    generatedCandidatesByStrategy: {},",
    "    riskApprovedCandidatesByStrategy: {},",
    "    rejectionReasonsByStrategy: {}",
    "  };",
    '  for (const candidate of initialRiskCandidates) { const key = String(candidate.strategy || candidate.mode || "UNKNOWN"); strategyOpportunitySummary.generatedCandidatesByStrategy[key] = (strategyOpportunitySummary.generatedCandidatesByStrategy[key] || 0) + 1; }',
    '  for (const candidate of candidates) { const key = String(candidate.strategy || candidate.mode || "UNKNOWN"); strategyOpportunitySummary.riskApprovedCandidatesByStrategy[key] = (strategyOpportunitySummary.riskApprovedCandidatesByStrategy[key] || 0) + 1; }',
    "  for (const item of scanDiagnostics) {",
    "    if (!item.strategy || !item.reason) continue;",
    "    const key = String(item.strategy);",
    "    if (!strategyOpportunitySummary.rejectionReasonsByStrategy[key]) strategyOpportunitySummary.rejectionReasonsByStrategy[key] = {};",
    "    strategyOpportunitySummary.rejectionReasonsByStrategy[key][item.reason] = (strategyOpportunitySummary.rejectionReasonsByStrategy[key][item.reason] || 0) + 1;",
    "  }",
    "  const scanSnapshot = { at: now, scanStatus:"
  ].join("\n"),
  "summarize generated, risk-approved and rejected opportunities per strategy"
);

once(
  "candidateCount: candidates.length, supplementalPaperSetupCount: supplementalPaperSetups.length,",
  "candidateCount: candidates.length, rawCandidateCount: initialRiskCandidates.length, strategyOpportunitySummary, supplementalPaperSetupCount: supplementalPaperSetups.length,",
  "persist strategy opportunity telemetry in the existing KV scan snapshot"
);

await writeFile(file, source);
console.log("Applied strategy priority. No signal triggers, candidate thresholds, capital sizing, stop-risk budgets, paper positions, D1 data, or live-trading controls were changed.");
