const FIVE_MINUTES = 5 * 60_000;
const HOUR = 60 * 60_000;
const FOUR_HOURS = 4 * HOUR;
const SHADOW_KEY = "ciel:advisor:opportunity-shadow:v1";
const SHADOW_HORIZONS = [60, 240, 720, 1440];

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeFiveMinuteCandles(rows, now) {
  const byTime = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const openTime = finiteNumber(row?.open_ts_ms);
    const closeTime = finiteNumber(row?.close_ts_ms) ?? (openTime == null ? null : openTime + FIVE_MINUTES);
    const open = finiteNumber(row?.open_price);
    const high = finiteNumber(row?.high_price);
    const low = finiteNumber(row?.low_price);
    const close = finiteNumber(row?.close_price);
    const volume = finiteNumber(row?.volume) ?? 0;
    if (!(openTime > 0 && closeTime > 0 && closeTime <= now && open > 0 && high >= low && low > 0 && close > 0)) continue;
    byTime.set(closeTime, { t: closeTime, openTime, o: open, h: high, l: low, c: close, v: Math.max(0, volume) });
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t).slice(-300);
}

function aggregateCandles(bars, intervalMs, minimumCoverage, now) {
  const grouped = new Map();
  for (const bar of bars) {
    const bucket = Math.floor(bar.openTime / intervalMs) * intervalMs;
    if (!Number.isFinite(bucket) || bucket + intervalMs > now + 1) continue;
    const current = grouped.get(bucket) || {
      t: bucket + intervalMs, openTime: bucket, o: bar.o,
      h: bar.h, l: bar.l, c: bar.c, v: 0, count: 0
    };
    current.h = Math.max(current.h, bar.h);
    current.l = Math.min(current.l, bar.l);
    current.c = bar.c;
    current.v += bar.v;
    current.count += 1;
    grouped.set(bucket, current);
  }
  return [...grouped.values()].filter((bar) => bar.count >= minimumCoverage).sort((a, b) => a.t - b.t);
}

function emaValues(values, period) {
  if (values.length < period) return [];
  const multiplier = 2 / (period + 1);
  const output = [values[0]];
  for (let i = 1; i < values.length; i++) output.push(values[i] * multiplier + output[i - 1] * (1 - multiplier));
  return output;
}

function percentageReturn(current, previous) {
  return previous > 0 ? (current / previous - 1) * 100 : null;
}

function buildShadowSetup(symbol, strategy, side, entry, pivot, atr, bar, extra) {
  const rawStop = side === "LONG" ? pivot - atr * 0.12 : pivot + atr * 0.12;
  const stopPrice = side === "LONG" ? Math.min(rawStop, entry * 0.9985) : Math.max(rawStop, entry * 1.0015);
  const stopPct = Math.abs(entry - stopPrice) / entry * 100;
  if (!(Number.isFinite(stopPct) && stopPct >= 0.15 && stopPct <= 2.5)) {
    return {
      strategy, side, status: "REJECTED",
      reason: "SHADOW_STOP_DISTANCE_OUTSIDE_0_15_TO_2_5_PERCENT",
      entry, stopPct: Number.isFinite(stopPct) ? Number(stopPct.toFixed(4)) : null,
      ...extra
    };
  }
  const targetPct = Math.max(0.25, stopPct * 1.6);
  const targetPrice = side === "LONG" ? entry * (1 + targetPct / 100) : entry * (1 - targetPct / 100);
  return {
    symbol, strategy, side, status: "TRIGGERED",
    reason: "Independent shadow entry trigger confirmed; excluded from live and paper order candidates",
    entry, stopPrice, targetPrice,
    stopPct: Number(stopPct.toFixed(4)), targetPct: Number(targetPct.toFixed(4)),
    riskReward: 1.6, entryAtMs: bar.t,
    entryBar: { t: bar.t, h: bar.h, l: bar.l, c: bar.c },
    ...extra
  };
}

export function analyzeOpportunityAwareness(symbol, candleRows, now = Date.now()) {
  const bars = normalizeFiveMinuteCandles(candleRows, now);
  const insufficient = (reason) => ({
    symbol, at: now, coverage: { fiveMinuteBars: bars.length, hourlyBars: 0, fourHourBars: 0 },
    trend: { state: "INSUFFICIENT_HISTORY", direction: null, reason },
    setups: [], bars
  });
  if (bars.length < 60) return insufficient("Fewer than 60 fresh closed five-minute candles are available.");

  const hourly = aggregateCandles(bars, HOUR, 10, now);
  const fourHourly = aggregateCandles(bars, FOUR_HOURS, 42, now);
  const closes1h = hourly.map((bar) => bar.c);
  const ema9Series = emaValues(closes1h, 9);
  const ema21Series = emaValues(closes1h, 21);
  if (hourly.length < 22 || ema9Series.length < 22 || ema21Series.length < 22) {
    return {
      symbol, at: now,
      coverage: { fiveMinuteBars: bars.length, hourlyBars: hourly.length, fourHourBars: fourHourly.length },
      trend: { state: "INSUFFICIENT_HISTORY", direction: null, reason: "At least 22 completed hourly bars are required for the hourly EMA9/EMA21 trend check." },
      setups: [], bars
    };
  }

  const lastHour = hourly[hourly.length - 1];
  const ema9 = ema9Series[ema9Series.length - 1];
  const ema21 = ema21Series[ema21Series.length - 1];
  const priorEma9 = ema9Series[ema9Series.length - 4];
  const return6h = percentageReturn(lastHour.c, hourly[hourly.length - 7]?.c);
  const latestFiveMinute = bars[bars.length - 1];
  const target24hTimestamp = latestFiveMinute.t - 24 * HOUR;
  const return24hBase = bars.reduce((closest, bar) =>
    !closest || Math.abs(bar.t - target24hTimestamp) < Math.abs(closest.t - target24hTimestamp) ? bar : closest, null);
  const return24h = return24hBase && Math.abs(return24hBase.t - target24hTimestamp) <= 10 * 60_000
    ? percentageReturn(latestFiveMinute.c, return24hBase.c)
    : null;
  const bullish1h = ema9 > ema21 && ema9 > priorEma9 && lastHour.c > ema9 && return6h != null && return6h > 0.15;
  const bearish1h = ema9 < ema21 && ema9 < priorEma9 && lastHour.c < ema9 && return6h != null && return6h < -0.15;

  let bullish4h = null, bearish4h = null, return8h = null;
  if (fourHourly.length >= 3) {
    const closes4h = fourHourly.map((bar) => bar.c);
    const ema3Series = emaValues(closes4h, 3);
    if (ema3Series.length >= 3) {
      const last4h = fourHourly[fourHourly.length - 1];
      const ema3 = ema3Series[ema3Series.length - 1];
      const priorEma3 = ema3Series[ema3Series.length - 2];
      return8h = percentageReturn(last4h.c, fourHourly[fourHourly.length - 3]?.c);
      bullish4h = last4h.c > ema3 && ema3 > priorEma3 && return8h != null && return8h > 0.15;
      bearish4h = last4h.c < ema3 && ema3 < priorEma3 && return8h != null && return8h < -0.15;
    }
  }

  let direction = null, state = "NO_CLEAR_TREND";
  let reason = "Hourly EMA direction, slope and six-hour return do not agree.";
  if (bullish1h && bearish4h === true) {
    state = "MULTI_TIMEFRAME_CONFLICT";
    reason = "Hourly trend is bullish but the four-hour trend check is bearish.";
  } else if (bearish1h && bullish4h === true) {
    state = "MULTI_TIMEFRAME_CONFLICT";
    reason = "Hourly trend is bearish but the four-hour trend check is bullish.";
  } else if (bullish1h) {
    direction = "LONG";
    state = bullish4h === true ? "BULLISH_1H_4H_ALIGNED" : "BULLISH_1H_ONLY";
    reason = bullish4h === true
      ? "Hourly EMA9/EMA21, hourly slope, six-hour return and four-hour direction agree."
      : "Hourly trend is bullish; four-hour confirmation is unavailable or neutral.";
  } else if (bearish1h) {
    direction = "SHORT";
    state = bearish4h === true ? "BEARISH_1H_4H_ALIGNED" : "BEARISH_1H_ONLY";
    reason = bearish4h === true
      ? "Hourly EMA9/EMA21, hourly slope, six-hour return and four-hour direction agree."
      : "Hourly trend is bearish; four-hour confirmation is unavailable or neutral.";
  }

  const closes5m = bars.map((bar) => bar.c);
  const ema9m5Series = emaValues(closes5m.slice(-80), 9);
  const ema9m5 = ema9m5Series.length ? ema9m5Series[ema9m5Series.length - 1] : null;
  const trueRanges = [];
  for (let i = Math.max(1, bars.length - 15); i < bars.length; i++) {
    const bar = bars[i], previousClose = bars[i - 1].c;
    trueRanges.push(Math.max(bar.h - bar.l, Math.abs(bar.h - previousClose), Math.abs(bar.l - previousClose)));
  }
  const atr = trueRanges.length ? trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length : 0;
  const last = bars[bars.length - 1], previous = bars[bars.length - 2];
  const setups = [];

  if (direction && atr > 0 && ema9m5 > 0) {
    const recentPullback = bars.slice(-7, -1);
    const pullbackPressure = recentPullback.some((bar, index) => direction === "LONG" ? bar.c < bar.o || index > 0 && bar.c < recentPullback[index - 1].c : bar.c > bar.o || index > 0 && bar.c > recentPullback[index - 1].c);
    const touched = pullbackPressure && recentPullback.some((bar) => bar.l <= ema9m5 + atr * 0.45 && bar.h >= ema9m5 - atr * 0.85);
    const reclaim = direction === "LONG"
      ? last.c > ema9m5 && last.c > last.o && last.c > previous.c
      : last.c < ema9m5 && last.c < last.o && last.c < previous.c;
    if (touched && reclaim) {
      const pivot = direction === "LONG"
        ? Math.min(...bars.slice(-7).map((bar) => bar.l))
        : Math.max(...bars.slice(-7).map((bar) => bar.h));
      setups.push(buildShadowSetup(symbol, "HOURLY_TREND_PULLBACK", direction, last.c, pivot, atr, last, {
        trigger: "5m EMA9 pullback and close reclaim",
        ema9m5, touched, reclaim,
        confirmation: "Hourly direction aligned; one-minute confirmation is deliberately not required in this shadow model."
      }));
    } else if (touched) {
      setups.push({
        strategy: "HOURLY_TREND_PULLBACK", side: direction, status: "WAITING_FOR_RECLAIM",
        reason: "Pullback reached the five-minute EMA9 area but the latest candle has not reclaimed in the trend direction.",
        ema9m5, touched, reclaim
      });
    } else {
      setups.push({
        strategy: "HOURLY_TREND_PULLBACK", side: direction, status: "WAITING_FOR_PULLBACK",
        reason: "Broader trend is present; price has not returned to the five-minute EMA9 entry area.",
        ema9m5, touched, reclaim
      });
    }
  } else if (direction) {
    setups.push({
      strategy: "HOURLY_TREND_PULLBACK", side: direction, status: "WAITING_FOR_ENTRY_DATA",
      reason: "ATR or five-minute EMA data is unavailable."
    });
  }

  if (direction && bars.length >= 35 && atr > 0) {
    const base = bars.slice(-26, -6);
    const resistance = Math.max(...base.map((bar) => bar.h));
    const support = Math.min(...base.map((bar) => bar.l));
    const retestBars = bars.slice(-6, -1);
    const averageVolume = bars.slice(-26, -6).reduce((sum, bar) => sum + bar.v, 0) / 20;
    const volumeRatio = averageVolume > 0 ? last.v / averageVolume : null;
    if (direction === "LONG") {
      const breakoutSeen = retestBars.some((bar) => bar.c > resistance);
      const retest = last.l <= resistance + atr * 0.3 && last.l >= resistance - atr * 0.55 && last.c > resistance && last.c > last.o;
      if (breakoutSeen && retest && (volumeRatio != null && volumeRatio >= 0.7)) {
        const pivot = Math.min(...bars.slice(-6).map((bar) => bar.l));
        setups.push(buildShadowSetup(symbol, "HOURLY_BREAKOUT_RETEST", "LONG", last.c, pivot, atr, last, {
          trigger: "Prior range breakout followed by retest and reclaim",
          level: resistance, volumeRatio, minimumVolumeRatio: 0.7
        }));
      } else if (breakoutSeen) {
        setups.push({
          strategy: "HOURLY_BREAKOUT_RETEST", side: "LONG",
          status: retest ? "WAITING_FOR_VOLUME" : "WAITING_FOR_RETEST",
          reason: retest && volumeRatio != null && volumeRatio < 0.7
            ? (volumeRatio == null ? "Breakout retest is visible but volume history is unavailable." : "Breakout retest is visible but volume is below the shadow confirmation threshold.")
            : "Breakout has occurred; a retest and reclaim candle are still required.",
          level: resistance, volumeRatio, minimumVolumeRatio: 0.7
        });
      } else {
        setups.push({ strategy: "HOURLY_BREAKOUT_RETEST", side: "LONG", status: "NO_TRIGGER", reason: "No close above the prior 20-bar range high.", level: resistance, volumeRatio });
      }
    } else {
      const breakoutSeen = retestBars.some((bar) => bar.c < support);
      const retest = last.h >= support - atr * 0.3 && last.h <= support + atr * 0.55 && last.c < support && last.c < last.o;
      if (breakoutSeen && retest && (volumeRatio != null && volumeRatio >= 0.7)) {
        const pivot = Math.max(...bars.slice(-6).map((bar) => bar.h));
        setups.push(buildShadowSetup(symbol, "HOURLY_BREAKOUT_RETEST", "SHORT", last.c, pivot, atr, last, {
          trigger: "Prior range breakdown followed by retest and rejection",
          level: support, volumeRatio, minimumVolumeRatio: 0.7
        }));
      } else if (breakoutSeen) {
        setups.push({
          strategy: "HOURLY_BREAKOUT_RETEST", side: "SHORT",
          status: retest ? "WAITING_FOR_VOLUME" : "WAITING_FOR_RETEST",
          reason: retest && volumeRatio != null && volumeRatio < 0.7
            ? (volumeRatio == null ? "Breakdown retest is visible but volume history is unavailable." : "Breakdown retest is visible but volume is below the shadow confirmation threshold.")
            : "Breakdown has occurred; a retest and rejection candle are still required.",
          level: support, volumeRatio, minimumVolumeRatio: 0.7
        });
      } else {
        setups.push({ strategy: "HOURLY_BREAKOUT_RETEST", side: "SHORT", status: "NO_TRIGGER", reason: "No close below the prior 20-bar range low.", level: support, volumeRatio });
      }
    }
  } else if (direction) {
    setups.push({
      strategy: "HOURLY_BREAKOUT_RETEST", side: direction, status: "INSUFFICIENT_DATA",
      reason: "At least 35 five-minute candles and an ATR estimate are required."
    });
  }

  if (bars.length >= 145 && atr > 0) {
    const priorRange = bars.slice(-145, -1);
    const priorLow = Math.min(...priorRange.map((bar) => bar.l));
    const priorHigh = Math.max(...priorRange.map((bar) => bar.h));
    const longSweep = last.l < priorLow && last.c > priorLow && last.c > last.o;
    const shortSweep = last.h > priorHigh && last.c < priorHigh && last.c < last.o;
    if (longSweep) {
      setups.push(buildShadowSetup(symbol, "TWELVE_HOUR_SWEEP_RECLAIM", "LONG", last.c, last.l, atr, last, {
        trigger: "12h range low swept and reclaimed", level: priorLow,
        trendAlignment: direction === "LONG" ? "ALIGNED" : direction === "SHORT" ? "COUNTER_TREND" : "NO_CONFIRMED_TREND"
      }));
    } else if (shortSweep) {
      setups.push(buildShadowSetup(symbol, "TWELVE_HOUR_SWEEP_RECLAIM", "SHORT", last.c, last.h, atr, last, {
        trigger: "12h range high swept and rejected", level: priorHigh,
        trendAlignment: direction === "SHORT" ? "ALIGNED" : direction === "LONG" ? "COUNTER_TREND" : "NO_CONFIRMED_TREND"
      }));
    } else {
      setups.push({
        strategy: "TWELVE_HOUR_SWEEP_RECLAIM", side: null, status: "NO_TRIGGER",
        reason: "No completed five-minute candle has swept and reclaimed the prior 12-hour range extreme.",
        priorLow, priorHigh
      });
    }
  } else {
    setups.push({
      strategy: "TWELVE_HOUR_SWEEP_RECLAIM", side: null, status: "INSUFFICIENT_DATA",
      reason: "At least 80 fresh five-minute candles are required to evaluate a 12-hour sweep."
    });
  }

  return {
    symbol, at: now,
    coverage: {
      fiveMinuteBars: bars.length, hourlyBars: hourly.length, fourHourBars: fourHourly.length,
      return6hPct: return6h == null ? null : Number(return6h.toFixed(4)),
      return8hPct: return8h == null ? null : Number(return8h.toFixed(4)),
      return24hPct: return24h == null ? null : Number(return24h.toFixed(4))
    },
    trend: {
      state, direction, reason,
      hourlyEma9: Number(ema9.toFixed(8)),
      hourlyEma21: Number(ema21.toFixed(8)),
      hourlyEma9SlopePct: Number(((ema9 / priorEma9 - 1) * 100).toFixed(4)),
      fourHourDirection: bullish4h === true ? "LONG" : bearish4h === true ? "SHORT" : "NEUTRAL_OR_UNAVAILABLE",
      return6hPct: return6h == null ? null : Number(return6h.toFixed(4)),
      return24hPct: return24h == null ? null : Number(return24h.toFixed(4)),
      return8hPct: return8h == null ? null : Number(return8h.toFixed(4))
    },
    setups, bars
  };
}

function outcomeReturn(side, entry, exit) {
  return side === "LONG" ? (exit / entry - 1) * 100 : (entry / exit - 1) * 100;
}

function summarizeShadowJournal(journal) {
  const history = Array.isArray(journal?.history) ? journal.history : [];
  const result = {};
  for (const minutes of SHADOW_HORIZONS) {
    const rows = history.filter((row) => row.outcomes?.[String(minutes)]?.status === "RESOLVED");
    const wins = rows.filter((row) => Number(row.outcomes[String(minutes)].returnPct) > 0).length;
    result[String(minutes) + "m"] = {
      resolved: rows.length, profitable: wins, unprofitable: rows.length - wins,
      winRatePct: rows.length ? Number((wins / rows.length * 100).toFixed(1)) : null,
      averageReturnPct: rows.length
        ? Number((rows.reduce((sum, row) => sum + Number(row.outcomes[String(minutes)].returnPct || 0), 0) / rows.length).toFixed(4))
        : null
    };
  }
  return result;
}

export function advanceOpportunityShadowState(previousState, analyses, now = Date.now()) {
  const state = previousState && previousState.version === 1
    ? previousState
    : { version: 1, createdAtMs: now, active: [], history: [], totalScans: 0 };
  const active = Array.isArray(state.active) ? state.active.slice() : [];
  const history = Array.isArray(state.history) ? state.history.slice() : [];
  const bySymbol = new Map((Array.isArray(analyses) ? analyses : []).map((analysis) => [analysis.symbol, analysis]));
  const newlyRecorded = [];

  for (let i = active.length - 1; i >= 0; i--) {
    const item = active[i];
    const analysis = bySymbol.get(item.symbol);
    const bars = Array.isArray(analysis?.bars) ? analysis.bars : [];
    const nextBars = bars.filter((bar) => bar.t > Number(item.lastBarCloseTs || item.entryAtMs) && bar.t <= now);
    for (const bar of nextBars) {
      const favourable = item.side === "LONG" ? (bar.h / item.entryPrice - 1) * 100 : (item.entryPrice / bar.l - 1) * 100;
      const adverse = item.side === "LONG" ? (bar.l / item.entryPrice - 1) * 100 : (item.entryPrice / bar.h - 1) * 100;
      item.bestFavourableMovePct = Math.max(Number(item.bestFavourableMovePct || 0), favourable);
      item.worstAdverseMovePct = Math.min(Number(item.worstAdverseMovePct || 0), adverse);
      const stopHit = item.side === "LONG" ? bar.l <= item.stopPrice : bar.h >= item.stopPrice;
      const targetHit = item.side === "LONG" ? bar.h >= item.targetPrice : bar.l <= item.targetPrice;
      if (!item.exitReason && stopHit && targetHit) {
        item.exitReason = "AMBIGUOUS_SAME_CANDLE_STOP_AND_TARGET";
        item.exitAtMs = bar.t;
      } else if (!item.exitReason && targetHit) {
        item.exitReason = "TARGET_FIRST";
        item.exitAtMs = bar.t;
      } else if (!item.exitReason && stopHit) {
        item.exitReason = "STOP_FIRST";
        item.exitAtMs = bar.t;
      }
      item.lastBarCloseTs = bar.t;
      item.lastObservedPrice = bar.c;
    }

    const outcomes = item.outcomes || (item.outcomes = {});
    for (const minutes of SHADOW_HORIZONS) {
      const key = String(minutes);
      if (outcomes[key]) continue;
      const horizonAt = item.entryAtMs + minutes * 60_000;
      if (item.exitReason && item.exitAtMs <= horizonAt) {
        const exitPrice = item.exitReason === "TARGET_FIRST" ? item.targetPrice
          : item.exitReason === "STOP_FIRST" ? item.stopPrice : null;
        outcomes[key] = {
          status: item.exitReason === "AMBIGUOUS_SAME_CANDLE_STOP_AND_TARGET" ? "AMBIGUOUS" : "RESOLVED",
          reason: item.exitReason, exitAtMs: item.exitAtMs,
          returnPct: exitPrice == null ? null : Number(outcomeReturn(item.side, item.entryPrice, exitPrice).toFixed(4)),
          bestFavourableMovePct: Number(item.bestFavourableMovePct.toFixed(4)),
          worstAdverseMovePct: Number(item.worstAdverseMovePct.toFixed(4))
        };
        continue;
      }
      if (now >= horizonAt) {
        const horizonBars = bars.filter((bar) => bar.t >= horizonAt - 8 * 60_000 && bar.t <= horizonAt + 8 * 60_000);
        const selected = horizonBars.length
          ? horizonBars.reduce((best, bar) => Math.abs(bar.t - horizonAt) < Math.abs(best.t - horizonAt) ? bar : best)
          : null;
        outcomes[key] = selected ? {
          status: "RESOLVED", reason: "TIME_HORIZON_MARK", exitAtMs: selected.t,
          returnPct: Number(outcomeReturn(item.side, item.entryPrice, selected.c).toFixed(4)),
          bestFavourableMovePct: Number(item.bestFavourableMovePct.toFixed(4)),
          worstAdverseMovePct: Number(item.worstAdverseMovePct.toFixed(4))
        } : { status: "INSUFFICIENT_DATA", reason: "No five-minute candle close was available near the requested horizon." };
      }
    }
    item.lastUpdatedAtMs = now;
    if (SHADOW_HORIZONS.every((minutes) => outcomes[String(minutes)])) {
      history.push({ ...item, completedAtMs: now });
      active.splice(i, 1);
    }
  }

  const knownIds = new Set([...active.map((item) => item.id), ...history.map((item) => item.id)]);
  for (const analysis of Array.isArray(analyses) ? analyses : []) {
    for (const setup of Array.isArray(analysis.setups) ? analysis.setups : []) {
      if (setup.status !== "TRIGGERED" || !setup.entry || !setup.stopPrice || !setup.targetPrice || !setup.side) continue;
      const entryAtMs = Number(setup.entryAtMs || analysis.at);
      const id = [analysis.symbol, setup.strategy, setup.side, Math.floor(entryAtMs / FIVE_MINUTES)].join("|");
      if (knownIds.has(id)) continue;
      if (active.some((item) => item.symbol === analysis.symbol && item.strategy === setup.strategy &&
        item.side === setup.side && Math.abs(Number(item.entryAtMs) - entryAtMs) < 15 * 60_000)) continue;
      active.push({
        id, symbol: analysis.symbol, strategy: setup.strategy, side: setup.side,
        entryAtMs, entryPrice: Number(setup.entry),
        stopPrice: Number(setup.stopPrice), targetPrice: Number(setup.targetPrice),
        stopPct: Number(setup.stopPct), targetPct: Number(setup.targetPct),
        lastBarCloseTs: entryAtMs, lastObservedPrice: Number(setup.entry),
        bestFavourableMovePct: 0, worstAdverseMovePct: 0,
        outcomes: {}, lastUpdatedAtMs: now
      });
      newlyRecorded.push(id);
      knownIds.add(id);
    }
  }

  const boundedActive = active.slice(-120);
  const boundedHistory = history.slice(-500);
  const next = {
    version: 1, createdAtMs: Number(state.createdAtMs || now), updatedAtMs: now,
    totalScans: Number(state.totalScans || 0) + 1,
    active: boundedActive, history: boundedHistory
  };
  return {
    journal: next,
    summary: {
      activeCount: boundedActive.length, completedCount: boundedHistory.length,
      newlyRecordedCount: newlyRecorded.length, newIds: newlyRecorded,
      outcomesByHorizon: summarizeShadowJournal(next)
    }
  };
}

export async function recordOpportunityAwareness(env, analyses, now = Date.now()) {
  const previous = await env.CIEL_STATE.get(SHADOW_KEY, "json").catch(() => null);
  const advanced = advanceOpportunityShadowState(previous, analyses, now);
  await env.CIEL_STATE.put(SHADOW_KEY, JSON.stringify(advanced.journal), { expirationTtl: 30 * 86400 }).catch((error) => {
    console.error("CIEL opportunity shadow journal write failed: " + String(error?.message || error).slice(0, 180));
  });
  return advanced.summary;
}

export function summarizeOpportunityAwareness(analyses) {
  const list = Array.isArray(analyses) ? analyses : [];
  const trends = {};
  let triggered = 0, waiting = 0;
  for (const analysis of list) {
    const state = String(analysis?.trend?.state || "UNKNOWN");
    trends[state] = (trends[state] || 0) + 1;
    for (const setup of Array.isArray(analysis?.setups) ? analysis.setups : []) {
      if (setup.status === "TRIGGERED") triggered++;
      else if (String(setup.status || "").startsWith("WAITING")) waiting++;
    }
  }
  return {
    version: 1, evaluatedSymbols: list.length, trendStates: trends,
    triggeredShadowSetups: triggered, waitingSetups: waiting,
    symbols: list.map((analysis) => ({
      symbol: analysis.symbol, coverage: analysis.coverage,
      trend: analysis.trend, setups: analysis.setups
    }))
  };
}
