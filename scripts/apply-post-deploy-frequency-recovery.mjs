import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
const marker = "/* CIEL_POST_DEPLOY_FREQUENCY_RECOVERY_V1 */";
let source = await readFile(file, "utf8");
if (source.includes(marker)) {
  console.log("Post-deploy recovery is already applied.");
  process.exit(0);
}
function once(input, before, after, label) {
  const count = input.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected one match, found " + count);
  return input.replace(before, after);
}
function patchFunction(name, endMarker, changes) {
  const start = source.indexOf("function " + name + "(");
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end <= start) throw new Error("Missing " + name);
  let body = source.slice(start, end);
  for (const [a, b, label] of changes) body = once(body, a, b, name + " " + label);
  source = source.slice(0, start) + body + source.slice(end);
}

patchFunction("analyzeTrendPullbackEntry", "__name(analyzeTrendPullbackEntry", [
  ["declinePct >= 0.18", "declinePct >= 0.12", "decline floor"],
  ["rallyPct >= 0.18", "rallyPct >= 0.12", "rally floor"],
  ["c.l <= swingLow + reversalAtr * 0.45", "c.l <= swingLow + reversalAtr * 0.65", "long reversal retest"],
  ["c.h >= swingHigh - reversalAtr * 0.45", "c.h >= swingHigh - reversalAtr * 0.65", "short reversal retest"],
  ["currentRsi <= 58", "currentRsi <= 62", "long RSI"],
  ["currentRsi >= 42", "currentRsi >= 38", "short RSI"],
  ["last5.c > last5.o && last5.c > fast5 && fast5 >= priorFast5 && !trend15.down && !trend1h.down", "last5.c > last5.o && last5.c > m5[m5.length - 2].c && fast5 >= priorFast5 && !trend15.down && !trend1h.down", "long recovery confirmation"],
  ["last5.c < last5.o && last5.c < fast5 && fast5 <= priorFast5 && !trend15.up && !trend1h.up", "last5.c < last5.o && last5.c < m5[m5.length - 2].c && fast5 <= priorFast5 && !trend15.up && !trend1h.up", "short recovery confirmation"],
  ["latest.v >= averageVolume * 0.8", "latest.v >= averageVolume * 0.65", "pullback volume"],
  ["priorFast1 + atr * 0.25", "priorFast1 + atr * 0.35", "long upper band"],
  ["priorFast1 - atr * 0.9", "priorFast1 - atr * 1.2", "long lower band"],
  ["priorFast1 - atr * 0.25", "priorFast1 - atr * 0.35", "short lower band"],
  ["priorFast1 + atr * 0.9", "priorFast1 + atr * 1.2", "short upper band"],
  ["latest.c - fast1 <= atr * 1.5", "latest.c - fast1 <= atr * 2.0", "long extension"],
  ["fast1 - latest.c <= atr * 1.5", "fast1 - latest.c <= atr * 2.0", "short extension"],
  ["latest.c > previous.h", "latest.c > previous.c", "long reclaim"],
  ["latest.c < previous.l", "latest.c < previous.c", "short reclaim"],
]);
patchFunction("analyzeCoreTrendContinuation", "__name(analyzeCoreTrendContinuation", [
  ["breakout.v >= averageVolume * 1.05 && last.v >= averageVolume * 0.65", "breakout.v >= averageVolume * 1.01 && last.v >= averageVolume * 0.55", "breakout volume"],
  ["const longTrend = fast > slow && fast > priorFast && higherHighs && higherLows;", "const longTrend = fast > slow && fast > priorFast && (higherHighs || higherLows);", "long structure"],
  ["const shortTrend = fast < slow && fast < priorFast && lowerHighs && lowerLows;", "const shortTrend = fast < slow && fast < priorFast && (lowerHighs || lowerLows);", "short structure"],
  ["const longMomentum = rsi2 >= 52 && rsi2 <= 76 && histogram > 0 && histogram >= priorHistogram;", "const longMomentum = rsi2 >= 50 && rsi2 <= 80 && histogram > 0;", "long momentum"],
  ["const shortMomentum = rsi2 >= 24 && rsi2 <= 48 && histogram < 0 && histogram <= priorHistogram;", "const shortMomentum = rsi2 >= 20 && rsi2 <= 50 && histogram < 0;", "short momentum"],
  ["breakout.c > resistance + atr * 0.05", "breakout.c > resistance", "long breakout"],
  ["last.l <= resistance + atr * 0.2 && last.l >= resistance - atr * 0.4", "last.l <= resistance + atr * 0.35 && last.l >= resistance - atr * 0.6", "long retest"],
  ["breakout.c < support - atr * 0.05", "breakout.c < support", "short breakout"],
  ["last.h >= support - atr * 0.2 && last.h <= support + atr * 0.4", "last.h >= support - atr * 0.35 && last.h <= support + atr * 0.6", "short retest"],
  ["const structureUp = higherHighs && higherLows, structureDown = lowerHighs && lowerLows;", "const structureUp = higherHighs || higherLows, structureDown = lowerHighs || lowerLows;", "structure diagnostics"],
]);
patchFunction("clusterPivots", "__name(clusterPivots", [
  ["pivot.index - group.lastIndex < 3", "pivot.index - group.lastIndex < 2", "pivot spacing"],
]);
patchFunction("analyzeLimitReach", "__name(analyzeLimitReach", [
  ["const tolerance = clamp(atr / last.close * 0.3, 8e-4, 2.5e-3);", "const tolerance = clamp(atr / last.close * 0.35, 8e-4, 2.5e-3);", "pivot tolerance"],
  ["const rejectionDistance = 35e-4;", "const rejectionDistance = 50e-4;", "rejection distance"],
  ["Math.abs(last.close / high.level - 1) <= 4e-3", "Math.abs(last.close / high.level - 1) <= 6e-3", "high proximity"],
  ["Math.abs(last.close / low.level - 1) <= 4e-3", "Math.abs(last.close / low.level - 1) <= 6e-3", "low proximity"],
  ["upperWick >= Math.max(body * 0.35, last.close * 2e-4)", "upperWick >= Math.max(body * 0.25, last.close * 2e-4)", "upper wick"],
  ["lowerWick >= Math.max(body * 0.35, last.close * 2e-4)", "lowerWick >= Math.max(body * 0.25, last.close * 2e-4)", "lower wick"],
]);

const levelsStart = source.indexOf("function aggregateCachedCandleLevels(");
const levelsEnd = source.indexOf("__name(aggregateCachedCandleLevels", levelsStart);
if (levelsStart < 0 || levelsEnd <= levelsStart) throw new Error("Missing cached candle level aggregation");
let levels = source.slice(levelsStart, levelsEnd);
levels = once(levels, "  const prior = hours.find((x) => x.bucket_ms === hour - 36e5);",
  "  const prior = hours.find((x) => x.bucket_ms === hour - 36e5);\n  const fourHourRows = rows.filter((x) => Number(x.close_ts_ms) >= now - 4 * 36e5);\n  const eightHourRows = rows.filter((x) => Number(x.close_ts_ms) >= now - 8 * 36e5);",
  "aggregate 4h/8h levels");
levels = once(levels, "    priorHourHigh: prior?.high_price ?? null,",
  "    priorHourHigh: prior?.high_price ?? null,\n    fourHourLow: fourHourRows.length ? Math.min(...fourHourRows.map((x) => Number(x.low_price))) : null,\n    fourHourHigh: fourHourRows.length ? Math.max(...fourHourRows.map((x) => Number(x.high_price))) : null,\n    eightHourLow: eightHourRows.length ? Math.min(...eightHourRows.map((x) => Number(x.low_price))) : null,\n    eightHourHigh: eightHourRows.length ? Math.max(...eightHourRows.map((x) => Number(x.high_price))) : null,",
  "publish 4h/8h levels");
source = source.slice(0, levelsStart) + levels + source.slice(levelsEnd);

const sweepStart = source.indexOf("function analyzeCandleLevelReversal(");
const sweepEnd = source.indexOf("__name(analyzeCandleLevelReversal", sweepStart);
if (sweepStart < 0 || sweepEnd <= sweepStart) throw new Error("Missing Level Sweep detector");
const sweep = [
"function analyzeCandleLevelReversal(symbol, rows, levels, now, diagnostics = null) {",
"  const reject = (reason, details = {}) => { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"MULTI_MARKET_LEVEL_SWEEP_RECLAIM\", reason, ...details }); return null; };",
"  if (!levels) return reject(\"LEVEL_SWEEP_LEVELS_UNAVAILABLE\");",
"  const points = (Array.isArray(rows) ? rows : []).map((x) => ({ t: Number(x.ts_ms), p: Number(x.mid_price) })).filter((x) => x.t > 0 && x.p > 0).sort((a, b) => a.t - b.t);",
"  if (points.length < 8) return reject(\"LEVEL_SWEEP_INSUFFICIENT_PRICE_SAMPLES\", { sampleCount: points.length });",
"  const last = points[points.length - 1], ageMs = now - last.t;",
"  if (ageMs > 12e4 || last.t > now + 3e4) return reject(\"LEVEL_SWEEP_STALE_OR_FUTURE_PRICE_SAMPLE\", { ageMs });",
"  const base = (minutes) => { for (let i = points.length - 2; i >= 0; i--) if (points[i].t <= last.t - minutes * 6e4) return points[i]; return null; };",
"  const p3 = base(3), p5 = base(5);",
"  if (!p3 || !p5) return reject(\"LEVEL_SWEEP_MISSING_3M_OR_5M_BASELINE\", { has3m: Boolean(p3), has5m: Boolean(p5) });",
"  const r3 = (last.p / p3.p - 1) * 100, r5 = (last.p / p5.p - 1) * 100, recent = points.filter((x) => x.t >= last.t - 12 * 6e4);",
"  const lows = [[\"24H_LOW\", Number(levels.dayLow)], [\"PREVIOUS_HOUR_LOW\", Number(levels.priorHourLow)], [\"4H_LOW\", Number(levels.fourHourLow)], [\"8H_LOW\", Number(levels.eightHourLow)]].filter((x) => x[1] > 0);",
"  const highs = [[\"24H_HIGH\", Number(levels.dayHigh)], [\"PREVIOUS_HOUR_HIGH\", Number(levels.priorHourHigh)], [\"4H_HIGH\", Number(levels.fourHourHigh)], [\"8H_HIGH\", Number(levels.eightHourHigh)]].filter((x) => x[1] > 0);",
"  const lowHit = lows.filter(([_, v]) => Math.min(...recent.map((x) => x.p)) <= v * 1.0015 && last.p >= v * 1.0005 && last.p <= v * 1.004);",
"  const highHit = highs.filter(([_, v]) => Math.max(...recent.map((x) => x.p)) >= v * 0.9985 && last.p <= v * 0.9995 && last.p >= v * 0.996);",
"  let side = null, hit = null;",
"  if (lowHit.length && r3 >= 0.035 && r5 >= 0.025) { side = \"LONG\"; hit = lowHit.sort((a, b) => Math.abs(last.p / a[1] - 1) - Math.abs(last.p / b[1] - 1))[0]; }",
"  else if (highHit.length && r3 <= -0.035 && r5 <= -0.025) { side = \"SHORT\"; hit = highHit.sort((a, b) => Math.abs(last.p / a[1] - 1) - Math.abs(last.p / b[1] - 1))[0]; }",
"  if (!side) return reject(\"LEVEL_SWEEP_RECLAIM_OR_MOMENTUM_NOT_CONFIRMED\", { r3, r5, lowHitCount: lowHit.length, highHitCount: highHit.length, nearestLowPct: lows.length ? Math.min(...lows.map((x) => Math.abs(last.p / x[1] - 1) * 100)) : null, nearestHighPct: highs.length ? Math.min(...highs.map((x) => Math.abs(last.p / x[1] - 1) * 100)) : null });",
"  const level = hit[1], stopPct = Math.abs(last.p - level) / last.p * 100 + 0.1;",
"  if (!(stopPct >= 0.12 && stopPct <= 0.45)) return reject(\"LEVEL_SWEEP_STOP_DISTANCE_OUTSIDE_BOUNDS\", { side, levelName: hit[0], stopPct });",
"  const targetPct = Math.min(0.72, Math.max(0.25, stopPct * 1.6)), confirm = side === \"LONG\" ? lowHit.length : highHit.length;",
"  const confidence = Math.min(0.88, 0.78 + (confirm > 1 ? 0.04 : 0) + (Math.abs(r3) >= 0.1 ? 0.03 : 0));",
"  return { symbol, side, entry: last.p, stopPct, targetPct, confidence, scoreComponents: [hit[0] + \"_SWEEP\", \"LEVEL_RECLAIM\", \"3M_REVERSAL\", \"5M_CONFIRMATION\"], scoreModel: \"multi-market-hourly-level-reversal-v2\", strategy: \"MULTI_MARKET_LEVEL_SWEEP_RECLAIM\", regime: \"LEVEL_REVERSAL\", mode: \"TREND_HOLD\", holdMinutes: 180, rsi: null, bounce: null, cci: null, stochRsi: null, rangePositionPct: null, reason: side + \" reclaimed \" + hit[0].replaceAll(\"_\", \" \") + \" at \" + level + \" after a sweep; 3m return \" + r3.toFixed(3) + \"%, 5m return \" + r5.toFixed(3) + \"%. Uses 24h, 8h, 4h and prior-hour Hyperliquid levels.\" };",
"}",
].join("\n") + "\n";
source = source.slice(0, sweepStart) + sweep + source.slice(sweepEnd);
source = once(source,
  "const baseSignals = [analyzeCandleLevelReversal(sym, marketRows, candleStructureRows.get(sym), now), analyse(sym, marketRows, now, scanDiagnostics)];",
  "const baseSignals = [analyzeCandleLevelReversal(sym, marketRows, candleStructureRows.get(sym), now, scanDiagnostics), analyse(sym, marketRows, now, scanDiagnostics)];",
  "record Level Sweep diagnostics");

const fallbackStart = source.indexOf("  const missingTrendSymbols = trendEntrySymbols.filter(");
const fallbackEnd = source.indexOf("  const paperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY) : null;", fallbackStart);
if (fallbackStart < 0 || fallbackEnd <= fallbackStart) throw new Error("Missing stale 5m fallback block");
const fallback = [
"  const missingTrendSymbols = trendEntrySymbols.filter((symbol) => {",
"    const rows = coreScalpData.get(symbol)?.five || [];",
"    const latest = Number(rows[rows.length - 1]?.close_ts_ms || 0);",
"    return rows.length < 40 || now - latest > 7 * 60 * 1e3;",
"  });",
"  if (missingTrendSymbols.length) {",
"    const eligible = [];",
"    for (const symbol of missingTrendSymbols) {",
"      const throttleKey = \"ciel:advisor:5m-rest-fallback:v1:\" + symbol;",
"      const lastAttempt = Number(await env.CIEL_STATE.get(throttleKey).catch(() => 0));",
"      if (now - lastAttempt >= 60e3) eligible.push(symbol);",
"    }",
"    const refreshResults = []; let updatedSymbols = 0;",
"    for (let offset = 0; offset < eligible.length; offset += 6) {",
"      await Promise.all(eligible.slice(offset, offset + 6).map(async (symbol) => {",
"        const throttleKey = \"ciel:advisor:5m-rest-fallback:v1:\" + symbol;",
"        await env.CIEL_STATE.put(throttleKey, String(now), { expirationTtl: 600 }).catch(() => void 0);",
"        try {",
"          const prior = Array.isArray(coreTrendCandles?.[symbol]) ? coreTrendCandles[symbol] : [];",
"          const startTime = now - (prior.length < 252 ? 26 * 60 * 60 * 1e3 : 45 * 60 * 1e3);",
"          const response = await fetch(HYPERLIQUID_INFO, { method: \"POST\", headers: { \"content-type\": \"application/json\" }, body: JSON.stringify({ type: \"candleSnapshot\", req: { coin: symbol === \"KPEPE\" ? \"kPEPE\" : symbol, interval: \"5m\", startTime, endTime: now } }), signal: AbortSignal.timeout(8e3) });",
"          if (!response.ok) throw new Error(\"candleSnapshot HTTP \" + response.status);",
"          const payload = await response.json(), rawRows = Array.isArray(payload) ? payload : [payload];",
"          const valid = rawRows.flatMap((c) => {",
"            if (!c || typeof c !== \"object\" || Array.isArray(c)) return [];",
"            const openAt = Number(c.t), closeAt = Number(c.T || Number(c.t) + 3e5 - 1), open = Number(c.o), high = Number(c.h), low = Number(c.l), close = Number(c.c);",
"            if (String(c.s || symbol).trim().toUpperCase() !== symbol || String(c.i || \"5m\") !== \"5m\" || !(openAt > 0 && closeAt >= openAt && closeAt <= now) || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) return [];",
"            return [{ open_ts_ms: openAt, close_ts_ms: closeAt, open_price: open, high_price: high, low_price: low, close_price: close, volume: Number(c.v) || 0 }];",
"          }).sort((a, b) => a.open_ts_ms - b.open_ts_ms);",
"          if (!valid.length) { refreshResults.push({ symbol, status: \"NO_VALID_CLOSED_CANDLES\", received: rawRows.length }); return; }",
"          const merged = new Map(prior.map((row) => [Number(row.open_ts_ms), row]));",
"          for (const row of valid) merged.set(row.open_ts_ms, row);",
"          const combined = [...merged.values()].sort((a, b) => a.open_ts_ms - b.open_ts_ms).slice(-300), latest = combined[combined.length - 1], ageMs = now - Number(latest?.close_ts_ms || 0);",
"          coreTrendCandles[symbol] = combined;",
"          const existing = coreScalpData.get(symbol) || { one: [], five: [] }; existing.five = combined; coreScalpData.set(symbol, existing);",
"          if (ageMs <= 6 * 60 * 1e3 && combined.length >= 40) updatedSymbols++;",
"          refreshResults.push({ symbol, status: ageMs <= 6 * 60 * 1e3 ? \"UPDATED\" : \"STILL_STALE\", latestClosedAt: latest?.close_ts_ms || null, ageMs, mergedBars: combined.length, received: valid.length });",
"        } catch (error) { refreshResults.push({ symbol, status: \"ERROR\", error: String(error?.message || error).slice(0, 180) }); }",
"      }));",
"    }",
"    const remainingStale = trendEntrySymbols.filter((symbol) => { const rows = coreScalpData.get(symbol)?.five || []; const latest = Number(rows[rows.length - 1]?.close_ts_ms || 0); return rows.length < 40 || now - latest > 7 * 60 * 1e3; });",
"    if (eligible.length) {",
"      if (updatedSymbols > 0 && paperStorage?.put) await paperStorage.put(\"coreTrendCandles\", coreTrendCandles).catch(() => void 0);",
"      const state = { at: now, requested: eligible, updatedSymbols, remainingStale, results: refreshResults };",
"      await env.CIEL_STATE.put(\"ciel:advisor:5m-rest-fallback:last:v1\", JSON.stringify(state), { expirationTtl: 86400 }).catch(() => void 0);",
"      if (!remainingStale.length) await env.CIEL_STATE.put(\"ciel:advisor:5m-rest-fallback:successAt:v1\", String(now), { expirationTtl: 86400 }).catch(() => void 0);",
"    }",
"  }",
].join("\n") + "\n";
source = source.slice(0, fallbackStart) + fallback + source.slice(fallbackEnd);

const sampleStart = source.indexOf("async samplePrices(now) {");
const sampleEnd = source.indexOf("async writeCoreScalpCandles(now)", sampleStart);
if (sampleStart < 0 || sampleEnd <= sampleStart) throw new Error("Missing samplePrices");
let sample = source.slice(sampleStart, sampleEnd);
sample = once(sample,
  "    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3;",
  "    const symbols = [\"BTC\",\"ETH\",\"SOL\",\"BNB\",\"HYPE\",\"XRP\",\"ONDO\",\"KPEPE\",\"TRX\",\"AAVE\",\"ADA\",\"DOGE\",\"LINK\",\"PUMP\",\"SEI\",\"SUI\",\"UNI\",\"VIRTUAL\"];\n    const coreTrendNeedsRefresh = symbols.some((symbol) => { const rows = this.coreTrendCandles[symbol] || []; const latest = Number(rows[rows.length - 1]?.close_ts_ms || 0); return !latest || now - latest > 6 * 60 * 1e3; });\n    const refreshCandles = now - this.lastCandleSnapshotAt >= 5 * 60 * 1e3 || (coreTrendNeedsRefresh && now - this.lastCandleSnapshotAt >= 60e3);",
  "retry 5m candle refresh according to actual cache age");
sample = once(sample,
  "    await this.scheduleNextAlarm();",
  "    const directRefreshSuccessAt = Number(await this.env.CIEL_STATE.get(\"ciel:advisor:5m-rest-fallback:successAt:v1\").catch(() => 0));\n    if (directRefreshSuccessAt > this.lastCandleSnapshotAt && directRefreshSuccessAt <= now) { this.lastCandleSnapshotAt = directRefreshSuccessAt; await this.state.storage.put(\"lastCandleSnapshotAt\", directRefreshSuccessAt).catch(() => void 0); }\n    await this.scheduleNextAlarm();",
  "persist completed direct candle refresh");
source = source.slice(0, sampleStart) + sample + source.slice(sampleEnd);

if (!source.includes("LEVEL_SWEEP_RECLAIM_OR_MOMENTUM_NOT_CONFIRMED") ||
    !source.includes("ciel:advisor:5m-rest-fallback:last:v1") ||
    !source.includes("currentRsi <= 62") ||
    !source.includes("breakout.v >= averageVolume * 1.01") ||
    !source.includes("priorFast1 + atr * 0.35")) {
  throw new Error("Post-patch verification markers missing");
}
source += "\n" + marker + "\n";
await writeFile(file, source);
console.log("Restored bounded pullback, breakout, Limit Reach and Level Sweep frequency; added direct Hyperliquid 5m recovery. Entry volume, stop, reward/risk, market-quality and paper risk controls remain.");
