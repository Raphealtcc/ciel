import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected one exact match, found " + count);
  source = source.replace(before, after);
}

once(
  "  let proposalCountThisCycle = 0;",
  "  let proposalCountThisCycle = 0;\n  const candidateReviewDiagnostics = [];\n  const recordCandidateReview = (candidate, stage, reason, details = {}) => {\n    candidateReviewDiagnostics.push({ symbol: candidate.symbol, side: candidate.side, strategy: candidate.strategy, mode: candidate.mode, stage, reason, ...details });\n  };",
  "initialize downstream candidate-review diagnostics"
);
once(
  "    if (!isTemporaryMarketAllowed(candidate.symbol)) continue;",
  '    if (!isTemporaryMarketAllowed(candidate.symbol)) { recordCandidateReview(candidate, "ELIGIBILITY", "TEMPORARY_MARKET_NOT_ALLOWED"); continue; }',
  "record market eligibility veto"
);
once(
  [
    "      if (priorReversalReviewAt && now - priorReversalReviewAt < reversalRetryMs) {",
    '        console.info("CIEL_REVERSAL_REJECT " + JSON.stringify({ requestId: candidate.reversalRequestId, symbol: candidate.symbol, side: candidate.side, reason: "REVERSAL_REVIEW_COOLDOWN", remainingMs: reversalRetryMs - (now - priorReversalReviewAt) }));',
    "        continue;",
    "      }"
  ].join("\n"),
  [
    "      if (priorReversalReviewAt && now - priorReversalReviewAt < reversalRetryMs) {",
    "        const remainingMs = reversalRetryMs - (now - priorReversalReviewAt);",
    '        recordCandidateReview(candidate, "COOLDOWN", "REVERSAL_REVIEW_COOLDOWN", { remainingMs });',
    '        console.info("CIEL_REVERSAL_REJECT " + JSON.stringify({ requestId: candidate.reversalRequestId, symbol: candidate.symbol, side: candidate.side, reason: "REVERSAL_REVIEW_COOLDOWN", remainingMs }));',
    "        continue;",
    "      }"
  ].join("\n"),
  "record reversal review cooldown"
);
once(
  [
    "    } else if (priorReviewAt && now - priorReviewAt < cooldownMs && !candidate.reversalRequestId) {",
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason: "SYMBOL_REVIEW_COOLDOWN", remainingMs: cooldownMs - (now - priorReviewAt) }));',
    "      continue;",
    "    }"
  ].join("\n"),
  [
    "    } else if (priorReviewAt && now - priorReviewAt < cooldownMs && !candidate.reversalRequestId) {",
    "      const remainingMs = cooldownMs - (now - priorReviewAt);",
    '      recordCandidateReview(candidate, "COOLDOWN", "SYMBOL_REVIEW_COOLDOWN", { remainingMs });',
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason: "SYMBOL_REVIEW_COOLDOWN", remainingMs }));',
    "      continue;",
    "    }"
  ].join("\n"),
  "record symbol review cooldown"
);
once(
  '      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "REPEATED_SETUP_SUPPRESSED", ageMinutes: Math.round(duplicateDecision.ageMs / 6e4), entryDisplacementPct: Number(duplicateDecision.displacementPct.toFixed(3)) });\n      continue;',
  '      const duplicateDetails = { ageMinutes: Math.round(duplicateDecision.ageMs / 6e4), entryDisplacementPct: Number(duplicateDecision.displacementPct.toFixed(3)) };\n      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "REPEATED_SETUP_SUPPRESSED", ...duplicateDetails });\n      recordCandidateReview(candidate, "DUPLICATE", "REPEATED_SETUP_SUPPRESSED", duplicateDetails);\n      continue;',
  "record duplicate suppression"
);
once(
  [
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '      console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "      continue;",
    "    }",
    "    const fundingHourly = Number(quality.market.funding);"
  ].join("\n"),
  [
    '      recordCandidateReview(candidate, "MARKET_QUALITY", "MARKET_QUALITY_EVIDENCE_REJECTED", { detail: reason });',
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '      console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "      continue;",
    "    }",
    "    const fundingHourly = Number(quality.market.funding);"
  ].join("\n"),
  "record market-quality gate veto"
);
once(
  [
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '      console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "      continue;",
    "    }",
    "    if (!isScalpMode) {"
  ].join("\n"),
  [
    '      recordCandidateReview(candidate, "POSITIONING", "POSITIONING_OR_EXHAUSTION_VETO", { detail: reason, flags });',
    '      console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '      console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "      continue;",
    "    }",
    "    if (!isScalpMode) {"
  ].join("\n"),
  "record positioning and exhaustion veto"
);
once(
  "      if (forecastChecks >= 10) continue;",
  '      if (forecastChecks >= 10) { recordCandidateReview(candidate, "REVIEW_CAP", "MAX_FORECAST_CHECKS_PER_CYCLE", { forecastChecks, limit: 10 }); continue; }',
  "record overall forecast review cap"
);
once(
  "      if (coreTrendCandidateCount > 0 && coreMarketSet.has(candidate.symbol) && coreForecastChecks >= Math.min(4, coreTrendCandidateCount)) continue;",
  '      if (coreTrendCandidateCount > 0 && coreMarketSet.has(candidate.symbol) && coreForecastChecks >= Math.min(4, coreTrendCandidateCount)) { recordCandidateReview(candidate, "REVIEW_CAP", "CORE_FORECAST_CHECK_CAP", { coreForecastChecks, coreTrendCandidateCount }); continue; }',
  "record core forecast review cap"
);
once(
  "      if (coreTrendCandidateCount > 0 && !coreMarketSet.has(candidate.symbol) && otherForecastChecks >= 10 - Math.min(4, coreTrendCandidateCount)) continue;",
  '      if (coreTrendCandidateCount > 0 && !coreMarketSet.has(candidate.symbol) && otherForecastChecks >= 10 - Math.min(4, coreTrendCandidateCount)) { recordCandidateReview(candidate, "REVIEW_CAP", "WATCHLIST_FORECAST_CHECK_CAP", { otherForecastChecks, coreTrendCandidateCount }); continue; }',
  "record watchlist forecast review cap"
);
once(
  [
    '        console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '        console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "        continue;",
    "      }",
    "    }",
    "    const trendHoldHorizonEligible"
  ].join("\n"),
  [
    '        recordCandidateReview(candidate, "FORECAST", "DIRECTIONAL_FORECAST_OPPOSED_SETUP", { detail: reason, forecastHorizonMinutes, directionalForecastPct, minimumForecastMovePct });',
    '        console.info("CIEL_ADVISOR_REJECT " + JSON.stringify({ symbol: candidate.symbol, reason }));',
    '        console.log("Ciel skipped " + candidate.symbol + ": " + reason);',
    "        continue;",
    "      }",
    "    }",
    "    const trendHoldHorizonEligible"
  ].join("\n"),
  "record directional forecast veto"
);
once(
  '      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "SIGNAL_QUALITY_GATE", score: signalQuality.score, threshold: signalQuality.threshold, flags: signalQuality.vetoes });\n      continue;',
  '      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "SIGNAL_QUALITY_GATE", score: signalQuality.score, threshold: signalQuality.threshold, flags: signalQuality.vetoes });\n      recordCandidateReview(candidate, "SIGNAL_QUALITY", "SIGNAL_QUALITY_GATE", { score: signalQuality.score, threshold: signalQuality.threshold, flags: signalQuality.vetoes });\n      continue;',
  "record signal-quality veto"
);
once(
  '    if (reviewed.verdict === "REJECT" || reviewed.verdict === "WAIT" && !waitFallback) {',
  '    if (reviewed.verdict === "REJECT" || reviewed.verdict === "WAIT" && !waitFallback) {\n      recordCandidateReview(candidate, "AI_REVIEW", "REVIEW_" + reviewed.verdict, { model: reviewed.model, detail: reviewed.reason, flags: reviewed.flags });',
  "record AI review wait or reject"
);
once(
  [
    "      proposalCountThisCycle++;",
    "    }",
    "    if (proposalCountThisCycle >= maxProposalsPerCycle) break;",
    "    continue;",
    "  }",
    "}"
  ].join("\n"),
  [
    "      proposalCountThisCycle++;",
    '      recordCandidateReview(candidate, "PROPOSAL", "PROPOSAL_CREATED", { signalId: id, reviewVerdict: reviewed.verdict, technicalScore: candidate.confidence });',
    "    } else {",
    '      recordCandidateReview(candidate, "PERSISTENCE", "PROPOSAL_INSERT_NO_ROWS_CHANGED");',
    "    }",
    "    if (proposalCountThisCycle >= maxProposalsPerCycle) break;",
    "    continue;",
    "  }",
    "  const reviewReasonCounts = {};",
    "  for (const item of candidateReviewDiagnostics) reviewReasonCounts[item.reason] = (reviewReasonCounts[item.reason] || 0) + 1;",
    '  await env.CIEL_STATE.put("ciel:advisor:last-review-diagnostics", JSON.stringify({ at: now, technicalCandidateCount: candidates.length, processedCandidateCount: candidateReviewDiagnostics.length, proposalCount: proposalCountThisCycle, reasonCounts: reviewReasonCounts, candidates: candidateReviewDiagnostics.slice(-30) }), { expirationTtl: 86400 }).catch(() => void 0);',
    "}"
  ].join("\n"),
  "persist per-cycle post-review diagnostics"
);

await writeFile(file, source);
console.log("Added post-candidate review diagnostics. Signal-generation, sizing, AI, liquidity, fee, stop, risk, and trading-control thresholds remain unchanged.");
