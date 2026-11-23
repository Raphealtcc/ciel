import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

once(
  '    if (feasible.length) {\n      selectedRiskCandidates.push(feasible[0].candidate);\n      for (const item of sized) if (item !== feasible[0]) scanDiagnostics.push({ symbol, side: item.candidate.side, strategy: item.candidate.strategy, reason: "SYMBOL_CANDIDATE_SUPERSEDED_BY_BEST_FEASIBLE_SETUP" });\n      continue;\n    }',
  '    if (feasible.length) {\n      for (let index = 0; index < feasible.length; index++) {\n        const item = feasible[index];\n        selectedRiskCandidates.push(item.candidate);\n        if (index > 0) scanDiagnostics.push({ symbol, side: item.candidate.side, strategy: item.candidate.strategy, reason: "SYMBOL_CANDIDATE_RETAINED_AS_REVIEW_FALLBACK", primaryStrategy: feasible[0].candidate.strategy });\n      }\n      for (const item of sized) if (!item.limits.feasible) scanDiagnostics.push({ symbol, side: item.candidate.side, strategy: item.candidate.strategy, reason: "SYMBOL_CANDIDATE_RISK_INFEASIBLE", detail: item.limits.reason || null });\n      continue;\n    }',
  "retain same-symbol feasible candidates as sequential review fallbacks"
);
once(
  '  const candidateReviewDiagnostics = [];\n  const recordCandidateReview = (candidate, stage, reason, details = {}) => {\n    candidateReviewDiagnostics.push({ symbol: candidate.symbol, side: candidate.side, strategy: candidate.strategy, mode: candidate.mode, stage, reason, ...details });\n  };',
  '  const candidateReviewDiagnostics = [];\n  const proposedSymbolsThisCycle = new Set();\n  const recordCandidateReview = (candidate, stage, reason, details = {}) => {\n    candidateReviewDiagnostics.push({ symbol: candidate.symbol, side: candidate.side, strategy: candidate.strategy, mode: candidate.mode, stage, reason, ...details });\n  };',
  "initialize same-cycle symbol de-duplication"
);
once(
  '  for (const candidate of candidates) {\n    if (!isTemporaryMarketAllowed(candidate.symbol)) { recordCandidateReview(candidate, "ELIGIBILITY", "TEMPORARY_MARKET_NOT_ALLOWED"); continue; }',
  '  for (const candidate of candidates) {\n    const candidateSymbolKey = String(candidate.symbol || "").toUpperCase();\n    if (proposedSymbolsThisCycle.has(candidateSymbolKey)) { recordCandidateReview(candidate, "CYCLE_LIMIT", "SYMBOL_ALREADY_HAS_PROPOSAL_THIS_CYCLE"); continue; }\n    if (!isTemporaryMarketAllowed(candidate.symbol)) { recordCandidateReview(candidate, "ELIGIBILITY", "TEMPORARY_MARKET_NOT_ALLOWED"); continue; }',
  "allow fallback reviews but only one proposal per symbol per scan"
);
once(
  '    const cooldownMs = trendCooldownMs;\n    const isLimitReachCandidate = String(candidate.strategy || "").toUpperCase().includes("LIMIT_REACH");\n    const reviewCooldownKey = isLimitReachCandidate ? "ciel:advisor:review:limit-reach:" + candidate.symbol + ":" + candidate.side : "ciel:advisor:review:trend:" + candidate.symbol + ":" + candidate.side;',
  '    const cooldownMs = trendCooldownMs;\n    const strategyCooldownSlug = String(candidate.strategy || candidate.mode || "UNKNOWN").toUpperCase().replace(/[^A-Z0-9:_-]/g, "_").slice(0, 64);\n    const reviewCooldownKey = "ciel:advisor:review:v2:" + strategyCooldownSlug + ":" + candidate.symbol + ":" + candidate.side;',
  "separate cooldowns by strategy without changing cooldown duration"
);
once(
  '      await notify(env, compactCielSetupMessage(position, candidate, reviewed, monUsdPrice2, forecast, leverUpPlan) + paperLine + "\\n\\n" + leverUpLine, [\n        [{ text: "\\u25B6\\uFE0F START TRACKING", callback_data: "start:" + id }],\n        [{ text: "Skip this setup", callback_data: "skip:" + id }]\n      ]).catch((error) => console.error("Proposal message failed", String(error)));',
  '      let proposalDeliveryStatus = "SENT";\n      let proposalDeliveryError = null;\n      try {\n        await notify(env, compactCielSetupMessage(position, candidate, reviewed, monUsdPrice2, forecast, leverUpPlan) + paperLine + "\\n\\n" + leverUpLine, [\n          [{ text: "\\u25B6\\uFE0F START TRACKING", callback_data: "start:" + id }],\n          [{ text: "Skip this setup", callback_data: "skip:" + id }]\n        ]);\n      } catch (error) {\n        proposalDeliveryStatus = "FAILED";\n        proposalDeliveryError = String(error?.message || error).slice(0, 240);\n        console.error("Proposal message failed", proposalDeliveryError);\n      }\n      await env.CIEL_STATE.put("ciel:telegram:last-proposal-delivery:v1", JSON.stringify({ at: now, status: proposalDeliveryStatus, signalId: id, symbol: candidate.symbol, strategy: candidate.strategy, error: proposalDeliveryError }), { expirationTtl: 30 * 86400 }).catch(() => void 0);',
  "persist Telegram proposal delivery success or failure"
);
once(
  '  await env.CIEL_STATE.put("ciel:advisor:last-review-diagnostics", JSON.stringify({ at: now, technicalCandidateCount: candidates.length, processedCandidateCount: candidateReviewDiagnostics.length, proposalCount: proposalCountThisCycle, reasonCounts: reviewReasonCounts, candidates: candidateReviewDiagnostics.slice(-30) }), { expirationTtl: 86400 }).catch(() => void 0);',
  '  await env.CIEL_STATE.put("ciel:advisor:last-review-diagnostics", JSON.stringify({ at: now, technicalCandidateCount: candidates.length, processedCandidateCount: candidateReviewDiagnostics.length, proposalCount: proposalCountThisCycle, reasonCounts: reviewReasonCounts, candidates: candidateReviewDiagnostics.slice(-30) }), { expirationTtl: 86400 }).catch(() => void 0);\n  const heartbeatKey = "ciel:telegram:advisor-scan-heartbeat:v1";\n  const priorHeartbeat = await env.CIEL_STATE.get(heartbeatKey, "json").catch(() => null);\n  if (proposalCountThisCycle === 0 && (!priorHeartbeat?.lastAttemptAt || now - Number(priorHeartbeat.lastAttemptAt) >= 60 * 60 * 1e3)) {\n    const heartbeatReasons = {};\n    for (const item of [...scanDiagnostics, ...candidateReviewDiagnostics]) { const reason = String(item.reason || "UNCLASSIFIED"); heartbeatReasons[reason] = (heartbeatReasons[reason] || 0) + 1; }\n    const topReasons = Object.entries(heartbeatReasons).sort((a, b) => b[1] - a[1]).slice(0, 4);\n    const shadowTriggered = Number(opportunityAwareness?.triggeredShadowSetups) || 0;\n    const heartbeatLines = ["CIEL2 SCANNER HEARTBEAT", new Date(now).toISOString(), "Watchlist: " + symbols.length + " | qualifying candidates: " + candidates.length + " | proposals: " + proposalCountThisCycle, "Paper entries: " + (paperTradingEnabled ? "ON" : "OFF") + " | open paper symbols: " + openPaperSymbols.size, "Shadow triggers (not executable): " + shadowTriggered, "Top rejection reasons:", ...(topReasons.length ? topReasons.map(([reason, count]) => "- " + reason + ": " + count) : ["- No technical candidates this cycle."]), "Live trading remains disabled."];\n    await env.CIEL_STATE.put(heartbeatKey, JSON.stringify({ lastAttemptAt: now, status: "SENDING", candidateCount: candidates.length, shadowTriggered }), { expirationTtl: 7 * 86400 }).catch(() => void 0);\n    try {\n      await notify(env, heartbeatLines.join("\\n"));\n      await env.CIEL_STATE.put(heartbeatKey, JSON.stringify({ lastAttemptAt: now, lastSuccessAt: Date.now(), status: "SENT", candidateCount: candidates.length, shadowTriggered }), { expirationTtl: 7 * 86400 });\n    } catch (error) {\n      const detail = String(error?.message || error).slice(0, 240);\n      await env.CIEL_STATE.put(heartbeatKey, JSON.stringify({ lastAttemptAt: now, lastErrorAt: Date.now(), status: "FAILED", lastError: detail, candidateCount: candidates.length, shadowTriggered }), { expirationTtl: 7 * 86400 }).catch(() => void 0);\n      console.error("CIEL advisor scan heartbeat Telegram delivery failed: " + detail);\n    }\n  }',
  "send hourly no-opportunity Telegram heartbeat"
);
await writeFile(file, source);
console.log("Applied full candidate fallback and Telegram delivery telemetry patch.");
