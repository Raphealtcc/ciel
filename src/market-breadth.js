const ONE_MINUTE = 60_000;

function breadthMedian(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function normalizeBreadthCandles(rows, intervalMs, now) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    t: Number(row?.close_ts_ms || (Number(row?.open_ts_ms) + intervalMs)),
    o: Number(row?.open_price),
    h: Number(row?.high_price),
    l: Number(row?.low_price),
    c: Number(row?.close_price),
    v: Math.max(0, Number(row?.volume) || 0),
  })).filter((bar) => bar.t > 0 && bar.t <= now + 15_000 &&
    [bar.o, bar.h, bar.l, bar.c].every((value) => Number.isFinite(value) && value > 0) && bar.h >= bar.l)
    .sort((a, b) => a.t - b.t);
}

function calculateBreadthAtrPct(bars) {
  const sample = bars.slice(-15);
  if (sample.length < 5) return null;
  const ranges = sample.map((bar, index) => {
    const previousClose = sample[Math.max(0, index - 1)]?.c ?? bar.c;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose));
  });
  const atr = ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
  return atr > 0 ? atr / sample.at(-1).c * 100 : null;
}

/**
 * One-minute, cross-market breadth computed from the closed candles already
 * collected for the 18-market scan. This is context, not an order signal.
 */
export function buildContinuousMarketBreadth(coreScalpData, symbols, now = Date.now()) {
  const samples = [];
  const bySymbol = {};
  for (const symbol of [...new Set(Array.isArray(symbols) ? symbols : [])]) {
    const candles = normalizeBreadthCandles(coreScalpData?.get?.(symbol)?.one, ONE_MINUTE, now);
    if (candles.length < 10 || now - candles.at(-1).t > 125_000) continue;
    const last = candles.at(-1);
    const threeAgo = candles.at(-4);
    const sixAgo = candles.at(-7);
    if (!threeAgo || !sixAgo || last.t - threeAgo.t > 4 * ONE_MINUTE || last.t - sixAgo.t > 7 * ONE_MINUTE) continue;
    const return3mPct = (last.c / threeAgo.c - 1) * 100;
    const prior3mPct = (threeAgo.c / sixAgo.c - 1) * 100;
    const return5mPct = candles.length >= 6 ? (last.c / candles.at(-6).c - 1) * 100 : null;
    const accelerationPct = return3mPct - prior3mPct;
    const atrPct = calculateBreadthAtrPct(candles);
    const noiseFloorPct = Math.max(0.05, Number(atrPct || 0) * 0.25);
    const direction = return3mPct > noiseFloorPct ? "LONG" : return3mPct < -noiseFloorPct ? "SHORT" : null;
    const accelerationFloorPct = Math.max(0.015, Number(atrPct || 0) * 0.08);
    const accelerating = direction === "LONG" ? accelerationPct > accelerationFloorPct
      : direction === "SHORT" ? accelerationPct < -accelerationFloorPct : false;
    const sample = {
      symbol,
      direction,
      return3mPct,
      return5mPct,
      prior3mPct,
      accelerationPct,
      atrPct,
      accelerating,
    };
    samples.push(sample);
    bySymbol[symbol] = sample;
  }

  const upCount = samples.filter((sample) => sample.direction === "LONG").length;
  const downCount = samples.filter((sample) => sample.direction === "SHORT").length;
  const validCount = samples.length;
  const minimumAligned = Math.max(8, Math.ceil(validCount * 0.60));
  const direction = validCount >= 12 && upCount >= minimumAligned ? "LONG"
    : validCount >= 12 && downCount >= minimumAligned ? "SHORT" : "MIXED";
  const aligned = samples.filter((sample) => sample.direction === direction);
  const alignedAccelerationCount = aligned.filter((sample) => sample.accelerating).length;
  const breadthPct = validCount ? Math.max(upCount, downCount) / validCount * 100 : 0;
  const median3mReturnPct = breadthMedian(aligned.map((sample) => sample.return3mPct));
  const median5mReturnPct = breadthMedian(aligned.map((sample) => sample.return5mPct));
  const medianAccelerationPct = breadthMedian(aligned.map((sample) => sample.accelerationPct));
  const medianSpeedPctPerMinute = breadthMedian(aligned.map((sample) => Math.abs(sample.return3mPct) / 3));
  const isAccelerating = direction !== "MIXED" && alignedAccelerationCount >= Math.max(4, Math.ceil(aligned.length * 0.40));

  return {
    at: now,
    direction,
    marketCount: validCount,
    expectedMarketCount: new Set(Array.isArray(symbols) ? symbols : []).size,
    upCount,
    downCount,
    neutralCount: validCount - upCount - downCount,
    breadthPct: Number(breadthPct.toFixed(1)),
    alignedCount: aligned.length,
    acceleratingCount: alignedAccelerationCount,
    isConfirmed: direction !== "MIXED",
    isAccelerating,
    median3mReturnPct: median3mReturnPct == null ? null : Number(median3mReturnPct.toFixed(4)),
    median5mReturnPct: median5mReturnPct == null ? null : Number(median5mReturnPct.toFixed(4)),
    medianAccelerationPct: medianAccelerationPct == null ? null : Number(medianAccelerationPct.toFixed(4)),
    medianSpeedPctPerMinute: medianSpeedPctPerMinute == null ? null : Number(medianSpeedPctPerMinute.toFixed(4)),
    bySymbol,
  };
}

/**
 * Independent one-minute impulse assessment for a requested direction.
 * LONG and SHORT are evaluated separately; this never opens a position.
 */
export function analyzeMarketBreadthImpulse(symbol, oneMinuteRows, fiveMinuteRows, now, side, marketBreadth, diagnostics = null) {
  const direction = String(side || "").toUpperCase();
  const reject = (reason, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: "MARKET_BREADTH_IMPULSE", side: direction || null, reason, ...details });
    return null;
  };
  if (direction !== "LONG" && direction !== "SHORT") return reject("INVALID_DIRECTION");
  const sign = direction === "LONG" ? 1 : -1;
  const m1 = normalizeBreadthCandles(oneMinuteRows, ONE_MINUTE, now);
  const m5 = normalizeBreadthCandles(fiveMinuteRows, 5 * ONE_MINUTE, now);
  if (m1.length < 30 || m5.length < 21) return reject("IMPULSE_INSUFFICIENT_CLOSED_CANDLES", { oneMinuteBars: m1.length, fiveMinuteBars: m5.length });
  const last = m1.at(-1);
  const last5 = m5.at(-1);
  if (now - last.t > 125_000 || now - last5.t > 7 * ONE_MINUTE || last.t > now + 15_000 || last5.t > now + 15_000) {
    return reject("IMPULSE_STALE_OR_FUTURE_CANDLES", { oneMinuteAgeMs: now - last.t, fiveMinuteAgeMs: now - last5.t });
  }
  const recent3 = m1.slice(-3);
  const prior3Start = m1.at(-7);
  const recent3Start = m1.at(-4);
  if (!prior3Start || !recent3Start || last.t - recent3Start.t > 4 * ONE_MINUTE || last.t - prior3Start.t > 7 * ONE_MINUTE) {
    return reject("IMPULSE_ONE_MINUTE_HISTORY_GAP");
  }
  const return3mPct = (last.c / recent3Start.c - 1) * 100;
  const prior3mPct = (recent3Start.c / prior3Start.c - 1) * 100;
  const accelerationPct = return3mPct - prior3mPct;
  const alignedMovePct = sign * return3mPct;
  const alignedAccelerationPct = sign * accelerationPct;
  const atrRows = m1.slice(-15);
  const atr = atrRows.reduce((sum, bar, index) => {
    const previousClose = atrRows[Math.max(0, index - 1)]?.c ?? bar.c;
    return sum + Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose));
  }, 0) / atrRows.length;
  const atrPct = atr / last.c * 100;
  if (!(atr > 0 && atrPct > 0)) return reject("IMPULSE_ATR_UNAVAILABLE");

  const closes1 = m1.map((bar) => bar.c);
  const ema = (values, period) => {
    if (values.length < period) return NaN;
    const multiplier = 2 / (period + 1);
    let value = values[0];
    for (let index = 1; index < values.length; index++) value = values[index] * multiplier + value * (1 - multiplier);
    return value;
  };
  const ema9_1m = ema(closes1.slice(-24), 9);
  const closes5 = m5.map((bar) => bar.c);
  const ema9_5m = ema(closes5.slice(-30), 9);
  const ema21_5m = ema(closes5.slice(-30), 21);
  if (![ema9_1m, ema9_5m, ema21_5m].every(Number.isFinite)) return reject("IMPULSE_EMA_UNAVAILABLE");

  const baselineVolume = m1.slice(-24, -4).reduce((sum, bar) => sum + bar.v, 0) / 20;
  const impulseVolume = recent3.reduce((sum, bar) => sum + bar.v, 0) / recent3.length;
  const volumeRatio = baselineVolume > 0 ? impulseVolume / baselineVolume : 0;
  const alignedBars = recent3.filter((bar) => sign * (bar.c - bar.o) > 0).length;
  const candleRange = Math.max(last.h - last.l, last.c * 1e-9);
  const closeLocation = direction === "LONG" ? (last.c - last.l) / candleRange : (last.h - last.c) / candleRange;
  const extensionAtr = sign * (last.c - ema9_1m) / atr;
  const fiveMinuteTrend = ema9_5m > ema21_5m ? "LONG" : ema9_5m < ema21_5m ? "SHORT" : "NEUTRAL";
  const fiveMinuteOpposing = fiveMinuteTrend !== "NEUTRAL" && fiveMinuteTrend !== direction;
  const breadthAligned = marketBreadth?.isConfirmed === true && marketBreadth?.direction === direction;
  const moveFloorPct = Math.max(0.08, atrPct * (breadthAligned ? 0.55 : 1.10));
  const accelerationFloorPct = Math.max(0.025, atrPct * 0.08);
  const broadImpulse = breadthAligned && alignedMovePct >= moveFloorPct &&
    (alignedAccelerationPct >= -Math.max(0.025, atrPct * 0.10) || alignedMovePct >= moveFloorPct * 1.7);
  const localImpulse = alignedMovePct >= Math.max(0.15, atrPct * 1.10) && alignedAccelerationPct >= accelerationFloorPct;
  if (!broadImpulse && !localImpulse) return reject("IMPULSE_MOVE_OR_ACCELERATION_NOT_CONFIRMED", { return3mPct, prior3mPct, alignedMovePct, alignedAccelerationPct, moveFloorPct, accelerationFloorPct, breadthAligned });
  if (fiveMinuteOpposing && (!breadthAligned || alignedAccelerationPct < 0)) return reject("IMPULSE_OPPOSED_BY_5M_TREND_WITHOUT_BREADTH_ACCELERATION", { fiveMinuteTrend, breadthAligned, alignedAccelerationPct });
  const minimumVolumeRatio = breadthAligned ? 0.75 : 1.05;
  if (volumeRatio < minimumVolumeRatio) return reject("IMPULSE_RELATIVE_VOLUME_TOO_LOW", { volumeRatio, minimumVolumeRatio });
  const minimumAlignedBars = breadthAligned ? 2 : 3;
  if (alignedBars < minimumAlignedBars) return reject("IMPULSE_CANDLE_DIRECTION_NOT_CONFIRMED", { alignedBars, minimumAlignedBars });
  const minimumCloseLocation = breadthAligned ? 0.58 : 0.66;
  if (closeLocation < minimumCloseLocation) return reject("IMPULSE_CLOSE_LOCATION_WEAK", { closeLocation, minimumCloseLocation });
  if (extensionAtr > 2.10) return reject("IMPULSE_TOO_EXTENDED_FROM_1M_EMA9", { extensionAtr, maximum: 2.10 });

  const entry = last.c;
  const stopBars = m1.slice(-5);
  const pivot = direction === "LONG" ? Math.min(...stopBars.map((bar) => bar.l)) : Math.max(...stopBars.map((bar) => bar.h));
  const stopPrice = direction === "LONG" ? pivot - atr * 0.12 : pivot + atr * 0.12;
  const stopPct = Math.abs(entry - stopPrice) / entry * 100;
  if (!(Number.isFinite(stopPct) && stopPct >= 0.08 && stopPct <= 0.90)) return reject("IMPULSE_STRUCTURAL_STOP_OUTSIDE_0_08_TO_0_90_PERCENT", { stopPct, stopPrice, entry });
  const targetPct = Math.max(0.25, stopPct * 1.65);
  const rewardRisk = targetPct / stopPct;
  if (rewardRisk < 1.5) return reject("IMPULSE_REWARD_RISK_BELOW_1_5", { stopPct, targetPct, rewardRisk });

  const accelerationScore = Math.min(0.045, Math.max(0, alignedAccelerationPct) * 0.12);
  const volumeScore = Math.min(0.025, Math.max(0, volumeRatio - 1) * 0.015);
  const confidence = Math.min(0.90, 0.735 + (breadthAligned ? 0.045 : 0) + accelerationScore + volumeScore + (fiveMinuteTrend === direction ? 0.015 : 0));
  return {
    symbol: String(symbol || "").toUpperCase(),
    side: direction,
    entry,
    stopPct,
    targetPct,
    confidence,
    scoreComponents: ["CROSS_MARKET_BREADTH", "1M_DIRECTIONAL_IMPULSE", "1M_ACCELERATION", "RELATIVE_VOLUME", "STRUCTURAL_INVALIDATION_STOP"],
    scoreModel: "ciel-market-breadth-impulse-v1",
    strategy: "1M_MARKET_BREADTH_IMPULSE",
    regime: direction === "LONG" ? "BROAD_STRENGTH_CONTINUATION" : "BROAD_WEAKNESS_CONTINUATION",
    mode: "SCALP",
    holdMinutes: 45,
    rsi: null,
    cci: null,
    stochRsi: null,
    rangePositionPct: null,
    chartEvidence: {
      entryType: "INDEPENDENT_1M_BREADTH_IMPULSE",
      return3mPct,
      prior3mPct,
      accelerationPct,
      atrPct,
      volumeRatio,
      alignedBars,
      closeLocation,
      extensionAtr,
      fiveMinuteTrend,
      breadthDirection: marketBreadth?.direction || "MIXED",
      breadthCount: Number(marketBreadth?.alignedCount || 0),
      breadthMarketCount: Number(marketBreadth?.marketCount || 0),
      breadthPct: Number(marketBreadth?.breadthPct || 0),
      breadthAcceleratingCount: Number(marketBreadth?.acceleratingCount || 0),
    },
    marketBreadth: marketBreadth ? {
      direction: marketBreadth.direction,
      alignedCount: marketBreadth.alignedCount,
      marketCount: marketBreadth.marketCount,
      breadthPct: marketBreadth.breadthPct,
      acceleratingCount: marketBreadth.acceleratingCount,
      isAccelerating: marketBreadth.isAccelerating,
      return3mPct: marketBreadth.bySymbol?.[symbol]?.return3mPct ?? null,
      accelerationPct: marketBreadth.bySymbol?.[symbol]?.accelerationPct ?? null,
    } : null,
    reason: "Independent 1m " + direction.toLowerCase() + " impulse assessed alongside the 18-market breadth snapshot. Entry needs aligned three-minute movement, acceleration or confirmed breadth, relative volume, candle close strength and a structural invalidation stop; no pullback is required.",
  };
}
