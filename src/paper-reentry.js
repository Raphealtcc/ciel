const LOSS_EXIT_REASONS = new Set([
  "EMERGENCY_STOP_LOSS",
  "ADAPTIVE_ADVERSE_CUT",
  "MARKET_REVERSAL_EXIT",
]);

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Stops rapid re-entry into the same failed paper setup when KV cooldown writes
 * are unavailable. A materially displaced price is treated as a new setup.
 */
export function shouldSuppressRecentPaperReentry({
  trades,
  candidate,
  now = Date.now(),
  cooldownMs = 10 * 60_000,
  minimumRearmPct = 0.35,
  maximumRearmPct = 1.0,
} = {}) {
  const symbol = String(candidate?.symbol || "").trim().toUpperCase();
  const side = String(candidate?.side || "").trim().toUpperCase();
  const strategy = String(candidate?.strategy || "").trim().toUpperCase();
  const entry = Number(candidate?.entry);
  const timestamp = Number(now);

  if (!symbol || !["LONG", "SHORT"].includes(side) || !strategy ||
      !(entry > 0) || !Number.isFinite(timestamp) ||
      !Array.isArray(trades)) {
    return { suppress: false, reason: "REENTRY_COOLDOWN_INPUT_INCOMPLETE" };
  }

  const recentLoss = trades
    .filter((trade) =>
      trade &&
      trade.status === "CLOSED" &&
      String(trade.symbol || "").toUpperCase() === symbol &&
      String(trade.side || "").toUpperCase() === side &&
      String(trade.strategy || "").toUpperCase() === strategy &&
      LOSS_EXIT_REASONS.has(String(trade.closeReason || "").toUpperCase()) &&
      Number(trade.netPnlMon) < 0 &&
      Number(trade.closedAtMs) > 0 &&
      Number(trade.entryPrice) > 0
    )
    .sort((a, b) => Number(b.closedAtMs) - Number(a.closedAtMs))[0];

  if (!recentLoss) return { suppress: false, reason: "NO_RECENT_MATCHING_LOSS" };

  const ageMs = timestamp - Number(recentLoss.closedAtMs);
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= cooldownMs) {
    return { suppress: false, reason: "REENTRY_COOLDOWN_EXPIRED", ageMs };
  }

  if (strategy.includes("LIMIT_REACH")) {
    const rejectionAtMs = Number(candidate?.rejectionAtMs);
    const closedAtMs = Number(recentLoss.closedAtMs);
    const recentConfirmedRejection =
      candidate?.edgeRejectionConfirmed === true &&
      Number.isFinite(rejectionAtMs) &&
      rejectionAtMs > timestamp - 5 * 60_000 &&
      rejectionAtMs <= timestamp;
    if (recentConfirmedRejection) {
      return {
        suppress: false,
        reason: "PAPER_LIMIT_REACH_RECENT_CONFIRMED_REJECTION",
        ageMs,
        rejectionAtMs,
        priorCloseAtMs: closedAtMs,
      };
    }
  }

  const displacementPct = Math.abs(entry / Number(recentLoss.entryPrice) - 1) * 100;
  const previousStopPct = Number(recentLoss.stopPct);
  const rearmPct = clamp(
    Math.max(minimumRearmPct, Number.isFinite(previousStopPct) ? previousStopPct : minimumRearmPct),
    minimumRearmPct,
    maximumRearmPct,
  );
  const suppress = displacementPct < rearmPct;

  return {
    suppress,
    reason: suppress ? "PAPER_RECENT_LOSING_STOP_REENTRY_COOLDOWN" : "PAPER_SETUP_PRICE_REARMED",
    ageMs,
    displacementPct,
    rearmPct,
    priorSignalId: recentLoss.signalId || null,
    priorCloseReason: recentLoss.closeReason,
  };
}
