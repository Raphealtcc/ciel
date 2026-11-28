import assert from "node:assert/strict";
import { loadLimitReachHistoricalCandles, mergeLimitReachHistoricalCandles } from "../src/limit-reach-history.js";

const now = Date.now();
const symbols = ["BTC", "ETH", "SOL", "XRP", "AAVE", "HYPE"];
function candle(symbol, index, closeAt) {
  const price = 100 + index * 0.01;
  return {
    symbol,
    open_ts_ms: closeAt - 300000,
    close_ts_ms: closeAt,
    open_price: price,
    high_price: price + 0.05,
    low_price: price - 0.05,
    close_price: price + 0.01,
    volume: 100,
    trade_count: 4,
  };
}
const historical = [];
for (const symbol of symbols) {
  for (let i = 0; i < 2015; i++) historical.push(candle(symbol, i, now - (2015 - i) * 300000));
}
const recentBySymbol = new Map(symbols.map((symbol) => [
  symbol,
  { one: [], five: historical.filter((row) => row.symbol === symbol).slice(-300) },
]));
const storageData = new Map();
const storage = {
  async get(key) { return storageData.get(key) ?? null; },
  async put(key, value) { storageData.set(key, structuredClone(value)); },
};
let queryCount = 0;
const db = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async all() {
            queryCount++;
            assert.ok(sql.includes("ROW_NUMBER() OVER (PARTITION BY symbol"));
            assert.equal(params.length, symbols.length + 2);
            return { results: historical };
          },
        };
      },
    };
  },
};
const first = await loadLimitReachHistoricalCandles({ db, storage, currentCandles: recentBySymbol, now });
assert.equal(queryCount, 1, "one batched D1 query should backfill all missing profile assets");
assert.equal(first.size, 6);
for (const symbol of symbols) {
  assert.equal(first.get(symbol).length, 2015);
  assert.equal(storageData.get("ciel:limit-reach:7d-candles:v1:" + symbol).length, 2015);
}

const nextClose = now + 300000;
const newRows = new Map(symbols.map((symbol) => [
  symbol,
  { five: [candle(symbol, 2016, nextClose)] },
]));
const second = await loadLimitReachHistoricalCandles({ db, storage, currentCandles: newRows, now: nextClose });
assert.equal(queryCount, 1, "cached assets must not query D1 again");
for (const symbol of symbols) {
  assert.equal(second.get(symbol).length, 2016);
  assert.equal(second.get(symbol).at(-1).close_ts_ms, nextClose);
}

const merged = mergeLimitReachHistoricalCandles(first.get("BTC"), [candle("BTC", 2016, nextClose)], nextClose, 2016);
assert.equal(merged.length, 2016);
assert.equal(merged.at(-1).close_ts_ms, nextClose);

console.log("PASS: seven days of 5m OHLC are bootstrapped once, cached per asset, and merged with fresh candles without repeated D1 reads.");
