const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

const HISTORICAL_RANGE_PROFILES = Object.freeze({
  BTC:  { averageIntervalMinutes: 29.55, medianIntervalMinutes: 25, medianFullSwingPct: 0.567 },
  ETH:  { averageIntervalMinutes: 30.13, medianIntervalMinutes: 25, medianFullSwingPct: 0.653 },
  SOL:  { averageIntervalMinutes: 31.06, medianIntervalMinutes: 25, medianFullSwingPct: 0.722 },
  XRP:  { averageIntervalMinutes: 31.00, medianIntervalMinutes: 25, medianFullSwingPct: 0.680 },
  AAVE: { averageIntervalMinutes: 33.10, medianIntervalMinutes: 25, medianFullSwingPct: 0.953 },
  HYPE: { averageIntervalMinutes: 35.02, medianIntervalMinutes: 25, medianFullSwingPct: 1.027 },
});

function normalizeCandles(rows, now, maxBars = 288) {
  const byClose = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const candle = {
      openAt: Number(row?.open_ts_ms),
      closeAt: Number(row?.close_ts_ms),
      open: Number(row?.open_price),
      high: Number(row?.high_price),
      low: Number(row?.low_price),
      close: Number(row?.close_price),
      volume: Number(row?.volume) || 0,
    };
    if (!(candle.openAt > 0 && candle.closeAt > candle.openAt && candle.closeAt <= now)) continue;
    if (![candle.open, candle.high, candle.low, candle.close].every(finite)) continue;
    if (candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low) continue;
    byClose.set(candle.closeAt, candle);
  }
  return [...byClose.values()].sort((a, b) => a.closeAt - b.closeAt).slice(-Math.max(1, Math.floor(Number(maxBars) || 288)));
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function calculateAtr(candles, period = 14) {
  const start = Math.max(1, candles.length - period);
  const ranges = [];
  for (let i = start; i < candles.length; i++) {
    const candle = candles[i], previous = candles[i - 1].close;
    ranges.push(Math.max(candle.high - candle.low, Math.abs(candle.high - previous), Math.abs(candle.low - previous)));
  }
  return average(ranges);
}

/*
 * A pivot is admitted only after two right-hand candles close. The same
 * detector is used on native 1m and 5m OHLC candles; no future bars are read.
 */
function findConfirmedPivots(candles, atr, leftBars = 2, rightBars = 2) {
  const highs = [], lows = [];
  const leftCount = Math.max(1, Math.floor(Number(leftBars) || 2));
  const rightCount = Math.max(1, Math.floor(Number(rightBars) || 2));
  for (let i = leftCount; i < candles.length - rightCount; i++) {
    const c = candles[i];
    const left = candles.slice(i - leftCount, i);
    const right = candles.slice(i + 1, i + rightCount + 1);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const body = Math.abs(c.close - c.open);
    const wickFloor = Math.max(body * 0.25, atr * 0.08);
    const confirmedHigh = left.every((bar) => c.high > bar.high) &&
      right.every((bar) => c.high >= bar.high);
    const confirmedLow = left.every((bar) => c.low < bar.low) &&
      right.every((bar) => c.low <= bar.low);
    const highDeparture = c.high - Math.min(c.close, ...right.map((bar) => bar.close));
    const lowDeparture = Math.max(c.close, ...right.map((bar) => bar.close)) - c.low;
    if (confirmedHigh && upperWick >= wickFloor && highDeparture >= atr * 0.12) {
      highs.push({ index: i, price: c.high, strength: upperWick / Math.max(atr, 1e-12) });
    }
    if (confirmedLow && lowerWick >= wickFloor && lowDeparture >= atr * 0.12) {
      lows.push({ index: i, price: c.low, strength: lowerWick / Math.max(atr, 1e-12) });
    }
  }
  return { highs, lows };
}

/*
 * Repeated edge clustering is volatility-scaled. The one-minute profile has a
 * wider absolute floor than the former 5m-only detector and requires reactions
 * to be separate in time, not merely adjacent bars in one move.
 */
/*
 * Close-based pivots are a secondary 1m level-discovery path. They use only
 * completed bars and require a real move away from the pivot; entry still
 * requires a wick-confirmed rejection from native OHLC.
 */
function findConfirmedClosePivots(candles, atr) {
  const highs = [], lows = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const c = candles[i], left1 = candles[i - 1], left2 = candles[i - 2], right1 = candles[i + 1], right2 = candles[i + 2];
    const highMove = c.close - Math.min(right1.close, right2.close);
    const lowMove = Math.max(right1.close, right2.close) - c.close;
    if (c.close >= left1.close && c.close >= left2.close &&
        c.close > right1.close && c.close > right2.close && highMove >= atr * 0.18) {
      highs.push({ index: i, price: c.close, strength: highMove / Math.max(atr, 1e-12), source: "CLOSE_PIVOT" });
    }
    if (c.close <= left1.close && c.close <= left2.close &&
        c.close < right1.close && c.close < right2.close && lowMove >= atr * 0.18) {
      lows.push({ index: i, price: c.close, strength: lowMove / Math.max(atr, 1e-12), source: "CLOSE_PIVOT" });
    }
  }
  return { highs, lows };
}

function mergePivotEvidence(primary, secondary) {
  const byIndex = new Map();
  for (const point of [...primary, ...secondary]) {
    const existing = byIndex.get(point.index);
    if (!existing || point.strength > existing.strength) byIndex.set(point.index, point);
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

function buildZones(pivots, atr, currentPrice, latestIndex, options = {}) {
  const atrMultiplier = Number(options.atrMultiplier ?? 0.45);
  const minTolerancePct = Number(options.minTolerancePct ?? 0.0008);
  const maxTolerancePct = Number(options.maxTolerancePct ?? 0.006);
  const minSeparationBars = Number(options.minSeparationBars ?? 6);
  const maxRecencyBars = Number(options.maxRecencyBars ?? 288);
  const minimumReactions = Number(options.minimumReactions ?? 2);
  const tolerance = clamp(
    Math.max(atr * atrMultiplier, currentPrice * minTolerancePct),
    currentPrice * minTolerancePct,
    currentPrice * maxTolerancePct,
  );
  const sorted = [...pivots].sort((a, b) => a.price - b.price);
  const clusters = [];
  for (const pivot of sorted) {
    let match = null;
    let matchDistance = Infinity;
    for (const cluster of clusters) {
      const distance = Math.abs(pivot.price - cluster.level);
      if (distance > tolerance || distance >= matchDistance) continue;
      if (cluster.points.some((point) => Math.abs(point.index - pivot.index) < minSeparationBars)) continue;
      match = cluster;
      matchDistance = distance;
    }
    if (!match) {
      clusters.push({ points: [pivot], level: pivot.price });
      continue;
    }
    match.points.push(pivot);
    match.level = average(match.points.map((point) => point.price));
  }

  return clusters.map((cluster) => {
    const points = cluster.points;
    const firstIndex = Math.min(...points.map((point) => point.index));
    const lastIndex = Math.max(...points.map((point) => point.index));
    const recencyBars = latestIndex - lastIndex;
    const halfWidth = Math.max(tolerance * 0.35, atr * 0.10);
    return {
      level: cluster.level,
      lower: Math.min(...points.map((point) => point.price)) - halfWidth,
      upper: Math.max(...points.map((point) => point.price)) + halfWidth,
      reactions: points.length,
      strength: average(points.map((point) => point.strength)),
      firstIndex,
      lastIndex,
      recencyBars,
      tolerance,
      timeframe: options.timeframe || null,
      active: points.length >= minimumReactions && recencyBars <= maxRecencyBars,
    };
  }).filter((zone) => zone.active);
}

function isBroken(zone, candles, side, atr) {
  const lastTwo = candles.slice(-2);
  if (lastTwo.length < 2) return false;
  const buffer = atr * 0.15;
  return side === "RESISTANCE"
    ? lastTwo.every((candle) => candle.close > zone.upper + buffer)
    : lastTwo.every((candle) => candle.close < zone.lower - buffer);
}

function zoneId(zone) {
  return zone ? Number(zone.level.toPrecision(10)) : null;
}

function discoverZones(candles, atr, currentPrice, options) {
  const wickPivots = findConfirmedPivots(candles, atr, options.pivotLeftBars ?? 2, options.pivotRightBars ?? 2);
  const closePivots = options.closePivotFallback
    ? findConfirmedClosePivots(candles, atr)
    : { highs: [], lows: [] };
  const pivots = {
    highs: mergePivotEvidence(wickPivots.highs, closePivots.highs),
    lows: mergePivotEvidence(wickPivots.lows, closePivots.lows),
  };
  const latestIndex = candles.length - 1;
  const maxDistancePct = Number(options.maxDistancePct ?? 0.04);
  const distanceToZone = (zone) => currentPrice < zone.lower
    ? (zone.lower - currentPrice) / currentPrice
    : currentPrice > zone.upper ? (currentPrice - zone.upper) / currentPrice : 0;
  // Keep edge identity through a small overshoot. Invalidate only after
  // confirmed closes beyond the band, not when the midpoint changes sides.
  const highs = buildZones(pivots.highs, atr, currentPrice, latestIndex, options)
    .filter((zone) => distanceToZone(zone) <= maxDistancePct)
    .filter((zone) => !isBroken(zone, candles, "RESISTANCE", atr))
    .sort((a, b) => a.level - b.level);
  const lows = buildZones(pivots.lows, atr, currentPrice, latestIndex, options)
    .filter((zone) => distanceToZone(zone) <= maxDistancePct)
    .filter((zone) => !isBroken(zone, candles, "SUPPORT", atr))
    .sort((a, b) => b.level - a.level);
  return { highs, lows, pivotHighs: pivots.highs.length, pivotLows: pivots.lows.length };
}

/*
 * Pair only distinct range boundaries. The entry edge should be the closest
 * qualified edge to current price; the opposing boundary is the outermost
 * repeated zone so tiny interior pivots cannot collapse the trade target.
 */
function selectRangeEdges(resistanceZones, supportZones, currentPrice, options = {}) {
  const minimumGapPct = Number(options.minimumGapPct ?? 0.002);
  const maximumGapPct = Number(options.maximumGapPct ?? 0.045);
  const maximumEdgeDistancePct = Number(options.maximumEdgeDistancePct ?? 0.045);
  const minimumAnchorReactions = Number(options.minimumAnchorReactions ?? 3);
  const minimumTargetReactions = Number(options.minimumTargetReactions ?? 2);
  const anchorTieBufferPct = Number(options.anchorTieBufferPct ?? 0.0001);
  const distanceToZone = (zone, price) => price < zone.lower
    ? (zone.lower - price) / price
    : price > zone.upper ? (price - zone.upper) / price : 0;
  const nearbyResistance = resistanceZones.map((zone) => ({ zone, distancePct: distanceToZone(zone, currentPrice) }))
    .filter((item) => item.distancePct <= maximumEdgeDistancePct)
    .sort((a, b) => a.distancePct - b.distancePct || b.zone.reactions - a.zone.reactions).map((item) => item.zone);
  const nearbySupport = supportZones.map((zone) => ({ zone, distancePct: distanceToZone(zone, currentPrice) }))
    .filter((item) => item.distancePct <= maximumEdgeDistancePct)
    .sort((a, b) => a.distancePct - b.distancePct || b.zone.reactions - a.zone.reactions).map((item) => item.zone);
  const pairs = [];
  for (const resistance of nearbyResistance) for (const support of nearbySupport) {
    // A valid range must have distinct, non-overlapping support and resistance
    // bands. A nearby interior pivot cannot be paired across an overlapping band.
    if (!(support.level < resistance.level && support.upper < resistance.lower)) continue;
    const rangeGapPct = resistance.level / support.level - 1;
    if (!(rangeGapPct >= minimumGapPct && rangeGapPct <= maximumGapPct)) continue;
    const resistanceDistancePct = distanceToZone(resistance, currentPrice);
    const supportDistancePct = distanceToZone(support, currentPrice);
    const distanceDifferencePct = Math.abs(resistanceDistancePct - supportDistancePct);
    // Do not silently resolve a midpoint/tie as resistance.
    const anchorSide = distanceDifferencePct <= anchorTieBufferPct
      ? null
      : resistanceDistancePct < supportDistancePct ? "RESISTANCE" : "SUPPORT";
    const anchor = anchorSide === "RESISTANCE" ? resistance
      : anchorSide === "SUPPORT" ? support
      : null;
    const target = anchorSide === "RESISTANCE" ? support
      : anchorSide === "SUPPORT" ? resistance
      : null;
    if (anchor) {
      if (anchor.reactions < minimumAnchorReactions || target.reactions < minimumTargetReactions) continue;
    } else if (Math.max(resistance.reactions, support.reactions) < minimumAnchorReactions ||
               Math.min(resistance.reactions, support.reactions) < minimumTargetReactions) {
      continue;
    }
    pairs.push({
      resistance, support, anchorSide,
      anchorDistancePct: Math.min(resistanceDistancePct, supportDistancePct),
      anchorReactions: anchor ? anchor.reactions : Math.max(resistance.reactions, support.reactions),
      targetReactions: target ? target.reactions : Math.min(resistance.reactions, support.reactions),
      minimumEdgeReactions: Math.min(resistance.reactions, support.reactions),
      maximumEdgeReactions: Math.max(resistance.reactions, support.reactions),
      rangeGapPct,
      combinedReactions: resistance.reactions + support.reactions,
      combinedRecency: resistance.recencyBars + support.recencyBars,
    });
  }
  // Prefer a range whose two boundaries both have repeated evidence before
  // considering which boundary is nearest. This stops a tiny interior pivot
  // from winning solely because price is a few ticks away from it.
  pairs.sort((a, b) => b.minimumEdgeReactions - a.minimumEdgeReactions ||
    b.combinedReactions - a.combinedReactions ||
    b.maximumEdgeReactions - a.maximumEdgeReactions ||
    a.combinedRecency - b.combinedRecency ||
    a.anchorDistancePct - b.anchorDistancePct);
  if (pairs.length) return pairs[0];
  return { resistance: null, support: null, anchorSide: null, rangeGapPct: null };
}

/**
 * Limit Reach v8: repeated intraday range edges with edge-anchored 1m entry timing.
 *
 * Structure:
 * - Four-hour native 1m candles identify repeated micro-range edges.
 * - 5m candles remain the structural fallback when 1m history is unavailable.
 * - The active entry edge requires three independent reactions; its opposing target edge requires two.
 * - The latest closed 1m candle times the edge rejection; the detector no longer
 *   waits for the 5m candle to finish after a range touch.
 * - Targets use the opposite repeated edge, not an arbitrary fixed percentage.
 * - Breakout invalidation, stop placement, target bounds, minimum reward/risk,
 *   and downstream signal-quality checks remain mandatory.
 * - No network, D1 or KV calls are made by this pure strategy module.
 */
export function analyzeLimitReach(symbol, rows, now = Date.now(), diagnostics = null, entryRows = null) {
  const reject = (reason, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({
      symbol: String(symbol || "").toUpperCase(),
      strategy: "LIMIT_REACH_RANGE_REVERSAL",
      reason,
      ...details,
    });
    return null;
  };

  const marketSymbol = String(symbol || "").toUpperCase();
  const historicalProfile = HISTORICAL_RANGE_PROFILES[marketSymbol] || null;
  const candles = normalizeCandles(rows, Number(now), historicalProfile ? 2016 : 288);
  const oneCandles = normalizeCandles(entryRows, Number(now)).slice(-240);
  const lastOne = oneCandles[oneCandles.length - 1] || null;
  const oneAgeMs = lastOne ? Number(now) - lastOne.closeAt : Infinity;
  const oneMinuteReady = oneCandles.length >= 48 && oneAgeMs >= 0 && oneAgeMs <= 2 * 60_000;
  const atrOne = oneMinuteReady ? calculateAtr(oneCandles) : 0;
  const useOneMinute = oneMinuteReady && atrOne > 0;

  const lastFive = candles[candles.length - 1] || null;
  const fiveAgeMs = lastFive ? Number(now) - lastFive.closeAt : Infinity;
  const atrFive = candles.length >= 2 ? calculateAtr(candles) : 0;
  const fiveMinuteReady = candles.length >= 72 && fiveAgeMs >= 0 &&
    fiveAgeMs <= 7 * 60_000 && atrFive > 0 && Number(lastFive?.close) > 0;
  // A delayed 5m context must not veto a fresh 1m range. Require three hours
  // of 1m bars before using it as the sole structure source.
  const oneMinuteStructureReady = useOneMinute && oneCandles.length >= 180;
  if (!fiveMinuteReady && !oneMinuteStructureReady) {
    const reason = candles.length < 72
      ? "LIMIT_REACH_INSUFFICIENT_CLOSED_5M_HISTORY"
      : fiveAgeMs < 0 || fiveAgeMs > 7 * 60_000
        ? "LIMIT_REACH_STALE_OR_FUTURE_5M_CANDLE"
        : "LIMIT_REACH_5M_ATR_UNAVAILABLE";
    return reject(reason, {
      closedBars: candles.length,
      minimumBars: 72,
      candleAgeMs: fiveAgeMs,
      oneMinuteHistory: oneCandles.length,
      oneMinuteAgeMs: Number.isFinite(oneAgeMs) ? oneAgeMs : null,
      oneMinuteStructureMinimumBars: 180,
    });
  }

  const entryCandles = useOneMinute ? oneCandles : candles;
  const entryAtr = useOneMinute ? atrOne : atrFive;
  const last = entryCandles[entryCandles.length - 1];
  const currentPrice = last.close;

  const fiveZones = fiveMinuteReady
    ? discoverZones(candles, atrFive, currentPrice, {
        atrMultiplier: 0.65,
        minTolerancePct: 0.0010,
        maxTolerancePct: 0.005,
        minSeparationBars: 6,
        maxRecencyBars: historicalProfile ? 2016 : 288,
        maxDistancePct: 0.05,
        minimumReactions: 2,
        pivotLeftBars: historicalProfile ? 3 : 2,
        pivotRightBars: historicalProfile ? 3 : 2,
        timeframe: "5m",
      })
    : { highs: [], lows: [], pivotHighs: 0, pivotLows: 0 };
  const oneZones = useOneMinute
    ? discoverZones(oneCandles, atrOne, currentPrice, {
        atrMultiplier: 1.25,
        minTolerancePct: 0.0012,
        maxTolerancePct: 0.005,
        minSeparationBars: 8,
        maxRecencyBars: 240,
        maxDistancePct: 0.04,
        minimumReactions: 2,
        timeframe: "1m",
        closePivotFallback: true,
      })
    : { highs: [], lows: [], pivotHighs: 0, pivotLows: 0 };

  const structuralCandidates = [];
  if (fiveMinuteReady) structuralCandidates.push({ timeframe: "5m", zones: fiveZones });
  if (useOneMinute) structuralCandidates.push({ timeframe: "1m", zones: oneZones });
  let selectedRange = { resistance: null, support: null, anchorSide: null, rangeGapPct: null };
  let selectedStructure = structuralCandidates[0] || { timeframe: useOneMinute ? "1m" : "5m", zones: { highs: [], lows: [] } };
  for (const candidate of structuralCandidates) {
    const pairedRange = selectRangeEdges(candidate.zones.highs, candidate.zones.lows, currentPrice);
    if (pairedRange.resistance && pairedRange.support) {
      selectedRange = { ...pairedRange, structureTimeframe: candidate.timeframe };
      selectedStructure = candidate;
      break;
    }
  }
  const resistanceZones = selectedStructure.zones.highs || [];
  const supportZones = selectedStructure.zones.lows || [];
  const resistance = selectedRange.resistance || null;
  const support = selectedRange.support || null;
  if (!resistance || !support || !(selectedRange.rangeGapPct >= 0.002 && selectedRange.rangeGapPct <= 0.045)) {
    return reject("LIMIT_REACH_NO_VALID_PAIRED_RANGE", {
      entryTimeframe: useOneMinute ? "1m" : "5m",
      structureTimeframe: selectedStructure.timeframe,
      resistanceZones: resistanceZones.length,
      supportZones: supportZones.length,
      minimumAnchorReactions: 3,
      minimumTargetReactions: 2,
      fiveMinuteContextFresh: fiveMinuteReady,
      fiveMinuteCandleAgeMs: Number.isFinite(fiveAgeMs) ? fiveAgeMs : null,
      selectedRangeGapPct: selectedRange.rangeGapPct ?? null,
      oneMinuteHistory: oneCandles.length,
      fiveMinutePivotHighs: fiveZones.pivotHighs,
      fiveMinutePivotLows: fiveZones.pivotLows,
      oneMinutePivotHighs: oneZones.pivotHighs,
      oneMinutePivotLows: oneZones.pivotLows,
    });
  }

  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const touchBuffer = Math.max(entryAtr * 0.22, currentPrice * 0.00025);
  const departure = Math.max(entryAtr * 0.12, currentPrice * 0.00012);
  const recentBars = useOneMinute ? entryCandles.slice(-3) : [last];
  const resistanceTouch = (candle) => Boolean(resistance &&
    candle.high >= resistance.lower - touchBuffer &&
    candle.high <= resistance.upper + entryAtr * 0.75);
  const supportTouch = (candle) => Boolean(support &&
    candle.low <= support.upper + touchBuffer &&
    candle.low >= support.lower - entryAtr * 0.75);
  const edgeTouchEvents = recentBars.map((candle) => ({
    candle,
    touchesResistance: resistanceTouch(candle),
    touchesSupport: supportTouch(candle),
  })).filter((event) => event.touchesResistance || event.touchesSupport);
  const latestEdgeTouch = edgeTouchEvents.at(-1) || null;
  const latestTouchedEdge = !latestEdgeTouch ? null
    : latestEdgeTouch.touchesResistance && latestEdgeTouch.touchesSupport ? "BOTH"
    : latestEdgeTouch.touchesResistance ? "RESISTANCE" : "SUPPORT";
  const touchedResistance = edgeTouchEvents.some((event) => event.touchesResistance);
  const touchedSupport = edgeTouchEvents.some((event) => event.touchesSupport);
  const latestTouchCandle = latestEdgeTouch?.candle || null;
  const latestTouchBody = latestTouchCandle ? Math.abs(latestTouchCandle.close - latestTouchCandle.open) : 0;
  const latestTouchUpperWick = latestTouchCandle
    ? latestTouchCandle.high - Math.max(latestTouchCandle.open, latestTouchCandle.close) : 0;
  const latestTouchLowerWick = latestTouchCandle
    ? Math.min(latestTouchCandle.open, latestTouchCandle.close) - latestTouchCandle.low : 0;
  const previous = entryCandles.length > 1 ? entryCandles[entryCandles.length - 2] : null;
  const shortMomentumAway = Boolean(previous && last.close < previous.close && last.close < last.open);
  const longMomentumAway = Boolean(previous && last.close > previous.close && last.close > last.open);
  const maxEntryChase = Math.max(entryAtr * 0.85, currentPrice * 0.0012);
  const latestTouchWickFloor = Math.max(
    latestTouchBody * (useOneMinute ? 0.15 : 0.25),
    entryAtr * (useOneMinute ? 0.06 : 0.08),
  );

  const shortRejection = Boolean(latestTouchedEdge === "RESISTANCE" &&
    latestTouchCandle && latestTouchUpperWick >= latestTouchWickFloor &&
    latestTouchCandle.close < resistance.level - departure &&
    latestTouchCandle.close < latestTouchCandle.open &&
    currentPrice <= resistance.level - departure &&
    resistance.level - currentPrice <= maxEntryChase);
  const longRejection = Boolean(latestTouchedEdge === "SUPPORT" &&
    latestTouchCandle && latestTouchLowerWick >= latestTouchWickFloor &&
    latestTouchCandle.close > support.level + departure &&
    latestTouchCandle.close > latestTouchCandle.open &&
    currentPrice >= support.level + departure &&
    currentPrice - support.level <= maxEntryChase);
  const rejectionCandle = shortRejection || longRejection ? latestTouchCandle : null;

  if (shortRejection === longRejection) {
    return reject("LIMIT_REACH_NO_CONFIRMED_EDGE_REJECTION", {
      entryTimeframe: useOneMinute ? "1m" : "5m",
      touchedResistance,
      touchedSupport,
      latestTouchedEdge,
      latestTouchAtMs: latestTouchCandle?.closeAt ?? null,
      latestTouchAmbiguous: latestTouchedEdge === "BOTH",
      resistance: resistance?.level ?? null,
      support: support?.level ?? null,
      resistanceReactions: resistance?.reactions ?? 0,
      supportReactions: support?.reactions ?? 0,
      upperWickToAtr: upperWick / entryAtr,
      lowerWickToAtr: lowerWick / entryAtr,
      oneMinuteHistory: oneCandles.length,
      rangeGapPct: selectedRange.rangeGapPct,
      rangeAnchorSide: selectedRange.anchorSide,
      touchLookbackBars: useOneMinute ? 3 : 1,
      shortMomentumAway,
      longMomentumAway,
    });
  }

  const side = shortRejection ? "SHORT" : "LONG";
  const signalZone = side === "SHORT" ? resistance : support;
  const opposingZone = side === "SHORT" ? support : resistance;
  const entry = last.close;
  const stopAnchorPrice = side === "SHORT"
    ? Math.max(signalZone.upper, last.high)
    : Math.min(signalZone.lower, last.low);
  const stopBuffer = Math.max(entryAtr * 0.45, entry * 0.00025);
  const stopPrice = side === "SHORT"
    ? stopAnchorPrice + stopBuffer
    : stopAnchorPrice - stopBuffer;
  const stopDistance = Math.abs(stopPrice - entry);

  const minimumTargetPct = historicalProfile
    ? Math.max(0.20, historicalProfile.medianFullSwingPct * 0.35)
    : 0.20;
  const validTargets = opposingZone
    ? [{
        zone: opposingZone,
        price: side === "SHORT" ? opposingZone.upper : opposingZone.lower,
      }].map((item) => ({
        ...item,
        targetPct: side === "SHORT"
          ? (1 - item.price / entry) * 100
          : (item.price / entry - 1) * 100,
      })).filter((item) => item.targetPct >= minimumTargetPct && item.targetPct <= 4.0)
    : [];

  let targetPrice;
  let targetSource;
  let targetZone = null;
  if (validTargets.length) {
    // The outer confirmed range edge is the actual range target. A nearer
    // micro-pivot must not prematurely cap an otherwise valid range rotation.
    targetZone = validTargets[0].zone;
    targetPrice = validTargets[0].price;
    targetSource = "OPPOSING_REPEATED_RANGE_EDGE";
  } else {
    return reject("LIMIT_REACH_OPPOSING_RANGE_EDGE_UNAVAILABLE", {
      side, entry, signalZone: signalZone?.level ?? null,
      opposingZone: opposingZone?.level ?? null,
      rangeGapPct: selectedRange.rangeGapPct ?? null,
    });
  }

  const stopPct = side === "SHORT"
    ? (stopPrice / entry - 1) * 100
    : (1 - stopPrice / entry) * 100;
  const targetPct = side === "SHORT"
    ? (1 - targetPrice / entry) * 100
    : (targetPrice / entry - 1) * 100;
  const rewardRisk = targetPct / Math.max(stopPct, 1e-9);
  if (!(stopPct >= 0.08 && stopPct <= 1.25 && targetPct >= minimumTargetPct && targetPct <= 4.0 && rewardRisk >= 1.45)) {
    return reject("LIMIT_REACH_RANGE_TRADE_NOT_WORTH_TAKING", {
      side, stopPct, targetPct, rewardRisk, stopAnchorPrice, targetSource,
      entryTimeframe: useOneMinute ? "1m" : "5m",
      minimumRewardRisk: 1.45, minimumTargetPct, maximumStopPct: 1.25, maximumTargetPct: 4.0,
      signalZoneReactions: signalZone.reactions,
      opposingZoneReactions: targetZone?.reactions ?? 0,
    });
  }

  // This is a ranking evidence score, not a calibrated probability of winning.
  // It uses both range edges and the actual rejection wick instead of awarding
  // a fixed high score from the signal edge alone.
  const rejectionWickStrength = (side === "SHORT" ? upperWick : lowerWick) / entryAtr;
  const reactionEvidence = Math.min(0.08, Math.max(0, signalZone.reactions + opposingZone.reactions - 6) * 0.01);
  const wickEvidence = clamp(rejectionWickStrength * 0.02, 0, 0.06);
  const rangeEvidence = selectedRange.rangeGapPct >= 0.007 && selectedRange.rangeGapPct <= 0.012 ? 0.03 : 0.01;
  const timeframeEvidence = useOneMinute ? 0.02 : 0;
  const confidence = clamp(0.72 + reactionEvidence + wickEvidence + rangeEvidence + timeframeEvidence, 0.72, 0.90);
  const calibratedHoldMinutes = historicalProfile
    ? Math.round(clamp(historicalProfile.averageIntervalMinutes * 2.5, 60, 90))
    : 180;
  const edgeComponent = side === "SHORT"
    ? "LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS"
    : "LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS";
  const scoreComponents = [
    edgeComponent,
    "LIMIT_REACH_VOLATILITY_ADAPTIVE_ZONE",
    "LIMIT_REACH_CURRENT_EDGE_REJECTION",
    "LIMIT_REACH_OPPOSITE_ZONE_TARGET",
    "LIMIT_REACH_BREAKOUT_INVALIDATION",
    "LIMIT_REACH_DIRECTION_LOCKED_TO_LATEST_EDGE",
  ];

  return {
    symbol: String(symbol || "").toUpperCase(),
    side,
    entry,
    stopPrice,
    targetPrice,
    stopPct,
    targetPct,
    confidence,
    scoreComponents,
    scoreModel: "limit-reach-paired-range-rejection-v9",
    strategy: "LIMIT_REACH_RANGE_REVERSAL",
    regime: "COUNTER_TREND_REVERSAL",
    mode: "TREND_HOLD",
    holdMinutes: calibratedHoldMinutes,
    entryTimeframe: useOneMinute ? "1m" : "5m",
    edgeRejectionConfirmed: Boolean(rejectionCandle),
    rejectionAtMs: rejectionCandle?.closeAt ?? last.closeAt,
    directionEvidence: {
      side,
      triggerEdge: side === "SHORT" ? "RESISTANCE" : "SUPPORT",
      latestEdgeTouchAtMs: rejectionCandle?.closeAt ?? null,
      directionLockedToLatestTouch: true,
    },
    historicalProfile: historicalProfile ? {
      observationWindowDays: 7,
      averageSwingIntervalMinutes: historicalProfile.averageIntervalMinutes,
      medianSwingIntervalMinutes: historicalProfile.medianIntervalMinutes,
      medianFullSwingPct: historicalProfile.medianFullSwingPct,
    } : null,
    zoneTimeframe: signalZone.timeframe || selectedRange.structureTimeframe || "5m",
    rangeGapPct: selectedRange.rangeGapPct,
    rangeAnchorSide: side === "SHORT" ? "RESISTANCE" : "SUPPORT",
    targetZonePrice: targetPrice,
    targetSource,
    stopAnchorPrice,
    repeatedTouches: {
      high: resistance?.reactions ?? 0,
      low: support?.reactions ?? 0,
    },
    zones: {
      resistance: resistance ? {
        level: resistance.level, lower: resistance.lower, upper: resistance.upper,
        reactions: resistance.reactions, recencyBars: resistance.recencyBars,
      } : null,
      support: support ? {
        level: support.level, lower: support.lower, upper: support.upper,
        reactions: support.reactions, recencyBars: support.recencyBars,
      } : null,
      target: zoneId(targetZone),
      invalidation: zoneId(signalZone),
    },
    evidenceScore: Math.round(confidence * 100),
    reason: "Limit Reach v9 confirmed a " + side.toLowerCase() +
      " rejection at a repeated " + (side === "SHORT" ? "resistance" : "support") +
      " edge near " + signalZone.level.toPrecision(8) +
      " after " + signalZone.reactions + " independent reactions. Entry timing: " +
      (useOneMinute ? "closed 1m candle" : "closed 5m candle") +
      (historicalProfile ? "; 7d profile median swing interval " + historicalProfile.medianIntervalMinutes +
        "m and median full swing " + historicalProfile.medianFullSwingPct.toFixed(3) + "%" : "") +
      "; target source: " + targetSource + " at " + targetPrice.toPrecision(8) +
      ". The active entry edge has at least three reactions and the opposing target edge at least two; entry requires a real rejection wick; stop is beyond the triggering edge and minimum 1.45R remains active.",
  };
}
