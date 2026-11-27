export function comparePaperRiskCandidates(a, b, strategyPriority = () => 0) {
  const score = (candidate) =>
    (Number(candidate?.confidence) || 0) +
    (Number(typeof strategyPriority === "function" ? strategyPriority(candidate) : 0) || 0);
  const scoreDifference = score(b) - score(a);
  if (scoreDifference !== 0) return scoreDifference;
  return String(a?.symbol || "").localeCompare(String(b?.symbol || ""));
}

export function prioritizePaperRiskStrategies(strategies) {
  // Kept for compatibility with older bundles; caller owns the rotating order.
  return Array.isArray(strategies) ? strategies.slice() : [];
}
