const LIMIT_REACH_STRATEGY = "LIMIT_REACH_RANGE_REVERSAL";

export function comparePaperRiskCandidates(a, b, strategyPriority = () => 0) {
  const aLimitReach = String(a?.strategy || "").toUpperCase() === LIMIT_REACH_STRATEGY;
  const bLimitReach = String(b?.strategy || "").toUpperCase() === LIMIT_REACH_STRATEGY;
  if (aLimitReach !== bLimitReach) return aLimitReach ? -1 : 1;

  const score = (candidate) =>
    (Number(candidate?.confidence) || 0) +
    (Number(typeof strategyPriority === "function" ? strategyPriority(candidate) : 0) || 0);
  const scoreDifference = score(b) - score(a);
  if (scoreDifference !== 0) return scoreDifference;

  return String(a?.symbol || "").localeCompare(String(b?.symbol || ""));
}

export function prioritizePaperRiskStrategies(strategies) {
  const ordered = Array.isArray(strategies) ? strategies.slice() : [];
  const index = ordered.indexOf(LIMIT_REACH_STRATEGY);
  if (index <= 0) return ordered;
  ordered.splice(index, 1);
  ordered.unshift(LIMIT_REACH_STRATEGY);
  return ordered;
}
