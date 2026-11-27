const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

export function resolveAdaptivePositionProfile({ strategy, strategyName, strategyId, strategyKey, mode, timeframe } = {}) {
  const strategyIdentity = [strategy, strategyName, strategyId, strategyKey]
    .map((value) => String(value || "").toUpperCase()).join(" ");
  const modeIdentity = [mode, timeframe]
    .map((value) => String(value || "").toUpperCase()).join(" ");
  if (strategyIdentity.includes("LIMIT_REACH")) return "LIMIT_REACH";
  const oneMinute = /1M|ONE_MINUTE|MOMENTUM|CORE_PULLBACK_SCALP|RANGE_SCALP|TREND_PULLBACK_ENTRY/.test(strategyIdentity);
  const higherTimeframe = /1H|60M|HOURLY|MULTI_MARKET_LEVEL_SWEEP_RECLAIM|SWING|POSITIONAL|STRUCTURE/.test(strategyIdentity);
  if (higherTimeframe) return "STRUCTURE";
  if (oneMinute) return "SCALP";
  if (/TREND_HOLD|SWING|POSITIONAL|STRUCTURE/.test(modeIdentity)) return "STRUCTURE";
  if (/5M|FIVE_MINUTE|SCALP/.test(strategyIdentity)) return "SCALP";
  return "DEFAULT";
}

/** Shared, deterministic market-aware position manager. Prices are decimal units. */
export function evaluateAdaptiveMarketPosition({
  side, entryPrice, currentPrice, stopPrice = 0, targetPrice = 0,
  state = {}, now = Date.now(), liquidityImbalance = false,
  sampleIntervalMs = 45_000, sampleLimit = 16, trailProfile = "DEFAULT",
} = {}) {
  const direction = String(side || "LONG").toUpperCase() === "SHORT" ? -1 : 1;
  const profile = String(trailProfile || "DEFAULT").toUpperCase();
  const limitReachProfile = profile === "LIMIT_REACH";
  const scalpProfile = profile === "SCALP";
  const trendProfile = profile === "TREND" || profile === "STRUCTURE";
  if (!finitePositive(entryPrice) || !finitePositive(currentPrice)) {
    return { action: "HOLD", reason: "ADAPTIVE_INPUT_INCOMPLETE", state };
  }
  const entry = Number(entryPrice), price = Number(currentPrice);
  const emergencyStop = Number(stopPrice) || 0;
  if (emergencyStop > 0 && (direction === 1 ? price <= emergencyStop : price >= emergencyStop)) {
    return { action: "CLOSE", reason: "HARD_STOP_TRIGGERED", reverseConfirmed: false, state };
  }
  const history = Array.isArray(state.history)
    ? state.history.filter((x) => Number(x?.at) > 0 && finitePositive(x?.price)).slice(-Math.max(8, sampleLimit))
    : [];
  const last = history[history.length - 1];
  if (!last || Number(now) - Number(last.at) >= sampleIntervalMs) history.push({ at: Number(now), price });
  if (history.length > sampleLimit) history.splice(0, history.length - sampleLimit);
  const values = history.map((x) => Number(x.price));
  const recent = values.slice(-8);
  const highWaterPrice = Math.max(Number(state.highWaterPrice) || price, price);
  const lowWaterPrice = Math.min(Number(state.lowWaterPrice) > 0 ? Number(state.lowWaterPrice) : price, price);
  const nextState = {
    version: 1, history, highWaterPrice, lowWaterPrice, updatedAt: Number(now),
    targetExtended: state.targetExtended === true,
    maxHoldExtensions: Math.max(0, Number(state.maxHoldExtensions) || 0),
  };
  if (recent.length < 4) return { action: "HOLD", reason: "ADAPTIVE_WARMUP", samples: recent.length, state: nextState };

  const pctChange = (a, b) => b > 0 ? (a / b - 1) * 100 : 0;
  const stepReturns = [];
  for (let i = 1; i < recent.length; i++) stepReturns.push(Math.abs(pctChange(recent[i], recent[i - 1])));
  const atrProxyPct = stepReturns.length ? stepReturns.reduce((sum, x) => sum + x, 0) / stepReturns.length : 0;
  const trendPct = pctChange(recent[recent.length - 1], recent[0]);
  const momentumPct = pctChange(price, values[Math.max(0, values.length - 4)]);
  const signedTrendPct = direction * trendPct;
  const signedMomentumPct = direction * momentumPct;
  const mean = recent.reduce((sum, x) => sum + x, 0) / recent.length;
  const priceAgainstMean = direction * pctChange(price, mean) < 0;
  const n = recent.length;
  const structureAgainst = n >= 4 && direction * (recent[n - 1] - recent[n - 2]) < 0 && direction * (recent[n - 2] - recent[n - 3]) < 0;
  const adverseTrend = signedTrendPct < -Math.max(atrProxyPct * 1.2, 0.035);
  const adverseMomentum = signedMomentumPct < -Math.max(atrProxyPct * 0.75, 0.025);
  const closeScore = [adverseTrend, adverseMomentum, priceAgainstMean, structureAgainst, liquidityImbalance].filter(Boolean).length;
  const favourablePct = direction * pctChange(price, entry);
  const peakFavourablePct = Math.max(Number(state.peakFavourablePct) || 0,
    direction * pctChange(direction === 1 ? highWaterPrice : lowWaterPrice, entry));
  const givebackPct = Math.max(0, peakFavourablePct - favourablePct);
  const target = Number(targetPrice) || 0, stop = Number(stopPrice) || 0;
  const targetDistancePct = target > 0 ? Math.abs(pctChange(target, entry)) : 0;
  const stopDistancePct = stop > 0 ? Math.abs(pctChange(stop, entry)) : 0;
  const adverseMovePct = Math.max(0, -favourablePct);
  const maxAdversePct = Math.max(Number(state.maxAdversePct) || 0, Math.max(0, -direction * pctChange(direction === 1 ? lowWaterPrice : highWaterPrice, entry)));
  nextState.peakFavourablePct = peakFavourablePct;
  nextState.maxAdversePct = maxAdversePct;
  nextState.metrics = { trendPct, momentumPct, atrProxyPct, favourablePct, peakFavourablePct, maxAdversePct, givebackPct,
    closeScore, adverseTrend, adverseMomentum, priceAgainstMean, structureAgainst };

  const stopHit = stop > 0 && (direction === 1 ? price <= stop : price >= stop);
  if (stopHit) return { action: "CLOSE", reason: "HARD_STOP_TRIGGERED", reverseConfirmed: false, ...nextState.metrics, state: nextState };

  const targetNear = targetDistancePct > 0 && peakFavourablePct >= targetDistancePct * 0.75;
  const trendStillHealthy = signedTrendPct > Math.max(atrProxyPct * 0.7, 0.025) && signedMomentumPct > 0 && closeScore <= 1;
  if (!limitReachProfile && !scalpProfile && targetNear && trendStillHealthy && !nextState.targetExtended) {
    const extendedTarget = entry * (1 + direction * (targetDistancePct * 1.75) / 100);
    if (finitePositive(extendedTarget) && extendedTarget !== target) {
      nextState.targetExtended = true;
      return { action: "UPDATE_LEVELS", reason: "TREND_CONTINUATION_TARGET_EXTENSION", stopPrice: stop,
        targetPrice: extendedTarget, targetExtended: true, reverseConfirmed: false, ...nextState.metrics, state: nextState };
    }
  }

  const adverseStreak = (() => {
    let count = 0;
    for (let i = recent.length - 1; i > 0; i--) {
      if (direction * (recent[i] - recent[i - 1]) < 0) count++;
      else break;
    }
    return count;
  })();
  nextState.adverseStreak = adverseStreak;
  nextState.metrics.adverseStreak = adverseStreak;
  const targetHit = target > 0 && (direction === 1 ? price >= target : price <= target);
  if ((limitReachProfile || scalpProfile) && targetHit) {
    return { action: "CLOSE", reason: "TAKE_PROFIT_TRIGGERED", reverseConfirmed: false, ...nextState.metrics, state: nextState };
  }

  if (scalpProfile) {
    const scalpProfitArmPct = Math.max(atrProxyPct * 1.6, 0.06);
    const scalpGivebackTriggerPct = Math.max(atrProxyPct * 1.0, peakFavourablePct * 0.20, 0.04);
    const netProfitableNow = favourablePct > 0.06; // 3 bps estimated fee per side; do not call a losing/breakeven exit profit protection.
    const scalpProfitFading = netProfitableNow && history.length >= 5 && peakFavourablePct >= scalpProfitArmPct &&
      givebackPct >= scalpGivebackTriggerPct && closeScore >= 2 &&
      (signedMomentumPct <= 0 || adverseStreak >= 2) &&
      (adverseTrend || adverseMomentum || structureAgainst);
    if (scalpProfitFading) {
      return { action: "CLOSE", reason: "SCALP_PROFIT_CAPTURE", reverseConfirmed: false, ...nextState.metrics, state: nextState };
    }
    const scalpLossTriggerPct = Math.max(atrProxyPct * 1.5, 0.06);
    const scalpContinuationFailed = history.length >= 5 && favourablePct < 0 &&
      adverseMovePct >= scalpLossTriggerPct && closeScore >= 2 && adverseStreak >= 2 &&
      (adverseTrend || adverseMomentum);
    if (scalpContinuationFailed) {
      return { action: "CLOSE", reason: "SCALP_CONTINUATION_FAILED", reverseConfirmed: false, ...nextState.metrics, state: nextState };
    }
  }

  const profitArmPct = targetDistancePct > 0
    ? Math.max(targetDistancePct * 0.45, atrProxyPct * 3.5, 0.20)
    : Math.max(0.30, atrProxyPct * 4.0);
  const profitReversal = netProfitableNow && history.length >= 10 && peakFavourablePct >= profitArmPct &&
    givebackPct >= Math.max(0.20, peakFavourablePct * 0.45, atrProxyPct * 2.5) &&
    adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst &&
    closeScore >= 4 && adverseStreak >= 3 &&
    (!limitReachProfile || (targetDistancePct > 0 && favourablePct >= targetDistancePct * 0.70));
  if (profitReversal) {
    const reverseConfirmed = adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst && history.length >= 12 && adverseStreak >= 4;
    return { action: "CLOSE", reason: "ADAPTIVE_PROFIT_REVERSAL", reverseConfirmed, ...nextState.metrics, state: nextState };
  }
  const lossCut = stopDistancePct > 0 && history.length >= 12 && closeScore >= 4 &&
    adverseMovePct >= Math.max(stopDistancePct * 0.65, atrProxyPct * 4.0, 0.25) &&
    adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst && adverseStreak >= 4;
  if (lossCut) {
    const reverseConfirmed = priceAgainstMean && structureAgainst && history.length >= 14 && adverseStreak >= 5;
    return { action: "CLOSE", reason: "ADAPTIVE_ADVERSE_CUT", reverseConfirmed, ...nextState.metrics, stopDistancePct, state: nextState };
  }

  if (targetHit) return { action: "CLOSE", reason: "TAKE_PROFIT_TRIGGERED", reverseConfirmed: false, ...nextState.metrics, state: nextState };

  // Give healthy trends more room; tighten only after measurable deterioration.
  // This is a protective stop adjustment, not a forced time-based exit.
  let proposedStop = stop;
  const trailingArmPct = scalpProfile
    ? Math.max(stopDistancePct * 0.35, atrProxyPct * 1.8, 0.08)
    : limitReachProfile ? Math.max(stopDistancePct * 0.50, atrProxyPct * 3.5)
    : trendProfile ? Math.max(stopDistancePct * 0.90, atrProxyPct * 5.0, 0.55)
    : Math.max(stopDistancePct * 0.60, atrProxyPct * 4.0, 0.35);
  const trailingArmed = peakFavourablePct >= trailingArmPct;
  let weakening = false;
  if (trailingArmed && atrProxyPct > 0) {
    weakening = closeScore >= (scalpProfile ? 2 : trendProfile ? 3 : 2) ||
      adverseStreak >= (scalpProfile ? 2 : trendProfile ? 3 : 2);
    const trailMultiplier = scalpProfile ? (weakening ? 1.8 : 2.6)
      : limitReachProfile ? (weakening ? 3.0 : 4.2)
      : trendProfile ? (weakening ? 4.0 : 5.0) : (weakening ? 3.4 : 4.4);
    const trailFloorPct = scalpProfile ? (weakening ? 0.05 : 0.07)
      : limitReachProfile ? (weakening ? 0.12 : 0.16)
      : trendProfile ? (weakening ? 0.28 : 0.34) : (weakening ? 0.16 : 0.20);
    const trailCapPct = scalpProfile ? Math.max(weakening ? 0.10 : 0.14, stopDistancePct * (weakening ? 0.45 : 0.60))
      : limitReachProfile ? Math.max(weakening ? 0.20 : 0.28, stopDistancePct * (weakening ? 0.90 : 1.10))
      : trendProfile ? Math.max(weakening ? 0.40 : 0.55, stopDistancePct * (weakening ? 1.05 : 1.35))
      : Math.max(weakening ? 0.22 : 0.30, stopDistancePct * (weakening ? 0.85 : 1.0));
    const trailDistancePct = clamp(atrProxyPct * trailMultiplier, trailFloorPct, trailCapPct);
    const candidateStop = direction === 1
      ? highWaterPrice * (1 - trailDistancePct / 100)
      : lowWaterPrice * (1 + trailDistancePct / 100);
    const tightens = stop <= 0 || (direction === 1
      ? candidateStop > stop && candidateStop < price
      : candidateStop < stop && candidateStop > price);
    if (tightens) proposedStop = candidateStop;
  }
  if (proposedStop > 0 && proposedStop !== stop) {
    return { action: "UPDATE_LEVELS", reason: scalpProfile
      ? (weakening ? "SCALP_MOMENTUM_WEAKENING_TRAIL" : "SCALP_CONTINUATION_TRAIL")
      : weakeningTrailReason(closeScore, adverseStreak), stopPrice: proposedStop,
      targetPrice: target, targetExtended: nextState.targetExtended, reverseConfirmed: false, ...nextState.metrics, state: nextState };
  }
  return { action: "HOLD", reason: closeScore >= 2 ? "ADVERSE_MARKET_WATCH" : "ADAPTIVE_TREND_INTACT", reverseConfirmed: false, ...nextState.metrics, state: nextState };
}

function weakeningTrailReason(closeScore, adverseStreak) {
  return closeScore >= 2 || adverseStreak >= 2
    ? "WEAKENING_TREND_PROTECTIVE_TRAIL"
    : "PATIENT_TREND_TRAILING_STOP";
}
