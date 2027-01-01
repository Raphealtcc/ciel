const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

export function resolveAdaptivePositionProfile({ strategy, strategyName, strategyId, strategyKey, mode, timeframe } = {}) {
  const strategyIdentity = [strategy, strategyName, strategyId, strategyKey]
    .map((value) => String(value || "").toUpperCase()).join(" ");
  const modeIdentity = [mode, timeframe]
    .map((value) => String(value || "").toUpperCase()).join(" ");
  const higherTimeframe = /MULTIDAY_TREND_FOLLOWING|1H_TREND\+5M_PULLBACK\+RECLAIM|1H|60M|HOURLY|MULTI_MARKET_LEVEL_SWEEP_RECLAIM|SWING|POSITIONAL|STRUCTURE/.test(strategyIdentity);
  if (higherTimeframe) return "STRUCTURE";
  const shortTerm = /1M|ONE_MINUTE|5M|FIVE_MINUTE|MOMENTUM|PULLBACK|RECLAIM|BREAKOUT|LIMIT_REACH|CORE_PULLBACK_SCALP|RANGE_SCALP|TREND_PULLBACK_ENTRY/.test(strategyIdentity + " " + modeIdentity);
  if (shortTerm) return "DEFAULT";
  if (/TREND_HOLD|SWING|POSITIONAL|STRUCTURE/.test(modeIdentity)) return "STRUCTURE";
  return "DEFAULT";
}

/** Strategy-aware sampling for the two enabled long-hold strategies. */
export function resolveAdaptivePositionSampling({ strategy, profile } = {}) {
  const key = String(strategy || "").toUpperCase();
  if (String(profile || "").toUpperCase() !== "STRUCTURE") return null;
  if (key === "MULTIDAY_TREND_FOLLOWING") {
    return { sampleLimit: 168, sampleIntervalMs: 60 * 60_000 };
  }
  if (key === "1H_TREND+5M_PULLBACK+RECLAIM") {
    return { sampleLimit: 72, sampleIntervalMs: 5 * 60_000 };
  }
  return { sampleLimit: 24, sampleIntervalMs: 180_000 };
}


/** Profitable positions have their own exit policy; they never use the losing-trade cut. */
export function evaluatePositivePositionHandler({
  netProfitableNow, trendProfile = false, sampleIntervalMs = 45_000,
  historyLength = 0, peakFavourablePct = 0, profitArmPct = 0,
  givebackPct = 0, atrProxyPct = 0, closeScore = 0,
  adverseTrend = false, adverseMomentum = false, priceAgainstMean = false,
  structureAgainst = false, adverseStreak = 0, metrics = {}, state = {},
} = {}) {
  if (netProfitableNow !== true) return null;
  const multiDay = trendProfile && Number(sampleIntervalMs) >= 60 * 60_000;
  const minimumHistory = trendProfile ? (multiDay ? 48 : 36) : 10;
  const minimumStreak = trendProfile ? (multiDay ? 8 : 12) : 3;
  const givebackThreshold = trendProfile
    ? Math.max(0.35, peakFavourablePct * 0.45, atrProxyPct * 3.5)
    : Math.max(0.20, peakFavourablePct * 0.45, atrProxyPct * 2.5);
  const confirmed = historyLength >= minimumHistory &&
    peakFavourablePct >= profitArmPct &&
    givebackPct >= givebackThreshold &&
    closeScore >= (trendProfile ? 4 : 3) &&
    adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst &&
    adverseStreak >= minimumStreak;
  if (!confirmed) return null;
  const reverseConfirmed = historyLength >= (trendProfile ? (multiDay ? 72 : 48) : 12) &&
    adverseStreak >= (trendProfile ? (multiDay ? 12 : 18) : 4);
  return {
    action: "CLOSE",
    reason: trendProfile ? "STRUCTURAL_PROFIT_REVERSAL_CONFIRMED" : "ADAPTIVE_PROFIT_REVERSAL",
    reverseConfirmed,
    ...metrics,
    state,
  };
}

/** Losing positions have a separate thesis-failure policy; hard stops are checked first. */
export function evaluateNegativePositionHandler({
  currentNetProfitPct, trendProfile = false, sampleIntervalMs = 45_000,
  historyLength = 0, stopDistancePct = 0, atrProxyPct = 0, adverseMovePct = 0,
  closeScore = 0, adverseTrend = false, adverseMomentum = false,
  priceAgainstMean = false, structureAgainst = false, adverseStreak = 0,
  metrics = {}, state = {},
} = {}) {
  if (!(Number(currentNetProfitPct) <= 0)) return null;
  if (trendProfile) {
    const multiDay = Number(sampleIntervalMs) >= 60 * 60_000;
    const minimumHistory = multiDay ? 48 : 36;
    const minimumStreak = multiDay ? 8 : 12;
    const lossThreshold = Math.max(
      stopDistancePct * (multiDay ? 0.85 : 0.75),
      atrProxyPct * (multiDay ? 5.5 : 4.5),
      multiDay ? 0.65 : 0.35,
    );
    const thesisInvalidated = historyLength >= minimumHistory &&
      closeScore >= 4 && adverseMovePct >= lossThreshold &&
      adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst &&
      adverseStreak >= minimumStreak;
    return thesisInvalidated ? {
      action: "CLOSE",
      reason: "STRUCTURAL_THESIS_INVALIDATED",
      reverseConfirmed: false,
      ...metrics,
      stopDistancePct,
      state,
    } : null;
  }
  const lossCut = stopDistancePct > 0 && historyLength >= 12 && closeScore >= 4 &&
    adverseMovePct >= Math.max(stopDistancePct * 0.65, atrProxyPct * 4.0, 0.25) &&
    adverseTrend && adverseMomentum && priceAgainstMean && structureAgainst &&
    adverseStreak >= 4;
  return lossCut ? {
    action: "CLOSE",
    reason: "ADAPTIVE_ADVERSE_CUT",
    reverseConfirmed: false,
    ...metrics,
    stopDistancePct,
    state,
  } : null;
}

/** Shared, deterministic market-aware position manager. Prices are decimal units. */
export function evaluateAdaptiveMarketPosition({
  side, entryPrice, currentPrice, stopPrice = 0, targetPrice = 0,
  state = {}, now = Date.now(), liquidityImbalance = false,
  sampleIntervalMs = 45_000, sampleLimit = 16, trailProfile = "DEFAULT",
} = {}) {
  const direction = String(side || "LONG").toUpperCase() === "SHORT" ? -1 : 1;
  const profile = String(trailProfile || "DEFAULT").toUpperCase();
  const trendProfile = profile === "TREND" || profile === "STRUCTURE";
  if (!finitePositive(entryPrice) || !finitePositive(currentPrice)) {
    return { action: "HOLD", reason: "ADAPTIVE_INPUT_INCOMPLETE", state };
  }
  const entry = Number(entryPrice), price = Number(currentPrice);
  const emergencyStop = Number(stopPrice) || 0;
  if (emergencyStop > 0 && (direction === 1 ? price <= emergencyStop : price >= emergencyStop)) {
    return { action: "CLOSE", reason: "HARD_STOP_TRIGGERED", reverseConfirmed: false, state };
  }
  let history = Array.isArray(state.history)
    ? state.history.filter((x) => Number(x?.at) > 0 && finitePositive(x?.price)).slice(-Math.max(8, sampleLimit))
    : [];
  // Discard the old fast-cadence density before evaluating a long-hold thesis.
  if (trendProfile && sampleIntervalMs >= 5 * 60_000 && history.length > 1) {
    const spaced = [];
    for (const sample of history) {
      if (!spaced.length || Number(sample.at) - Number(spaced[spaced.length - 1].at) >= sampleIntervalMs) {
        spaced.push(sample);
      }
    }
    history = spaced.slice(-Math.max(8, sampleLimit));
  }
  const last = history[history.length - 1];
  if (!last || Number(now) - Number(last.at) >= sampleIntervalMs) history.push({ at: Number(now), price });
  if (history.length > sampleLimit) history.splice(0, history.length - sampleLimit);
  const values = history.map((x) => Number(x.price));
  const trendWindowSize = trendProfile ? Math.max(8, Math.min(168, Number(sampleLimit) || 24)) : 8;
  const recent = values.slice(-trendWindowSize);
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
  if (targetNear && trendStillHealthy && !nextState.targetExtended) {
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
  const netProfitableNow = favourablePct > 0.06; // estimated round-trip fee hurdle; losing trades cannot use profit protection.
  const profitArmPct = targetDistancePct > 0
    ? Math.max(targetDistancePct * 0.45, atrProxyPct * 3.5, 0.20)
    : Math.max(0.30, atrProxyPct * 4.0);
  const positiveDecision = evaluatePositivePositionHandler({
    netProfitableNow,
    trendProfile,
    sampleIntervalMs,
    historyLength: history.length,
    peakFavourablePct,
    profitArmPct,
    givebackPct,
    atrProxyPct,
    closeScore,
    adverseTrend,
    adverseMomentum,
    priceAgainstMean,
    structureAgainst,
    adverseStreak,
    metrics: nextState.metrics,
    state: nextState,
  });
  if (positiveDecision) return positiveDecision;
  const negativeDecision = evaluateNegativePositionHandler({
    currentNetProfitPct: favourablePct - 0.06,
    trendProfile,
    sampleIntervalMs,
    historyLength: history.length,
    stopDistancePct,
    atrProxyPct,
    adverseMovePct,
    closeScore,
    adverseTrend,
    adverseMomentum,
    priceAgainstMean,
    structureAgainst,
    adverseStreak,
    metrics: nextState.metrics,
    state: nextState,
  });
  if (negativeDecision) return negativeDecision;

  if (targetHit && (!trendProfile || !trendStillHealthy)) {
    return { action: "CLOSE", reason: "TAKE_PROFIT_TRIGGERED", reverseConfirmed: false, ...nextState.metrics, state: nextState };
  }

  // Give healthy trends more room; tighten only after measurable deterioration.
  // This is a protective stop adjustment, not a forced time-based exit.
  let proposedStop = stop;
  const trailingArmPct = trendProfile
    ? Math.max(stopDistancePct * 0.90, atrProxyPct * 5.0, 0.55)
    : Math.max(stopDistancePct * 0.60, atrProxyPct * 4.0, 0.35);
  const trailingArmed = peakFavourablePct >= trailingArmPct;
  let weakening = false;
  if (trailingArmed && atrProxyPct > 0) {
    weakening = closeScore >= (trendProfile ? 3 : 2) || adverseStreak >= (trendProfile ? 3 : 2);
    const trailMultiplier = trendProfile ? (weakening ? 4.0 : 5.0) : (weakening ? 3.4 : 4.4);
    const trailFloorPct = trendProfile ? (weakening ? 0.28 : 0.34) : (weakening ? 0.16 : 0.20);
    const trailCapPct = trendProfile
      ? Math.max(weakening ? 0.40 : 0.55, stopDistancePct * (weakening ? 1.05 : 1.35))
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
    return { action: "UPDATE_LEVELS", reason: weakeningTrailReason(closeScore, adverseStreak), stopPrice: proposedStop,
      targetPrice: target, targetExtended: nextState.targetExtended, reverseConfirmed: false, ...nextState.metrics, state: nextState };
  }
  return { action: "HOLD", reason: closeScore >= 2 ? "ADVERSE_MARKET_WATCH" : "ADAPTIVE_TREND_INTACT", reverseConfirmed: false, ...nextState.metrics, state: nextState };
}

function weakeningTrailReason(closeScore, adverseStreak) {
  return closeScore >= 2 || adverseStreak >= 2
    ? "WEAKENING_TREND_PROTECTIVE_TRAIL"
    : "PATIENT_TREND_TRAILING_STOP";
}
