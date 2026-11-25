import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const workerPath = path.join(process.cwd(), "reconstructed", "patched-worker.js");
const qualityPath = path.join(process.cwd(), "src", "signal-quality.js");
let worker = await readFile(workerPath, "utf8");
let quality = await readFile(qualityPath, "utf8");

function replaceOnceOrAlready(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count === 1) return source.replace(before, after);
  if (count === 0 && source.includes(after)) return source;
  throw new Error(label + ": expected one original anchor or an already-patched result; found " + count);
}

const helper = [
  "function analyzeRiskAwareOppositeSetup(symbol, rows, rejectedSide, now) {",
  '  const originalSide = String(rejectedSide || "").toUpperCase();',
  '  if (originalSide !== "LONG" && originalSide !== "SHORT") return null;',
  '  const oppositeSide = originalSide === "LONG" ? "SHORT" : "LONG";',
  '  const bounce = detectBounce(rows, now);',
  '  if (!bounce || String(bounce.side || "").toUpperCase() !== oppositeSide) return null;',
  '  const points = (Array.isArray(rows) ? rows : []).map((row) => ({ t: Number(row?.ts_ms), p: Number(row?.mid_price) }))',
  '    .filter((point) => point.t > 0 && point.p > 0).sort((a, b) => a.t - b.t);',
  '  const last = points.at(-1);',
  '  if (!last || now - last.t > 120000 || last.t > now + 30000) return null;',
  '  const pivot = Number(bounce.pivotPrice);',
  '  if (!Number.isFinite(pivot) || pivot <= 0 || (oppositeSide === "LONG" && pivot >= last.p) || (oppositeSide === "SHORT" && pivot <= last.p)) return null;',
  '  const pivotDistancePct = Math.abs(last.p - pivot) / last.p * 100;',
  '  const stopPct = Math.max(0.12, pivotDistancePct + 0.08);',
  '  if (!(Number.isFinite(stopPct) && stopPct <= 0.45)) return null;',
  '  const targetPct = Math.min(0.72, Math.max(0.30, stopPct * 1.75));',
  '  const netRewardRisk = (targetPct - 0.06) / (stopPct + 0.06);',
  '  if (!(Number.isFinite(netRewardRisk) && netRewardRisk >= 1.1)) return null;',
  '  const confidence = Math.min(0.88, Math.max(0.74, Number(bounce.confidence) || 0.74));',
  '  return { symbol, side: oppositeSide, entry: last.p, stopPct, targetPct, confidence,',
  '    scoreComponents: ["OPPOSITE_SIDE_BOUNCE_RECLAIM", "3M_REVERSAL", "MICRO_EMA_CONFIRMATION", "PIVOT_INVALIDATION_STOP"],',
  '    scoreModel: "risk-aware-opposite-side-bounce-v1", strategy: "RISK_AWARE_OPPOSITE_SETUP",',
  '    regime: "LEVEL_REVERSAL", mode: "TREND_HOLD", holdMinutes: 180, rsi: null, bounce, cci: null, stochRsi: null, rangePositionPct: null,',
  '    reason: "Independent opposite-side setup after the original " + originalSide + " failed minimum stop-risk sizing. " +',
  '      bounce.type + " confirms a " + oppositeSide + " reversal after a " + Number(bounce.priorMovePct || 0).toFixed(2) +',
  '      "% prior move and " + Number(bounce.reversalPct || 0).toFixed(2) + "% reversal; stop is beyond the confirmed pivot with a volatility buffer." };',
  '}',
  '__name(analyzeRiskAwareOppositeSetup, "analyzeRiskAwareOppositeSetup");'
].join("\n");

const signature = "async function runAdvisorCycle(env, prices, now, lastTickAt, priceHistory, liveEvidence, paperStorage, coreScalpCandles = {}, coreTrendCandles = {}) {";
if (!worker.includes("function analyzeRiskAwareOppositeSetup(")) {
  if (worker.split(signature).length !== 2) throw new Error("Could not find the unique advisor-cycle insertion point");
  worker = worker.replace(signature, helper + "\n" + signature);
}

worker = replaceOnceOrAlready(
  worker,
  '  if (strategy === "5M_TREND+1M_PULLBACK+RECLAIM") return 0.04;\n  return 0;',
  '  if (strategy === "5M_TREND+1M_PULLBACK+RECLAIM") return 0.04;\n  if (strategy === "RISK_AWARE_OPPOSITE_SETUP") return 0.02;\n  return 0;',
  "rank risk-aware alternatives below the three selected primary strategies"
);

const riskFilter = [
  "  const initialRiskCandidates = candidates.slice();",
  "  const riskCandidatesBySymbol = new Map();",
  "  for (const candidate of initialRiskCandidates) {",
  '    const symbol = String(candidate?.symbol || "").toUpperCase();',
  "    if (!riskCandidatesBySymbol.has(symbol)) riskCandidatesBySymbol.set(symbol, []);",
  "    riskCandidatesBySymbol.get(symbol).push(candidate);",
  "  }",
  "  const selectedRiskCandidates = [];",
  "  const sizeForCandidate = (candidate) => {",
  "    const maxLeverage = Number(LEVERUP_MARKET_MAX_LEVERAGE[candidate.symbol]);",
  "    const leverage = maxLeverage >= 100 ? 100 : PAPER_LEVERAGE;",
  "    const minimumMargin = minimumMarginForMarketLeverage(maxLeverage, prices.MON);",
  "    const limits = paperMarginLimits(minimumMargin, paperCash, paperStartingBalance, leverage, Number(candidate.stopPct), openPaperRiskMon, candidate.strategy);",
  "    const requiredStopRiskMon = Number.isFinite(minimumMargin) && Number.isFinite(leverage) && Number.isFinite(Number(candidate.stopPct)) ? minimumMargin * leverage * Number(candidate.stopPct) / 100 : null;",
  "    return { limits, leverage, minimumMargin, requiredStopRiskMon };",
  "  };",
  "  for (const [symbol, group] of riskCandidatesBySymbol) {",
  "    const ranked = group.slice().sort((a, b) => (Number(b.confidence) || 0) + adaptiveStrategyPriority(b) - ((Number(a.confidence) || 0) + adaptiveStrategyPriority(a)));",
  "    const sized = ranked.map((candidate) => ({ candidate, ...sizeForCandidate(candidate) }));",
  "    const feasible = sized.filter((item) => item.limits.feasible);",
  "    if (feasible.length) {",
  "      selectedRiskCandidates.push(feasible[0].candidate);",
  "      for (const item of sized) if (item !== feasible[0]) scanDiagnostics.push({ symbol, side: item.candidate.side, strategy: item.candidate.strategy, reason: 'SYMBOL_CANDIDATE_SUPERSEDED_BY_BEST_FEASIBLE_SETUP' });",
  "      continue;",
  "    }",
  "    const riskRejected = sized.find((item) => item.requiredStopRiskMon !== null && item.requiredStopRiskMon > Number(item.limits.tradeRiskBudgetMon) + 1e-9 && !String(item.candidate.strategy || '').toUpperCase().includes('LIMIT_REACH'));",
  "    if (riskRejected) {",
  "      const rejected = riskRejected.candidate;",
  "      scanDiagnostics.push({ symbol, side: rejected.side, strategy: rejected.strategy, reason: 'MINIMUM_STOP_RISK_EXCEEDS_PER_TRADE_ALLOWANCE', requiredStopRiskMon: Number(riskRejected.requiredStopRiskMon.toFixed(4)), perTradeAllowanceMon: Number(riskRejected.limits.tradeRiskBudgetMon.toFixed(4)), remainingPortfolioAllowanceMon: Number(riskRejected.limits.remainingPortfolioRiskMon.toFixed(4)) });",
  "      const opposite = analyzeRiskAwareOppositeSetup(symbol, hist.get(symbol) || [], rejected.side, now);",
  "      if (!opposite) {",
  "        scanDiagnostics.push({ symbol, side: rejected.side === 'LONG' ? 'SHORT' : 'LONG', strategy: 'RISK_AWARE_OPPOSITE_SETUP', reason: 'NO_INDEPENDENT_OPPOSITE_BOUNCE_RECLAIM_CONFIRMED' });",
  "        continue;",
  "      }",
  "      if (group.some((item) => String(item.side || '').toUpperCase() === opposite.side)) {",
  "        scanDiagnostics.push({ symbol, side: opposite.side, strategy: opposite.strategy, reason: 'OPPOSITE_SIDE_ALREADY_HAS_AN_INDEPENDENT_CANDIDATE' });",
  "        continue;",
  "      }",
  "      const alternativeSizing = sizeForCandidate(opposite);",
  "      if (!alternativeSizing.limits.feasible) {",
  "        scanDiagnostics.push({ symbol, side: opposite.side, strategy: opposite.strategy, reason: 'OPPOSITE_SETUP_STILL_EXCEEDS_PAPER_RISK_OR_COLLATERAL_BUDGET', requiredStopRiskMon: alternativeSizing.requiredStopRiskMon === null ? null : Number(alternativeSizing.requiredStopRiskMon.toFixed(4)), perTradeAllowanceMon: Number(alternativeSizing.limits.tradeRiskBudgetMon.toFixed(4)), remainingPortfolioAllowanceMon: Number(alternativeSizing.limits.remainingPortfolioRiskMon.toFixed(4)), availablePaperMarginMon: Number(paperCash.toFixed(4)) });",
  "        continue;",
  "      }",
  "      opposite.riskAwareOriginalSide = rejected.side;",
  "      opposite.riskAwareOriginalStrategy = rejected.strategy;",
  "      opposite.riskAwareOriginalStopRiskMon = Number(riskRejected.requiredStopRiskMon.toFixed(4));",
  "      opposite.riskAwareAlternativeStopRiskMon = Number(alternativeSizing.requiredStopRiskMon.toFixed(4));",
  "      selectedRiskCandidates.push(opposite);",
  "      scanDiagnostics.push({ symbol, side: opposite.side, strategy: opposite.strategy, reason: 'RISK_AWARE_OPPOSITE_SETUP_SELECTED', originalSide: rejected.side, originalStopRiskMon: opposite.riskAwareOriginalStopRiskMon, alternativeStopRiskMon: opposite.riskAwareAlternativeStopRiskMon, perTradeAllowanceMon: Number(alternativeSizing.limits.tradeRiskBudgetMon.toFixed(4)) });",
  "      continue;",
  "    }",
  "    const blocked = sized[0];",
  "    const reason = blocked.minimumMargin === null ? 'PAPER_MARKET_MINIMUM_OR_MON_QUOTE_UNAVAILABLE' : Number(paperCash) + 1e-9 < Number(blocked.minimumMargin) ? 'PAPER_INSUFFICIENT_FREE_COLLATERAL' : blocked.requiredStopRiskMon !== null && blocked.requiredStopRiskMon > Number(blocked.limits.remainingPortfolioRiskMon) + 1e-9 ? 'PAPER_REMAINING_AGGREGATE_STOP_RISK_EXCEEDED' : 'PAPER_SIZING_NOT_FEASIBLE';",
  "    scanDiagnostics.push({ symbol, side: blocked.candidate.side, strategy: blocked.candidate.strategy, reason, requiredStopRiskMon: blocked.requiredStopRiskMon === null ? null : Number(blocked.requiredStopRiskMon.toFixed(4)), perTradeAllowanceMon: Number(blocked.limits.tradeRiskBudgetMon.toFixed(4)), remainingPortfolioAllowanceMon: Number(blocked.limits.remainingPortfolioRiskMon.toFixed(4)) });",
  "  }",
  "  candidates.splice(0, candidates.length, ...selectedRiskCandidates);"
].join("\n");

const riskAnchor = "  const adaptiveLearning = buildAdaptiveLearningProfile(paperState?.trades || [], now);";
if (!worker.includes("const initialRiskCandidates = candidates.slice();")) {
  if (worker.split(riskAnchor).length !== 2) throw new Error("Could not find the unique candidate-ranking insertion point");
  worker = worker.replace(riskAnchor, riskFilter + "\n" + riskAnchor);
}

worker = replaceOnceOrAlready(
  worker,
  'if (market.topDepthUsd < 500) return { market, reason: "Combined top-of-book notional depth is below $500." };',
  'if (market.topDepthUsd < 250) return { market, reason: "Combined top-of-book notional depth is below $250." };',
  "lower the top-of-book depth floor to $250 while retaining all other market-quality gates"
);
quality = replaceOnceOrAlready(
  quality,
  'if (depthUsd < 500) vetoes.push("TOP_DEPTH_BELOW_HARD_LIMIT");',
  'if (depthUsd < 250) vetoes.push("TOP_DEPTH_BELOW_250_HARD_LIMIT");',
  "align deterministic signal-quality depth veto"
);

quality = replaceOnceOrAlready(
  quality,
  '  return strategy.includes("LEVEL_SWEEP") ||\n    strategy.includes("SWING_REVERSAL") ||\n    strategy.includes("LIMIT_REACH_RANGE_REVERSAL");',
  '  return strategy.includes("LEVEL_SWEEP") ||\n    strategy.includes("SWING_REVERSAL") ||\n    strategy.includes("LIMIT_REACH_RANGE_REVERSAL") ||\n    strategy.includes("RISK_AWARE_OPPOSITE_SETUP");',
  "treat the risk-aware alternative as its own countertrend strategy"
);

await writeFile(workerPath, worker);
await writeFile(qualityPath, quality);
console.log("Applied risk-aware opposite-side selection and the $250 top-book depth floor; per-trade and aggregate risk budgets are unchanged.");
