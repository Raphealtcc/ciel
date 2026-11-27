import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const workerFile = path.join(process.cwd(), 'reconstructed', 'patched-worker.js');
const moduleFile = path.join(process.cwd(), 'src', 'market-breadth.js');
let worker = await readFile(workerFile, 'utf8');
const moduleSource = (await readFile(moduleFile, 'utf8')).replace(/^export\s+/gm, '');
const runSignature = 'async function runAdvisorCycle(env, prices, now, lastTickAt, priceHistory, liveEvidence, paperStorage, coreScalpCandles = {}, coreTrendCandles = {}) {';

function replaceOnce(source, before, after, label) {
  const count = source.split(before).length - 1;
  if (count === 1) return source.replace(before, after);
  if (count === 0 && source.includes(after)) return source;
  throw new Error(label + ": expected one original anchor or an already-patched result; found " + count);
}

if (!worker.includes('function buildContinuousMarketBreadth(')) {
  worker = replaceOnce(worker, runSignature, moduleSource + "\n" + runSignature, 'insert breadth helpers');
}

const advisorStart = worker.indexOf(runSignature);
const advisorEnd = worker.indexOf('\n}\n__name(runAdvisorCycle', advisorStart);
if (advisorStart < 0 || advisorEnd < 0) throw new Error('Could not isolate runAdvisorCycle safely.');
let advisor = worker.slice(advisorStart, advisorEnd + 2);

advisor = replaceOnce(
  advisor,
  '  const symbolRotationOffset = symbols.length ? Math.floor(now / (5 * 6e4)) % symbols.length : 0;',
  [
    '  const marketBreadth = buildContinuousMarketBreadth(coreScalpData, trendEntrySymbols, now);',
    '  const marketBreadthSummary = { ...marketBreadth };',
    '  delete marketBreadthSummary.bySymbol;',
    '  const symbolRotationOffset = symbols.length ? Math.floor(now / (5 * 6e4)) % symbols.length : 0;'
  ].join('\n'),
  'calculate continuous market breadth before token strategy discovery'
);

advisor = replaceOnce(
  advisor,
  '      const candles = coreScalpData.get(sym);',
  [
    '      const candles = coreScalpData.get(sym);',
    '      for (const impulseSide of ["LONG", "SHORT"]) {',
    '        const impulse = analyzeMarketBreadthImpulse(sym, candles?.one || [], candles?.five || [], now, impulseSide, marketBreadth, scanDiagnostics);',
    '        if (impulse && impulse.confidence >= confidenceFloor) candidates.push(impulse);',
    '      }'
  ].join('\n'),
  'evaluate independent LONG and SHORT impulse discovery for every market'
);

const reviewQueueRestore = [
  '  const reviewQueueKey = "ciel:advisor:review-queue:v1";',
  '  const storedReviewQueue = await env.CIEL_STATE.get(reviewQueueKey, "json").catch(() => null);',
  '  const priorReviewItems = Array.isArray(storedReviewQueue?.items) ? storedReviewQueue.items : Array.isArray(storedReviewQueue) ? storedReviewQueue : [];',
  '  const candidateKey = (candidate) => String(candidate?.symbol || "").toUpperCase() + "|" + String(candidate?.strategy || "").toUpperCase() + "|" + String(candidate?.side || "").toUpperCase();',
  '  const currentCandidateMap = new Map();',
  '  for (const candidate of candidates) currentCandidateMap.set(candidateKey(candidate), candidate);',
  '  let queuedReviewCount = 0, expiredReviewCount = 0, driftRejectedReviewCount = 0;',
  '  for (const item of priorReviewItems) {',
  '    const candidate = item?.candidate || item;',
  '    const queuedAtMs = Number(item?.queuedAtMs || candidate?.reviewQueueQueuedAtMs || 0);',
  '    const ageMs = now - queuedAtMs;',
  '    if (!candidate || !queuedAtMs || ageMs < 0 || ageMs > 180000) { expiredReviewCount++; continue; }',
  '    const symbol = String(candidate.symbol || "").toUpperCase();',
  '    const currentPrice = Number(prices[symbol]);',
  '    const priorEntry = Number(candidate.entry);',
  '    if (!(currentPrice > 0 && priorEntry > 0)) { expiredReviewCount++; continue; }',
  '    const driftPct = Math.abs(currentPrice / priorEntry - 1) * 100;',
  '    const driftLimitPct = Math.max(0.12, Math.min(0.45, Number(candidate.stopPct || 0) * 0.35));',
  '    if (driftPct > driftLimitPct) { driftRejectedReviewCount++; continue; }',
  '    if (String(candidate.strategy || "").toUpperCase().includes("MARKET_BREADTH_IMPULSE") && marketBreadth.isConfirmed && candidate.side !== marketBreadth.direction) { driftRejectedReviewCount++; continue; }',
  '    const key = candidateKey(candidate);',
  '    const fresh = currentCandidateMap.get(key);',
  '    if (fresh) {',
  '      fresh.reviewQueueQueuedAtMs = queuedAtMs;',
  '      fresh.reviewQueueAgeMs = ageMs;',
  '    } else {',
  '      const symbolBreadth = marketBreadth.bySymbol?.[symbol];',
  '      currentCandidateMap.set(key, { ...candidate, entry: currentPrice, reviewQueueQueuedAtMs: queuedAtMs, reviewQueueAgeMs: ageMs, marketBreadth: { ...(candidate.marketBreadth || {}), direction: marketBreadth.direction, alignedCount: marketBreadth.alignedCount, marketCount: marketBreadth.marketCount, breadthPct: marketBreadth.breadthPct, acceleratingCount: marketBreadth.acceleratingCount, isAccelerating: marketBreadth.isAccelerating, return3mPct: symbolBreadth?.return3mPct ?? candidate.marketBreadth?.return3mPct ?? null, accelerationPct: symbolBreadth?.accelerationPct ?? candidate.marketBreadth?.accelerationPct ?? null } });',
  '      queuedReviewCount++;',
  '    }',
  '  }',
  '  candidates.splice(0, candidates.length, ...currentCandidateMap.values());',
  '  if (queuedReviewCount || expiredReviewCount || driftRejectedReviewCount) scanDiagnostics.push({ reason: "REVIEW_QUEUE_RESTORED", carried: queuedReviewCount, expired: expiredReviewCount, priceDriftRejected: driftRejectedReviewCount });'
].join('\n');
advisor = replaceOnce(advisor, '  candidates.sort((x, y) => eventIntel?.marketImpact === "BROAD_RISK_OFF" ? Number(y.side === "SHORT") - Number(x.side === "SHORT") || y.confidence - x.confidence : y.confidence - x.confidence);', reviewQueueRestore + '\n  candidates.sort((x, y) => { const boost = (c) => (marketBreadth.isConfirmed && c.side === marketBreadth.direction ? (marketBreadth.isAccelerating ? 0.07 : 0.05) : marketBreadth.direction === "MIXED" && eventIntel?.marketImpact === "BROAD_RISK_OFF" && c.side === "SHORT" ? 0.04 : 0) + Math.min(0.10, Math.max(0, Number(c.reviewQueueAgeMs) || 0) / 60000 * 0.035); return (Number(y.confidence) || 0) + boost(y) - ((Number(x.confidence) || 0) + boost(x)); });', 'restore deferred candidates and rank with breadth plus queue age');

advisor = replaceOnce(
  advisor,
  'return (Number(b.confidence) || 0) + adaptiveStrategyPriority(b) - ((Number(a.confidence) || 0) + adaptiveStrategyPriority(a));',
  'const boost = (c) => (marketBreadth.isConfirmed && c.side === marketBreadth.direction ? (marketBreadth.isAccelerating ? 0.07 : 0.05) : 0) + Math.min(0.12, Math.max(0, Number(c.reviewQueueAgeMs) || 0) / 60000 * 0.04); return (Number(b.confidence) || 0) + adaptiveStrategyPriority(b) + boost(b) - ((Number(a.confidence) || 0) + adaptiveStrategyPriority(a) + boost(a));',
  'give carried candidates a bounded fairness boost during per-symbol risk selection'
);

advisor = replaceOnce(
  advisor,
  'const scanSnapshot = { at: now, scanStatus:',
  'const scanSnapshot = { at: now, marketBreadth: marketBreadthSummary, reviewQueue: { carried: queuedReviewCount, expired: expiredReviewCount, priceDriftRejected: driftRejectedReviewCount }, scanStatus:',
  'include breadth and queue telemetry in the scan snapshot'
);
advisor = replaceOnce(
  advisor,
  'diagnosticCount: scanDiagnostics.length }));',
  'diagnosticCount: scanDiagnostics.length, marketBreadth: marketBreadthSummary, queuedCandidates: queuedReviewCount }));',
  'include breadth and queue telemetry in scan logs'
);

advisor = replaceOnce(advisor, '  let forecastChecks = 0;\n  let proposalCountThisCycle = 0;', '  let expensiveReviewChecks = 0;\n  let proposalCountThisCycle = 0;\n  const deferredReviewCandidates = [];', 'initialize the carried review queue');
advisor = replaceOnce(advisor, '  const maxProposalsPerCycle = 5;\n  for (const candidate of candidates) {', '  const maxProposalsPerCycle = 5;\n  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {\n    const candidate = candidates[candidateIndex];', 'track unprocessed candidate positions for proposal-budget deferral');
advisor = replaceOnce(advisor, '    const cooldownMs = trendCooldownMs;', '    const cooldownMs = String(candidate.strategy || "").toUpperCase().includes("MARKET_BREADTH_IMPULSE") ? 3 * 6e4 : trendCooldownMs;', 'allow distinct breadth-impulse triggers to be reviewed without the 30-minute strategy cooldown');
advisor = replaceOnce(
  advisor,
  '    const priorReviewAt = Number(await env.CIEL_STATE.get(reviewCooldownKey)) || 0;\n    if (candidate.reversalRequestId) {',
  '    const priorReviewAt = Number(await env.CIEL_STATE.get(reviewCooldownKey)) || 0;\n    let reversalReviewCooldownKey = null;\n    if (candidate.reversalRequestId) {',
  'declare the reversal cooldown key outside its conditional block'
);
advisor = replaceOnce(
  advisor,
  '      const reversalReviewCooldownKey = "ciel:advisor:review:reversal:" + candidate.reversalRequestId;',
  '      reversalReviewCooldownKey = "ciel:advisor:review:reversal:" + candidate.reversalRequestId;',
  'retain reversal cooldown key through the expensive-review gate'
);
advisor = replaceOnce(
  advisor,
  '      await env.CIEL_STATE.put(reversalReviewCooldownKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);\n',
  '',
  'do not stamp reversal cooldown before a deferred candidate is reviewed'
);

advisor = replaceOnce(
  advisor,
  '    reviewerMarket.marketBreadth = liveEvidence?.[candidate.symbol]?.marketBreadth || null;',
  '    reviewerMarket.marketBreadth = liveEvidence?.[candidate.symbol]?.marketBreadth || { ...marketBreadthSummary, symbol: candidate.symbol, symbolReturn3mPct: marketBreadth.bySymbol?.[candidate.symbol]?.return3mPct ?? null, symbolAccelerationPct: marketBreadth.bySymbol?.[candidate.symbol]?.accelerationPct ?? null, candidateEvidence: candidate.marketBreadth || null };',
  'retain the locally calculated breadth evidence for the reviewer'
);
advisor = replaceOnce(
  advisor,
  '    if (!isScalpMode) {\n      if (forecastChecks >= 10) {\n        recordCandidateReview(candidate, "REVIEW_CAP", "MAX_FORECAST_CHECKS_PER_CYCLE", { forecastChecks, limit: 10 });\n        continue;\n      }\n      forecastChecks++;\n    }\n    const forecast = forecastWithCloudflareStats(candidate.symbol, hist.get(candidate.symbol) || [], now);',
  '    const forecast = forecastWithCloudflareStats(candidate.symbol, hist.get(candidate.symbol) || [], now);',
  'remove the artificial cap from cheap local statistical forecasts'
);

advisor = replaceOnce(
  advisor,
  '    await env.CIEL_STATE.put(reviewCooldownKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);\n    const reviewed = candidate.strategy ===',
  '    const reviewed = candidate.strategy ===',
  'move standard cooldown write until after the expensive-review budget is granted'
);
advisor = replaceOnce(
  advisor,
  '    const reviewed = candidate.strategy ===',
  '    const deterministicLocalReview = candidate.strategy === "5M_TREND_CONTINUATION+BREAKOUT_RETEST" || candidate.strategy === "5M_TREND+1M_PULLBACK+RECLAIM";\n    if (!deterministicLocalReview && expensiveReviewChecks >= 10) {\n      deferredReviewCandidates.push({ candidate, queuedAtMs: Number(candidate.reviewQueueQueuedAtMs) || now });\n      recordCandidateReview(candidate, "REVIEW_QUEUE", "EXPENSIVE_REVIEW_BUDGET_DEFERRED", { expensiveReviewChecks, limit: 10 });\n      continue;\n    }\n    if (!deterministicLocalReview) expensiveReviewChecks++;\n    if (reversalReviewCooldownKey) await env.CIEL_STATE.put(reversalReviewCooldownKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);\n    else await env.CIEL_STATE.put(reviewCooldownKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);\n    const reviewed = candidate.strategy ===',
  'allocate review budget before writing normal or reversal cooldowns'
);

advisor = replaceOnce(
  advisor,
  '    if (proposalCountThisCycle >= maxProposalsPerCycle) break;',
  '    if (proposalCountThisCycle >= maxProposalsPerCycle) {\n      for (const pendingCandidate of candidates.slice(candidateIndex + 1)) {\n        deferredReviewCandidates.push({ candidate: pendingCandidate, queuedAtMs: Number(pendingCandidate.reviewQueueQueuedAtMs) || now });\n        recordCandidateReview(pendingCandidate, "REVIEW_QUEUE", "PROPOSAL_BUDGET_DEFERRED", { limit: maxProposalsPerCycle });\n      }\n      break;\n    }',
  'carry remaining candidates forward when the five-proposal safety throttle is reached'
);

const queuePersist = [
  '  const nextReviewQueueByKey = new Map();',
  '  for (const item of deferredReviewCandidates) {',
  '    const candidate = item?.candidate;',
  '    if (!candidate || !candidate.symbol || !candidate.side || !candidate.strategy) continue;',
  '    const key = candidateKey(candidate);',
  '    const queuedAtMs = Number(item.queuedAtMs) || now;',
  '    const prior = nextReviewQueueByKey.get(key);',
  '    if (!prior || queuedAtMs < prior.queuedAtMs) nextReviewQueueByKey.set(key, { candidate, queuedAtMs });',
  '  }',
  '  const nextReviewQueue = [...nextReviewQueueByKey.values()].filter((item) => now - item.queuedAtMs <= 180000).slice(0, 72);',
  '  await env.CIEL_STATE.put(reviewQueueKey, JSON.stringify({ version: 1, updatedAtMs: now, items: nextReviewQueue }), { expirationTtl: 300 }).catch((error) => console.error("CIEL review queue persistence failed: " + String(error?.message || error).slice(0, 160)));'
].join('\n');
advisor = replaceOnce(advisor, '  const reviewReasonCounts = {};', queuePersist + '\n  const reviewReasonCounts = {};', 'persist deferred candidates for the next scan cycle');
advisor = replaceOnce(
  advisor,
  'proposalCount: proposalCountThisCycle, reasonCounts: reviewReasonCounts, candidates:',
  'proposalCount: proposalCountThisCycle, expensiveReviewChecks, deferredCandidateCount: nextReviewQueue.length, reasonCounts: reviewReasonCounts, candidates:',
  'surface queue size in review diagnostics'
);

const reviewBudgetGateIndex = advisor.indexOf('if (!deterministicLocalReview && expensiveReviewChecks >= 10)');
const normalCooldownWriteIndex = advisor.indexOf('await env.CIEL_STATE.put(reviewCooldownKey, String(now)');
const reversalCooldownWriteIndex = advisor.indexOf('await env.CIEL_STATE.put(reversalReviewCooldownKey, String(now)');
if (reviewBudgetGateIndex < 0 || normalCooldownWriteIndex < reviewBudgetGateIndex || reversalCooldownWriteIndex < reviewBudgetGateIndex) {
  throw new Error('Deferred candidates would be cooldown-blocked before their next review; refusing to write Worker source.');
}

worker = worker.slice(0, advisorStart) + advisor + worker.slice(advisorEnd + 2);
await writeFile(workerFile, worker);
console.log('Applied continuous 18-market breadth, independent LONG/SHORT 1m impulse discovery, and a TTL-bound fair review queue. Existing per-trade/aggregate risk limits, market feeds, D1 schema, bindings and trading switches are unchanged.');
