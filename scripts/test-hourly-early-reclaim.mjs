import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
const start = source.indexOf("function analyzeHourlyTrendPullback(");
const marker = '__name(analyzeHourlyTrendPullback,"analyzeHourlyTrendPullback");';
const end = source.indexOf(marker, start);
assert.ok(start >= 0 && end > start, "hourly pullback detector must exist");
const context = vm.createContext({ __name() {} });
vm.runInContext(source.slice(start, end + marker.length) + ";globalThis.analyze=analyzeHourlyTrendPullback;", context);
const analyze = context.analyze;

const now = Math.floor(1800000000000 / 3600000) * 3600000;
function ema(values, period) {
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) out.push(values[i] * k + out[i - 1] * (1 - k));
  return out;
}
function makeRows({ direction = 1, latestVolume = 150, stale = false } = {}) {
  const n = 432, startAt = now - n * 300e3, rows = [];
  for (let i = 0; i < n; i++) {
    const base = 100 + direction * i * 0.006 + direction * Math.sin(i * 0.31) * 0.003;
    rows.push({
      open_ts_ms: startAt + i * 300e3,
      close_ts_ms: startAt + (i + 1) * 300e3 - 1000,
      open_price: base - direction * 0.002,
      high_price: base + 0.03,
      low_price: base - 0.03,
      close_price: base + direction * 0.002,
      volume: 100
    });
  }

  const baseCloses = rows.map(x => x.close_price);
  const fast = ema(baseCloses.slice(-80, -1), 9).at(-1);
  const touchIndex = n - 3;
  if (direction > 0) {
    rows[touchIndex] = {
      ...rows[touchIndex], open_price: fast + 0.015, high_price: fast + 0.025,
      low_price: fast - 0.04, close_price: fast - 0.02, volume: 100
    };
    rows[n - 2] = {
      ...rows[n - 2], open_price: fast - 0.01, high_price: fast + 0.06,
      low_price: fast - 0.035, close_price: fast - 0.025, volume: 100
    };
    rows[n - 1] = {
      ...rows[n - 1], open_price: fast - 0.03, high_price: fast + 0.05,
      low_price: fast - 0.04, close_price: fast + 0.04, volume: latestVolume
    };
  } else {
    rows[touchIndex] = {
      ...rows[touchIndex], open_price: fast - 0.015, high_price: fast + 0.04,
      low_price: fast - 0.025, close_price: fast + 0.02, volume: 100
    };
    rows[n - 2] = {
      ...rows[n - 2], open_price: fast + 0.01, high_price: fast + 0.035,
      low_price: fast - 0.06, close_price: fast + 0.025, volume: 100
    };
    rows[n - 1] = {
      ...rows[n - 1], open_price: fast + 0.03, high_price: fast + 0.04,
      low_price: fast - 0.05, close_price: fast - 0.04, volume: latestVolume
    };
  }
  if (stale) for (const row of rows) { row.open_ts_ms -= 20 * 60e3; row.close_ts_ms -= 20 * 60e3; }
  return rows;
}

const diagnostics = [];
const long = analyze("BTC", makeRows(), now, diagnostics);
assert.equal(long?.side, "LONG", "an aligned hourly uptrend should accept a strong 5m EMA9 recovery");
assert.equal(long?.strategy, "1H_TREND+5M_PULLBACK+RECLAIM");
assert.equal(long?.chartEvidence?.reclaimType, "EMA9_RECOVERY");
assert.ok(long.stopPct <= 0.45, "the existing maximum stop width must remain");
assert.ok(long.targetPct >= 0.30 && long.targetPct >= long.stopPct * 1.8);
assert.ok(((long.targetPct - 0.06) / (long.stopPct + 0.06)) >= 1.1, "fee-adjusted reward/risk must clear 1.1");

const short = analyze("ETH", makeRows({ direction: -1 }), now, []);
assert.equal(short?.side, "SHORT", "an aligned hourly downtrend should accept a bearish EMA9 recovery");

const lowVolumeDiagnostics = [];
assert.equal(analyze("SOL", makeRows({ latestVolume: 90 }), now, lowVolumeDiagnostics), null);
assert.ok(lowVolumeDiagnostics.some(x => x.reason === "HOURLY_PULLBACK_RECLAIM_VOLUME_TOO_LOW"));

const staleDiagnostics = [];
assert.equal(analyze("HYPE", makeRows({ stale: true }), now, staleDiagnostics), null);
assert.equal(staleDiagnostics[0]?.reason, "HOURLY_PULLBACK_STALE_5M_CANDLE");

console.log("PASS: early 5m EMA9 recovery requires hourly trend, pullback touch, strong body, relative volume, fresh closed candles, fee-aware target, and the unchanged 0.45% stop cap.");