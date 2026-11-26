const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pct = (a, b) => b > 0 ? (a / b - 1) * 100 : null;
const mean = (xs) => xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0;
const median = (xs) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
function normalizeCandles(rows, now) {
  const byClose = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const openAt = Number(row?.open_ts_ms);
    const closeAt = Number(row?.close_ts_ms) || (openAt > 0 ? openAt + 300_000 : 0);
    const open = Number(row?.open_price), high = Number(row?.high_price);
    const low = Number(row?.low_price), close = Number(row?.close_price);
    const volume = Math.max(0, Number(row?.volume) || 0);
    if (!(openAt > 0 && closeAt > 0 && closeAt <= now &&
      [open, high, low, close].every(Number.isFinite) &&
      open > 0 && low > 0 && high >= Math.max(open, close) &&
      low <= Math.min(open, close))) continue;
    byClose.set(closeAt, { openAt, closeAt, open, high, low, close, volume });
  }
  return [...byClose.values()].sort((a, b) => a.closeAt - b.closeAt);
}
function ema(values, period) {
  if (values.length < period) return NaN;
  const alpha = 2 / (period + 1);
  let value = values[0];
  for (let i = 1; i < values.length; i++) value = values[i] * alpha + value * (1 - alpha);
  return value;
}
function trueRangeAverage(candles) {
  const rows = candles.slice(-15);
  const values = [];
  for (let i = 1; i < rows.length; i++) {
    const c = rows[i], p = rows[i - 1].close;
    values.push(Math.max(c.high - c.low, Math.abs(c.high - p), Math.abs(c.low - p)));
  }
  return mean(values);
}
function pivots(candles, kind) {
  const out = [];
  for (let i = 1; i < candles.length - 1; i++) {
    const v = kind === "HIGH" ? candles[i].high : candles[i].low;
    const left = kind === "HIGH" ? candles[i - 1].high : candles[i - 1].low;
    const right = kind === "HIGH" ? candles[i + 1].high : candles[i + 1].low;
    if (kind === "HIGH" ? v >= left && v >= right && (v > left || v > right) : v <= left && v <= right && (v < left || v < right)) out.push({ index: i, price: v });
  }
  return out;
}
function clusterCount(points, tolerancePct) {
  const clusters = [];
  for (const pivot of points) {
    let group = clusters.find((g) => Math.abs(pivot.price / g.level - 1) * 100 <= tolerancePct);
    if (!group) clusters.push({ level: pivot.price, count: 1, lastIndex: pivot.index });
    else if (pivot.index - group.lastIndex < 3) continue;
    else {
      group.level = (group.level * group.count + pivot.price) / (group.count + 1);
      group.count++;
      group.lastIndex = pivot.index;
    }
  }
  return clusters.filter((g) => g.count >= 2);
}
function baseCandidate(symbol, side, entry, stopPct, targetPct, patternType, confidence, selectionScore, evidence, reason) {
  if (!(Number.isFinite(stopPct) && stopPct >= 0.12 && stopPct <= 0.45 &&
    Number.isFinite(targetPct) && targetPct >= stopPct * 1.35 && targetPct <= 2.5)) return null;
  return {
    symbol: String(symbol || "").toUpperCase(), side, entry, stopPct, targetPct,
    confidence: Number(clamp(confidence, 0.72, 0.89).toFixed(3)),
    scoreComponents: patternType === "OSCILLATION"
      ? ["LIMIT_REACH_HIGH_REPEATED_TOUCHES","LIMIT_REACH_LOW_REPEATED_TOUCHES","LIMIT_REACH_REJECTION","LIMIT_REACH_OPPOSITE_ZONE_TARGET",...evidence]
      : evidence,
    scoreModel: "limit-reach-recurrent-pattern-v2",
    strategy: patternType === "OSCILLATION" ? "LIMIT_REACH_RANGE_REVERSAL" : "LIMIT_REACH_DIRECTIONAL_BURST",
    patternType, regime: patternType === "OSCILLATION" ? "LIMIT_REACH_OSCILLATION" : "LIMIT_REACH_BURST_TREND",
    mode: "TREND_HOLD", holdMinutes: 180, rsi: null, bounce: null, cci: null,
    stochRsi: null, rangePositionPct: null,
    patternEvidence: evidence,
    marketSelectionScore: Number(clamp(selectionScore, 0, 1).toFixed(3)),
    observationMinutes: 90, observationWindows: 3, reassessmentMinutes: 30,
    reentryPolicy: "REPEAT_VALID_OCCURRENCES",
    reason
  };
}
function analyzeOscillation(symbol, candles, atr) {
  const high = Math.max(...candles.map((c) => c.high));
  const low = Math.min(...candles.map((c) => c.low));
  const mid = (high + low) / 2, widthPct = (high / low - 1) * 100;
  if (!(widthPct >= 0.22 && widthPct <= 2.4 && mid > 0)) return null;
  const windows = [candles.slice(0, 6), candles.slice(6, 12), candles.slice(12, 18)];
  const windowReturns = windows.map((w) => pct(w[w.length - 1].close, w[0].open));
  const windowRanges = windows.map((w) => (Math.max(...w.map((c) => c.high)) / Math.min(...w.map((c) => c.low)) - 1) * 100);
  const directionSigns = windowReturns.map((r) => Math.abs(r) < 0.035 ? 0 : Math.sign(r)).filter(Boolean);
  const directionChanges = directionSigns.slice(1).filter((s, i) => s !== directionSigns[i]).length;
  const path = candles.slice(1).reduce((s, c, i) => s + Math.abs(pct(c.close, candles[i].close) || 0), 0);
  const efficiency = path > 0 ? Math.abs(pct(candles[17].close, candles[0].open) || 0) / path : 1;
  const upper = clusterCount(pivots(candles, "HIGH"), clamp(atr / mid * 100 * 0.35, 0.07, 0.22));
  const lower = clusterCount(pivots(candles, "LOW"), clamp(atr / mid * 100 * 0.35, 0.07, 0.22));
  const alternating = directionChanges >= 1 && directionSigns.length >= 2;
  const rangeConsistency = Math.min(...windowRanges) / Math.max(...windowRanges);
  const centersConsistent = windows.every((w) => {
    const center = (Math.max(...w.map((c) => c.high)) + Math.min(...w.map((c) => c.low))) / 2;
    return Math.abs(center / mid - 1) * 100 <= Math.max(0.18, widthPct * 0.35);
  });
  if (upper.length < 1 || lower.length < 1 || !alternating ||
      efficiency > 0.58 || rangeConsistency < 0.35 || !centersConsistent) return null;

  const last = candles[17], previous = candles[16];
  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const position = (last.close - low) / (high - low);
  let side = null, stopPct = 0, targetPct = 0, targetZone = mid;
  if (position >= 0.70 && last.close < last.open &&
      (upperWick >= Math.max(body * 0.30, atr * 0.08) || last.close < previous.close)) {
    side = "SHORT";
    targetZone = low + (high - low) * 0.25;
    stopPct = (high + Math.max(atr * 0.18, last.close * 0.0005) - last.close) / last.close * 100;
    targetPct = (last.close - targetZone) / last.close * 100;
  } else if (position <= 0.30 && last.close > last.open &&
      (lowerWick >= Math.max(body * 0.30, atr * 0.08) || last.close > previous.close)) {
    side = "LONG";
    targetZone = low + (high - low) * 0.75;
    stopPct = (last.close - (low - Math.max(atr * 0.18, last.close * 0.0005))) / last.close * 100;
    targetPct = (targetZone - last.close) / last.close * 100;
  }
  if (!side || !(stopPct > 0 && targetPct >= stopPct * 1.35)) return null;
  const touchCount = upper.reduce((s, g) => s + g.count, 0) + lower.reduce((s, g) => s + g.count, 0);
  const consistency = clamp(rangeConsistency, 0, 1);
  const repeatScore = clamp(touchCount / 8, 0, 1);
  const selectionScore = 0.45 * consistency + 0.35 * repeatScore + 0.20 * (1 - efficiency);
  const confidence = 0.74 + consistency * 0.06 + repeatScore * 0.045;
  const evidence = ["THREE_30M_OBSERVATION_WINDOWS", "REPEATED_RANGE_HIGH_LOW_TOUCHES",
    "ALTERNATING_30M_PERCENTAGE_MOVES", "RANGE_CENTER_STABILITY", "CLOSED_5M_EDGE_REJECTION"];
  return baseCandidate(symbol, side, last.close, stopPct, targetPct, "OSCILLATION",
    confidence, selectionScore, evidence,
    "Limit Reach observed a recurring 90-minute oscillation across three 30-minute windows; a closed 5m rejection at the " +
    (side === "LONG" ? "lower" : "upper") + " range edge targets an interior range level. Pattern must continue to revalidate.");
}
function analyzeDirectionalBursts(symbol, candles, atr) {
  const windows = [candles.slice(0, 6), candles.slice(6, 12), candles.slice(12, 18)];
  const windowReturns = windows.map((w) => pct(w[w.length - 1].close, w[0].open));
  const longWindows = windowReturns.filter((r) => r >= 0.10).length;
  const shortWindows = windowReturns.filter((r) => r <= -0.10).length;
  const overallMove = pct(candles[17].close, candles[0].open);
  const closes = candles.map((c) => c.close);
  const fast = ema(closes, 9), fastPrior = ema(closes.slice(0, -1), 9);
  const averageVolume = mean(candles.slice(0, 17).map((c) => c.volume));
  const last = candles[17], previous = candles[16];
  const body = Math.abs(last.close - last.open);
  const bodyAtr = atr > 0 ? body / atr : 0;
  const volumeRatio = averageVolume > 0 ? last.volume / averageVolume : 0;
  let side = null, pullbackPct = 0, pullbackRatio = 0, pivot = 0, alignedWindows = 0;
  if (longWindows >= 2 && overallMove >= 0.24 && fast > fastPrior && last.close > fast &&
      last.close > previous.close && last.close > last.open && bodyAtr >= 0.12 &&
      (volumeRatio === 0 || volumeRatio >= 0.55)) {
    const peakIndex = candles.slice(0, 15).reduce((best, c, i, a) =>
      c.close > a[best].close ? i : best, 0);
    const pullbackRows = candles.slice(peakIndex + 1, 17);
    if (pullbackRows.length) {
      const peak = candles[peakIndex].close;
      const pullbackLow = Math.min(...pullbackRows.map((c) => c.low));
      pullbackPct = (peak - pullbackLow) / peak * 100;
      pullbackRatio = overallMove > 0 ? pullbackPct / overallMove : 1;
      pivot = Math.min(...pullbackRows.map((c) => c.low));
      if (pullbackPct >= 0.07 && pullbackRatio >= 0.10 && pullbackRatio <= 0.72) {
        side = "LONG"; alignedWindows = longWindows;
      }
    }
  }
  if (!side && shortWindows >= 2 && overallMove <= -0.24 && fast < fastPrior && last.close < fast &&
      last.close < previous.close && last.close < last.open && bodyAtr >= 0.12 &&
      (volumeRatio === 0 || volumeRatio >= 0.55)) {
    const troughIndex = candles.slice(0, 15).reduce((best, c, i, a) =>
      c.close < a[best].close ? i : best, 0);
    const pullbackRows = candles.slice(troughIndex + 1, 17);
    if (pullbackRows.length) {
      const trough = candles[troughIndex].close;
      const pullbackHigh = Math.max(...pullbackRows.map((c) => c.high));
      pullbackPct = (pullbackHigh - trough) / trough * 100;
      pullbackRatio = Math.abs(overallMove) > 0 ? pullbackPct / Math.abs(overallMove) : 1;
      pivot = Math.max(...pullbackRows.map((c) => c.high));
      if (pullbackPct >= 0.07 && pullbackRatio >= 0.10 && pullbackRatio <= 0.72) {
        side = "SHORT"; alignedWindows = shortWindows;
      }
    }
  }
  if (!side || !(pivot > 0)) return null;
  const stopPrice = side === "LONG" ? pivot - atr * 0.15 : pivot + atr * 0.15;
  const stopPct = Math.abs(last.close - stopPrice) / last.close * 100;
  const targetPct = Math.max(0.30, stopPct * 1.8);
  if (!(stopPct >= 0.12 && stopPct <= 0.45 && targetPct <= 2.5)) return null;
  const retraceFit = 1 - Math.min(1, Math.abs(pullbackRatio - 0.35) / 0.65);
  const volumeFit = volumeRatio > 0 ? clamp(volumeRatio / 1.2, 0, 1) : 0.5;
  const selectionScore = 0.45 * (alignedWindows / 3) + 0.35 * retraceFit + 0.20 * volumeFit;
  const confidence = 0.75 + 0.03 * alignedWindows / 3 + 0.035 * retraceFit + 0.02 * volumeFit;
  const evidence = ["THREE_30M_OBSERVATION_WINDOWS", "REPEATED_DIRECTIONAL_30M_BURSTS",
    "INTERVENING_5M_PULLBACK", "EMA9_TREND_RECOVERY", "CLOSED_5M_CONTINUATION_CANDLE"];
  return baseCandidate(symbol, side, last.close, stopPct, targetPct, "DIRECTIONAL_BURST",
    confidence, selectionScore, evidence,
    "Limit Reach observed repeated " + side.toLowerCase() + " percentage bursts in a 90-minute window, an intervening pullback and a fresh 5m recovery. Re-entry remains conditional on a new valid occurrence.");
}

/**
 * Limit Reach is a market-pattern observer, not a position manager.
 * It uses three completed 30-minute windows (18 closed 5m candles) to
 * classify BOTH recurring oscillations and repeated directional bursts.
 * The existing common signal/risk/position pipeline remains authoritative.
 */
export function analyzeLimitReach(symbol, rows, now = Date.now(), diagnostics = null) {
  const reject = (reason, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({
      symbol: String(symbol || "").toUpperCase(), strategy: "LIMIT_REACH",
      reason, ...details
    });
    return null;
  };
  const candles = normalizeCandles(rows, Number(now)).slice(-18);
  if (candles.length < 18) return reject("LIMIT_REACH_90M_OBSERVATION_INCOMPLETE", {
    closedBars: candles.length, requiredBars: 18, observationMinutes: 90
  });
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].closeAt - candles[i - 1].closeAt > 6 * 60_000) {
      return reject("LIMIT_REACH_OBSERVATION_HAS_DATA_GAP", { gapMinutes: (candles[i].closeAt - candles[i - 1].closeAt) / 60_000 });
    }
  }
  const last = candles[17], candleAgeMs = Number(now) - last.closeAt;
  if (candleAgeMs > 7 * 60_000 || candleAgeMs < -15_000) {
    return reject("LIMIT_REACH_STALE_OR_FUTURE_CANDLE", { candleAgeMs });
  }
  if (candles[17].closeAt - candles[0].openAt < 84 * 60_000) {
    return reject("LIMIT_REACH_90M_OBSERVATION_SPAN_INCOMPLETE", {
      observedMinutes: (candles[17].closeAt - candles[0].openAt) / 60_000
    });
  }
  const atr = trueRangeAverage(candles);
  if (!(atr > 0 && last.close > 0)) return reject("LIMIT_REACH_ATR_UNAVAILABLE", { atr });
  const oscillation = analyzeOscillation(symbol, candles, atr);
  const burst = analyzeDirectionalBursts(symbol, candles, atr);
  if (oscillation && burst && oscillation.side !== burst.side) {
    return reject("LIMIT_REACH_PATTERN_TYPES_CONFLICT", {
      oscillationSide: oscillation.side, burstSide: burst.side,
      oscillationScore: oscillation.marketSelectionScore, burstScore: burst.marketSelectionScore
    });
  }
  const candidate = [oscillation, burst].filter(Boolean)
    .sort((a, b) => b.marketSelectionScore - a.marketSelectionScore)[0] || null;
  if (!candidate) return reject("LIMIT_REACH_NO_REPEATED_PATTERN_CONFIRMED", {
    observationMinutes: 90, reassessmentMinutes: 30,
    windowReturnsPct: [0, 6, 12].map((start) => pct(candles[start + 5].close, candles[start].open)),
    rangePct: (Math.max(...candles.map((c) => c.high)) / Math.min(...candles.map((c) => c.low)) - 1) * 100
  });
  return candidate;
}


/**
 * Reuses current Lagos trading-day candle observations across advisor cycles.
 * Only newly closed 5m bars trigger a fresh pattern evaluation. The cache is
 * reset at Lagos midnight and never carries yesterday's candles into today.
 */
function lagosDayWindow(now) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(Number(now)));
  const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  const year = Number(values.year), month = Number(values.month), day = Number(values.day);
  const localDay = String(values.year) + "-" + String(values.month) + "-" + String(values.day);
  const startUtcMs = Date.UTC(year, month - 1, day) - 60 * 60 * 1000;
  const endUtcMs = Date.UTC(year, month - 1, day + 1) - 60 * 60 * 1000;
  return { localDay, startUtcMs, endUtcMs };
}

const limitReachStoredCandle = (candle) => ({
  open_ts_ms: candle.openAt,
  close_ts_ms: candle.closeAt,
  open_price: candle.open,
  high_price: candle.high,
  low_price: candle.low,
  close_price: candle.close,
  volume: candle.volume
});

/**
 * @param {{get: Function, put: Function, delete?: Function}} storage Durable Object state storage
 * @returns {Promise<object|null>} A new-candle candidate, or null if no new valid setup exists
 */
export async function analyzeLimitReachDaily(storage, symbol, rows, now = Date.now(), diagnostics = null) {
  const normalizedSymbol = String(symbol || "").trim().toUpperCase();
  const reject = (reason, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({
      symbol: normalizedSymbol, strategy: "LIMIT_REACH",
      reason, ...details
    });
    return null;
  };
  if (!storage || typeof storage.get !== "function" || typeof storage.put !== "function") {
    return reject("LIMIT_REACH_DAILY_STORAGE_UNAVAILABLE");
  }
  const { localDay, startUtcMs, endUtcMs } = lagosDayWindow(now);
  const key = "ciel:limit-reach:daily:v1:" + normalizedSymbol;
  try {
    let stored = await storage.get(key);
    if (!stored || stored.schemaVersion !== 1 || stored.localDay !== localDay ||
        stored.symbol !== normalizedSymbol || !Array.isArray(stored.candles)) {
      if (stored && typeof storage.delete === "function") await storage.delete(key).catch(() => void 0);
      stored = {
        schemaVersion: 1,
        localDay,
        symbol: normalizedSymbol,
        firstObservedAtMs: Number(now),
        lastObservedAtMs: 0,
        lastProcessedCloseAtMs: 0,
        candles: [],
        lastEvaluation: null
      };
    }

    const merged = new Map();
    for (const row of stored.candles) {
      const closeAt = Number(row && row.close_ts_ms);
      const openAt = Number(row && row.open_ts_ms);
      if (openAt >= startUtcMs && openAt < endUtcMs && closeAt > 0 && closeAt <= Number(now)) {
        merged.set(closeAt, row);
      }
    }
    for (const candle of normalizeCandles(rows, Number(now))) {
      if (candle.openAt >= startUtcMs && candle.openAt < endUtcMs &&
          candle.closeAt > 0 && candle.closeAt < endUtcMs) {
        merged.set(candle.closeAt, limitReachStoredCandle(candle));
      }
    }
    const dayCandles = [...merged.values()]
      .sort((a, b) => Number(a.close_ts_ms) - Number(b.close_ts_ms))
      .slice(-288);
    const latest = dayCandles[dayCandles.length - 1] || null;
    stored.lastObservedAtMs = Number(now);
    stored.candles = dayCandles;

    if (!latest) {
      await storage.put(key, stored);
      return reject("LIMIT_REACH_DAILY_OBSERVATION_EMPTY", { localDay });
    }

    const latestCloseAt = Number(latest.close_ts_ms);
    if (latestCloseAt <= Number(stored.lastProcessedCloseAtMs || 0)) {
      await storage.put(key, stored);
      return reject("LIMIT_REACH_DAILY_CACHE_REUSED_NO_NEW_CLOSED_CANDLE", {
        localDay,
        observedBars: dayCandles.length,
        lastProcessedCloseAtMs: stored.lastProcessedCloseAtMs
      });
    }

    stored.lastProcessedCloseAtMs = latestCloseAt;
    const evaluationDiagnostics = [];
    const candidate = analyzeLimitReach(normalizedSymbol, dayCandles, Number(now), evaluationDiagnostics);
    stored.lastEvaluation = {
      atMs: Number(now),
      closeAtMs: latestCloseAt,
      candidate: candidate ? {
        symbol: candidate.symbol,
        side: candidate.side,
        strategy: candidate.strategy,
        patternType: candidate.patternType,
        confidence: candidate.confidence,
        marketSelectionScore: candidate.marketSelectionScore
      } : null,
      rejection: evaluationDiagnostics[0] || null
    };
    await storage.put(key, stored);
    if (!candidate && Array.isArray(diagnostics)) diagnostics.push(...evaluationDiagnostics);
    return candidate;
  } catch (error) {
    return reject("LIMIT_REACH_DAILY_CACHE_ERROR", {
      detail: String(error && (error.message || error) || "Unknown error").slice(0, 180),
      localDay
    });
  }
}
