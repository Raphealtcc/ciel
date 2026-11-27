const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

function normalizeCandles(rows, now) {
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
  return [...byClose.values()].sort((a, b) => a.closeAt - b.closeAt).slice(-288);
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
 * A pivot is only admitted after its two right-hand candles have closed.
 * This is deliberately causal: no completed-session extrema or future candles.
 */
function findConfirmedPivots(candles, atr) {
  const highs = [], lows = [];
  for (let i = 2; i < candles.length - 2; i++) {
    const c = candles[i], left1 = candles[i - 1], left2 = candles[i - 2], right1 = candles[i + 1], right2 = candles[i + 2];
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const body = Math.abs(c.close - c.open);
    const wickFloor = Math.max(body * 0.25, atr * 0.08);
    if (c.high >= left1.high && c.high >= left2.high && c.high > right1.high && c.high > right2.high &&
        upperWick >= wickFloor && c.high - Math.min(c.close, right1.close, right2.close) >= atr * 0.12) {
      highs.push({ index: i, price: c.high, strength: upperWick / Math.max(atr, 1e-12) });
    }
    if (c.low <= left1.low && c.low <= left2.low && c.low < right1.low && c.low < right2.low &&
        lowerWick >= wickFloor && Math.max(c.close, right1.close, right2.close) - c.low >= atr * 0.12) {
      lows.push({ index: i, price: c.low, strength: lowerWick / Math.max(atr, 1e-12) });
    }
  }
  return { highs, lows };
}

/*
 * Build price zones from independent rejection episodes. Consecutive candles
 * around one move cannot inflate the reaction count: pivots must be separated
 * by at least six 5m bars.
 */
function buildZones(pivots, atr, currentPrice, latestIndex) {
  const tolerance = clamp(atr * 0.28, currentPrice * 0.0007, currentPrice * 0.0025);
  const sorted = [...pivots].sort((a, b) => a.price - b.price);
  const clusters = [];
  for (const pivot of sorted) {
    let cluster = clusters.find((item) => Math.abs(pivot.price - item.level) <= tolerance);
    if (!cluster) {
      clusters.push({ points: [pivot], level: pivot.price });
      continue;
    }
    if (cluster.points.some((point) => Math.abs(point.index - pivot.index) < 6)) continue;
    cluster.points.push(pivot);
    cluster.level = average(cluster.points.map((point) => point.price));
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
      active: points.length >= 2 && recencyBars <= 144,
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
  return Number(zone.level.toPrecision(10));
}

/**
 * Limit Reach v2: rolling intraday support/resistance rotation.
 *
 * - Uses only closed 5m candles already supplied by the feed.
 * - Builds zones from confirmed, independent swing-rejection episodes.
 * - Trades only a fresh rejection at a repeatedly respected range edge.
 * - Requires price to be bracketed by an upper and lower zone.
 * - Stops fading a zone after two closes confirm a breakout.
 * - Targets the opposite zone; mid-range candles do not generate signals.
 * - No network calls, D1 reads/writes, or mutable global state.
 */
export function analyzeLimitReach(symbol, rows, now = Date.now(), diagnostics = null) {
  const reject = (reason, details = {}) => {
    if (Array.isArray(diagnostics)) diagnostics.push({
      symbol: String(symbol || "").toUpperCase(),
      strategy: "LIMIT_REACH_RANGE_REVERSAL",
      reason,
      ...details,
    });
    return null;
  };

  const candles = normalizeCandles(rows, Number(now));
  if (candles.length < 72) {
    return reject("LIMIT_REACH_INSUFFICIENT_CLOSED_5M_HISTORY", { closedBars: candles.length, minimumBars: 72 });
  }
  const last = candles[candles.length - 1];
  const candleAgeMs = Number(now) - last.closeAt;
  if (candleAgeMs < 0 || candleAgeMs > 7 * 60_000) {
    return reject("LIMIT_REACH_STALE_OR_FUTURE_CANDLE", { candleAgeMs });
  }

  const atr = calculateAtr(candles);
  if (!(atr > 0 && last.close > 0)) return reject("LIMIT_REACH_ATR_UNAVAILABLE", { atr, lastClose: last.close });

  const pivots = findConfirmedPivots(candles, atr);
  const highs = buildZones(pivots.highs, atr, last.close, candles.length - 1)
    .filter((zone) => zone.level > last.close && zone.level / last.close - 1 <= 0.04)
    .sort((a, b) => a.level - b.level);
  const lows = buildZones(pivots.lows, atr, last.close, candles.length - 1)
    .filter((zone) => zone.level < last.close && last.close / zone.level - 1 <= 0.04)
    .sort((a, b) => b.level - a.level);

  const resistance = highs.find((zone) => !isBroken(zone, candles, "RESISTANCE", atr));
  const support = lows.find((zone) => !isBroken(zone, candles, "SUPPORT", atr));
  if (!resistance || !support || resistance.lower <= support.upper) {
    return reject("LIMIT_REACH_NO_VALID_BRACKETING_ZONES", {
      resistanceZones: highs.length, supportZones: lows.length,
      nearestResistance: resistance?.level ?? null, nearestSupport: support?.level ?? null,
      pivotHighs: pivots.highs.length, pivotLows: pivots.lows.length,
    });
  }

  const body = Math.abs(last.close - last.open);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const touchBuffer = atr * 0.22;
  const departure = atr * 0.12;
  const touchedResistance = last.high >= resistance.lower - touchBuffer && last.high <= resistance.upper + atr * 0.75;
  const touchedSupport = last.low <= support.upper + touchBuffer && last.low >= support.lower - atr * 0.75;
  const shortRejection = touchedResistance && last.close < resistance.level - departure &&
    last.close < last.open && upperWick >= Math.max(body * 0.35, atr * 0.10);
  const longRejection = touchedSupport && last.close > support.level + departure &&
    last.close > last.open && lowerWick >= Math.max(body * 0.35, atr * 0.10);

  if (shortRejection === longRejection) {
    return reject("LIMIT_REACH_NO_CONFIRMED_EDGE_REJECTION", {
      touchedResistance, touchedSupport, resistance: resistance.level, support: support.level,
      resistanceReactions: resistance.reactions, supportReactions: support.reactions,
      upperWickToAtr: upperWick / atr, lowerWickToAtr: lowerWick / atr,
    });
  }

  const side = shortRejection ? "SHORT" : "LONG";
  const entry = last.close;
  // The stop must sit beyond both the repeated range edge and the
  // rejection candle that triggered entry. A stop inside that wick can be
  // crossed by the very move used to confirm the setup.
  const stopAnchorPrice = side === "SHORT"
    ? Math.max(resistance.upper, last.high)
    : Math.min(support.lower, last.low);
  const stopPrice = side === "SHORT"
    ? stopAnchorPrice + atr * 0.45
    : stopAnchorPrice - atr * 0.45;
  const targetPrice = side === "SHORT" ? support.upper : resistance.lower;
  const stopPct = side === "SHORT"
    ? (stopPrice / entry - 1) * 100
    : (1 - stopPrice / entry) * 100;
  const targetPct = side === "SHORT"
    ? (1 - targetPrice / entry) * 100
    : (targetPrice / entry - 1) * 100;
  const rewardRisk = targetPct / Math.max(stopPct, 1e-9);

  if (!(stopPct >= 0.08 && stopPct <= 1.25 && targetPct >= 0.20 && targetPct <= 4.0 && rewardRisk >= 1.45)) {
    return reject("LIMIT_REACH_RANGE_TRADE_NOT_WORTH_TAKING", {
      side, stopPct, targetPct, rewardRisk, stopAnchorPrice, minimumRewardRisk: 1.45,
      maximumStopPct: 1.25, maximumTargetPct: 4.0,
    });
  }

  const reactionCount = resistance.reactions + support.reactions;
  const confidence = clamp(0.76 + Math.min(0.08, (reactionCount - 4) * 0.01) +
    Math.min(0.04, (resistance.strength + support.strength) * 0.01), 0.76, 0.88);
  const targetZone = side === "SHORT" ? support : resistance;
  const stopZone = side === "SHORT" ? resistance : support;

  return {
    symbol: String(symbol || "").toUpperCase(),
    side,
    entry,
    stopPct,
    targetPct,
    confidence,
    scoreComponents: [
      "LIMIT_REACH_REPEATED_RESISTANCE_REJECTIONS",
      "LIMIT_REACH_REPEATED_SUPPORT_REJECTIONS",
      "LIMIT_REACH_CURRENT_EDGE_REJECTION",
      "LIMIT_REACH_OPPOSITE_ZONE_TARGET",
      "LIMIT_REACH_BREAKOUT_INVALIDATION",
    ],
    scoreModel: "limit-reach-causal-rotation-v2",
    strategy: "LIMIT_REACH_RANGE_REVERSAL",
    regime: "COUNTER_TREND_REVERSAL",
    mode: "TREND_HOLD",
    holdMinutes: 180,
    rsi: null,
    bounce: null,
    cci: null,
    stochRsi: null,
    rangePositionPct: null,
    targetZonePrice: targetPrice,
    stopAnchorPrice,
    repeatedTouches: { high: resistance.reactions, low: support.reactions },
    zones: {
      resistance: { level: resistance.level, lower: resistance.lower, upper: resistance.upper, reactions: resistance.reactions, recencyBars: resistance.recencyBars },
      support: { level: support.level, lower: support.lower, upper: support.upper, reactions: support.reactions, recencyBars: support.recencyBars },
      target: zoneId(targetZone),
      invalidation: zoneId(stopZone),
    },
    reason: "Limit Reach v2 confirmed a " + side.toLowerCase() + " rejection at " +
      (side === "SHORT" ? "repeated resistance " : "repeated support ") +
      (side === "SHORT" ? resistance.level : support.level).toPrecision(8) +
      " after " + (side === "SHORT" ? resistance.reactions : support.reactions) +
      " independent reactions; target is the opposite repeated zone at " +
      targetPrice.toPrecision(8) + ". Stop is beyond the range edge and triggering rejection wick; two confirmed closes beyond a zone invalidate fading it.",
  };
}
