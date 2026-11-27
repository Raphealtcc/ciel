export function paperDirectionalStopRiskPct(position = {}) {
  const entry = Number(position?.entryPrice ?? position?.entry);
  const stop = Number(position?.stopPrice);
  const side = String(position?.side || "").toUpperCase();
  if (entry > 0 && stop > 0 && (side === "LONG" || side === "SHORT")) {
    const adversePct = side === "LONG" ? (entry - stop) / entry * 100 : (stop - entry) / entry * 100;
    return Math.max(0, adversePct);
  }
  const recorded = Number(position?.stopRiskPct);
  if (Number.isFinite(recorded) && recorded >= 0) return recorded;
  const legacy = Number(position?.stopPct);
  return Number.isFinite(legacy) && legacy >= 0 ? legacy : null;
}
export function paperDirectionalStopRiskMon(position = {}, unknownFallbackMon = 0) {
  const margin = Number(position?.marginMon), leverage = Number(position?.leverage);
  const pct = paperDirectionalStopRiskPct(position);
  if (margin > 0 && leverage > 0 && pct !== null) return margin * leverage * pct / 100;
  return Math.max(0, Number(unknownFallbackMon) || 0);
}
