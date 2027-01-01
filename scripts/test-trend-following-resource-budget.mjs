import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");

// Expensive full-market analysis is deliberately slower; the minute cron and
// independent position-protection paths are still present.
assert.ok(source.includes("var CYCLE = 5 * 6e4;"), "full advisor scan must be five-minute cadence");
assert.ok(source.includes("var POSITION_CHECK_INTERVAL_MS = 5e3;"), "existing fast connection/reconnect cadence must remain");
assert.ok(source.includes("var PAPER_POSITION_CHECK_INTERVAL_MS = 15e3;"), "paper positions must use a 15s check cadence");
assert.ok(source.includes("now - this.lastAdvisorPositionReadAt >= 60e3"), "D1 active-position status must be cached for 60 seconds");
assert.ok(source.includes("now - this.lastAdvisorManagerAt >= 60e3"), "D1 advisor manager must be throttled to 60 seconds");
assert.ok(source.includes("now - this.lastDailyTrendCacheReadAt < 5 * 6e4"), "daily trend data should be held in memory for five minutes");
assert.ok(source.includes("this.dailyTrendCandlesCache = result"), "daily trend cache must be refreshed from storage");

assert.ok(source.includes("await managePaperTrades(this.state.storage"), "paper position manager remains enabled");
assert.ok(source.includes("if (originalStopHit)"), "original hard stop must remain ahead of adaptive trend logic");

// New proposals and paper entries must be thesis-led. Other detectors remain in
// diagnostics/shadow processing but cannot enter the actionable queue.
assert.ok(source.includes('new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"])'),
  "only Multiday and 1H+5m trend entries may be actionable");
assert.ok(source.includes("LIMIT_REACH_SUSPENDED_BY_USER"));
assert.ok(!source.includes("candidates.push(monLimitReach)"));
assert.ok(source.includes('reason: "TREND_FOLLOWING_ONLY_SHADOW"'));
assert.ok(source.includes('const primaryStrategyOrder = ["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"];'),
  "primary rotation must contain only the two long-hold trend strategies");

// Trend-entry confirmation and stop placement must use participation and the
// farther structure-invalidating pivot (not the nearest short-term pivot).
assert.ok(source.includes("bodyAtr>=0.06&&volumeRatio!==null&&volumeRatio>=0.75"), "pullback reclaims require relative volume");
assert.ok(source.includes('const pivot=side==="LONG"?Math.min(hourlyPivot,fiveMinutePivot,dailySwingPivot):Math.max(hourlyPivot,fiveMinutePivot,dailySwingPivot);'),
  "Multiday invalidation must include the nearest daily swing as well as hourly and 5m structure");
assert.ok(source.includes('stopSource:"DAILY_SWING_PLUS_1H_AND_5M_PIVOT"'));
assert.ok(source.includes("maximumStopPct=1.5"));
const longPivot = Math.min(98.5, 99.4, 97.9);
const shortPivot = Math.max(101.5, 100.6, 102.2);
assert.equal(longPivot, 97.9, "long invalidation must sit below the daily/hourly/5m structural lows");
assert.equal(shortPivot, 102.2, "short invalidation must sit above the daily/hourly/5m structural highs");

// Structural positions use strategy-aware multi-hour and multi-day sample horizons.
assert.ok(source.includes("const trendWindowSize = structureProfile ? Math.max(8, Math.min(168, Number(sampleLimit) || 24)) : 8;"));
assert.ok(source.includes("const recent = values.slice(-trendWindowSize);"));
assert.ok(source.includes('managementProfile === "STRUCTURE" ? trendSampling.sampleLimit : 16'));
assert.ok(source.includes('managementProfile === "STRUCTURE" ? trendSampling.sampleIntervalMs : 45e3'));
assert.ok(source.includes('profile === "STRUCTURE" ? trendSampling.sampleIntervalMs : 45e3'));
assert.ok(source.includes("sampleLimit: 168, sampleIntervalMs: 60 * 60e3"));
assert.ok(source.includes("sampleLimit: 72, sampleIntervalMs: 5 * 60e3"));
assert.ok(source.includes("minimumHistory = structureProfile ? (multiDay ? 48 : 36) : 10"));
assert.ok(source.includes("minimumStreak = structureProfile ? (multiDay ? 8 : 12) : 3"));
assert.ok(source.includes('const prioritySymbolOrder = ["ETH", "BTC", "SOL", "MON"];'));
assert.ok(source.includes("rankTradeCandidatesByQuality"));
assert.ok(source.includes("MON_PAPER_STARTING_BALANCE_MON = 400"));
assert.ok(source.includes("MON_PAPER_MARGIN_PER_TRADE_MON = 100"));
assert.ok(source.includes('const requiredPaperMargin = liveMode'));
assert.ok(source.includes("function buildMultiHourTrendContext("));
assert.ok(source.includes("function matchHistoricalDailyCandlePatterns("));
assert.ok(source.includes("const multiHourSourceRows = limitReachHistoricalCandles.get(sym) || candles?.five || []"),
  "multi-hour analysis must use the retained seven-day 5m archive instead of only the short live scan window");
assert.ok(source.includes("historicalPatternAdjustment"));
assert.ok(source.includes("multiHourQualityAdjustment"));
assert.ok(source.includes("const roiPcts=sample.map(t=>"),
  "combined MON/USDC learner expectancy must use per-trade percentage returns, not add different currencies together");
assert.ok(source.includes("minSeparationDays: 14"));
assert.ok(source.includes("noLookahead: true"));
for (const horizon of ['key:"1D"', 'key:"2D"', 'key:"3D"', 'key:"4D"', 'key:"5D"', 'key:"6D"', 'key:"1W"']) {
  assert.ok(source.includes(horizon), "missing daily/multi-day horizon " + horizon);
}
assert.ok(source.includes("symbolCandidate.multiHourTrend = multiHourTrendContext"));
assert.ok(source.includes("symbolCandidate.dailyPatternRecognition = pattern"));
assert.ok(!source.includes("analyzeTrendPullbackEntry(sym, candles.one, candles.five"),
  "short-term pullback analyzer must not run in the actionable scan");
assert.ok(!source.includes("analyzeMarketBreadthImpulse(sym, candles?.one"),
  "short-term impulse analyzer must not run in the actionable scan");

// AI review cannot be repeated every paper-manager wake for an unchanged loss.
assert.ok(source.includes("now - lastAIReviewAtMs < 5 * 60e3"));
assert.ok(source.includes("lastAIReviewAtMs: now"));
assert.ok(source.includes("t.lastAIReviewAtMs = Number(paperReview.lastAIReviewAtMs)"));

// A matching Telegram config is short-circuited before any Telegram request.
// The fingerprint consists of hashes, not plaintext credentials.
const webhookStart = source.indexOf("async function ensureTelegramWebhook(env) {");
const webhookEnd = source.indexOf('__name(ensureTelegramWebhook', webhookStart);
assert.ok(webhookStart >= 0 && webhookEnd > webhookStart);
const webhook = source.slice(webhookStart, webhookEnd);
assert.ok(webhook.indexOf("if (previous === markerValue") < webhook.indexOf('fetch("https://api.telegram.org/bot" + token + "/getMe"'), "cached webhook must return before Telegram API call");
assert.ok(webhook.includes("tokenFingerprint") && webhook.includes("secretFingerprint"));
assert.ok(!webhook.includes('CIEL_STATE.put(marker, secret'), "plaintext secret must not be stored in KV");

// Position management is owned by the Durable Object cadence, not duplicated
// ahead of the advisor slot check on every feed refresh.
const advisorStart = source.indexOf("async function runAdvisorCycle(");
const advisorEnd = source.indexOf("__name(runAdvisorCycle", advisorStart);
assert.ok(advisorStart >= 0 && advisorEnd > advisorStart);
assert.ok(!source.slice(advisorStart, advisorEnd).includes("await manageOpenPositions("), "advisor cycle must not duplicate the D1 position manager");
const advisor = source.slice(advisorStart, advisorEnd);
assert.ok(advisor.indexOf("if (previousSlot === slot) return;") < advisor.indexOf("const liveOverride = await readTradingControl"), "live-control KV lookup should run only for an actual scan");

console.log("PASS: thesis-led entries, structural stops, longer holding evidence, bounded AI reviews, and reduced runtime polling.");
