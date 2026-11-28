const HISTORY_SYMBOLS = Object.freeze(["BTC", "ETH", "SOL", "XRP", "AAVE", "HYPE"]);
const HISTORY_LIMIT = 2016;
const MIN_HISTORY_ROWS = 1500;
const HISTORY_PREFIX = "ciel:limit-reach:7d-candles:v1:";
const HISTORY_ATTEMPT_KEY = "ciel:limit-reach:7d-candles:last-d1-attempt:v1";
const HISTORY_RETRY_MS = 15 * 60 * 1000;

function validCandle(row, now) {
  const openAt = Number(row?.open_ts_ms);
  const closeAt = Number(row?.close_ts_ms);
  const values = [row?.open_price, row?.high_price, row?.low_price, row?.close_price].map(Number);
  return openAt > 0 && closeAt > openAt && closeAt <= now &&
    values.every((value) => Number.isFinite(value) && value > 0) &&
    values[1] >= Math.max(values[0], values[3]) &&
    values[2] <= Math.min(values[0], values[3]) &&
    values[1] >= values[2];
}

export function mergeLimitReachHistoricalCandles(historyRows, recentRows, now, limit = HISTORY_LIMIT) {
  const byOpen = new Map();
  for (const row of [...(Array.isArray(historyRows) ? historyRows : []), ...(Array.isArray(recentRows) ? recentRows : [])]) {
    if (!validCandle(row, Number(now))) continue;
    byOpen.set(Number(row.open_ts_ms), row);
  }
  return [...byOpen.values()]
    .sort((a, b) => Number(a.open_ts_ms) - Number(b.open_ts_ms))
    .slice(-Math.max(1, Math.floor(Number(limit) || HISTORY_LIMIT)));
}

export async function loadLimitReachHistoricalCandles({ db, storage, currentCandles, now, logger = console } = {}) {
  const output = new Map();
  if (!db?.prepare || !storage?.get || !storage?.put || !(Number(now) > 0)) return output;

  const symbols = HISTORY_SYMBOLS;
  const missing = [];

  for (const symbol of symbols) {
    const key = HISTORY_PREFIX + symbol;
    let cached = null;
    try {
      cached = await storage.get(key);
    } catch {
      cached = null;
    }
    const recent = currentCandles?.get?.(symbol)?.five || [];
    if (Array.isArray(cached) && cached.length >= MIN_HISTORY_ROWS) {
      const merged = mergeLimitReachHistoricalCandles(cached, recent, now);
      output.set(symbol, merged);
      const oldLast = Number(cached.at(-1)?.close_ts_ms || 0);
      const newLast = Number(merged.at(-1)?.close_ts_ms || 0);
      if (newLast > oldLast) {
        await storage.put(key, merged);
      }
    } else {
      missing.push(symbol);
    }
  }

  if (!missing.length) return output;

  let lastAttemptAt = 0;
  try {
    lastAttemptAt = Number(await storage.get(HISTORY_ATTEMPT_KEY)) || 0;
  } catch {
    lastAttemptAt = 0;
  }
  if (Number(now) - lastAttemptAt < HISTORY_RETRY_MS) return output;

  await storage.put(HISTORY_ATTEMPT_KEY, Number(now));
  try {
    const placeholders = missing.map(() => "?").join(",");
    const sql = `WITH ranked AS (
      SELECT symbol,open_ts_ms,close_ts_ms,open_price,high_price,low_price,close_price,volume,trade_count,
        ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY open_ts_ms DESC) AS rn
      FROM market_candles
      WHERE interval='5m' AND symbol IN (${placeholders})
        AND close_ts_ms <= ? AND open_ts_ms >= ?
    )
    SELECT symbol,open_ts_ms,close_ts_ms,open_price,high_price,low_price,close_price,volume,trade_count
    FROM ranked WHERE rn <= ${HISTORY_LIMIT} ORDER BY symbol,open_ts_ms ASC`;
    const result = await db.prepare(sql).bind(...missing, Number(now), Number(now) - 7 * 86400000).all();
    const rows = Array.isArray(result?.results) ? result.results : [];
    const grouped = new Map(missing.map((symbol) => [symbol, []]));
    for (const row of rows) {
      const symbol = String(row?.symbol || "").toUpperCase();
      if (grouped.has(symbol)) grouped.get(symbol).push(row);
    }

    for (const symbol of missing) {
      const historical = grouped.get(symbol) || [];
      const recent = currentCandles?.get?.(symbol)?.five || [];
      const merged = mergeLimitReachHistoricalCandles(historical, recent, now);
      if (merged.length < MIN_HISTORY_ROWS) continue;
      await storage.put(HISTORY_PREFIX + symbol, merged);
      output.set(symbol, merged);
    }
  } catch (error) {
    logger?.warn?.("Limit Reach seven-day D1 candle bootstrap failed: " + String(error?.message || error).slice(0, 180));
  }
  return output;
}
