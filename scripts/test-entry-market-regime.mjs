import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../production/ciel2.worker.js", import.meta.url), "utf8");
function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing function: ${name}`);
  let end = source.indexOf(`\\n__name(${name},`, start);
  if (end < 0) {
    const nextFunction = source.indexOf("\\nfunction ", start + 1);
    const nextAsyncFunction = source.indexOf("\\nasync function ", start + 1);
    const nextExportFunction = source.indexOf("\\nexport function ", start + 1);
    const nextExportAsyncFunction = source.indexOf("\\nexport async function ", start + 1);
    const nextExportBlock = source.indexOf("\\nexport {", start + 1);
    const candidates = [nextFunction, nextAsyncFunction, nextExportFunction, nextExportAsyncFunction, nextExportBlock].filter((value) => value > start);
    end = candidates.length ? Math.min(...candidates) : source.length;
  }
  return source.slice(start, end);
}
const classify = new Function(extractFunction("classifyEntryMarketRegime") + "; return classifyEntryMarketRegime;")();
const decide = new Function(extractFunction("entryMarketRegimeStrategyDecision") + "; return entryMarketRegimeStrategyDecision;")();
const rejectionWindow = new Function(extractFunction("limitReachRejectionWindow") + "; return limitReachRejectionWindow;")();
const assessEntryLocation = new Function(extractFunction("assessDirectionalEntryLocation") + "; return assessDirectionalEntryLocation;")();

const hourlyAnalyzerSource = extractFunction("analyzeHourlyTrendPullback");
const multiDayAnalyzerSource = extractFunction("analyzeMultiDayTrendPullback");
assert.ok(!hourlyAnalyzerSource.includes("if (!entryLocation.allowed)"),
  "a valid 1H/5m pullback-reclaim must not be rejected solely because price is near the prior four-hour range extreme");
assert.ok(!multiDayAnalyzerSource.includes("if (!entryLocation.allowed)"),
  "a valid multiday pullback-reclaim or breakout must not be rejected solely by the generic four-hour range-location veto");
assert.ok(multiDayAnalyzerSource.includes("!hourlyUp&&hFast>hPrior&&hLast>hFast"),
  "multiday may admit an early rising hourly recovery before EMA9 crosses EMA21 when higher-timeframe returns align");
assert.ok(multiDayAnalyzerSource.includes("hourlyUp||upwardTransition"),
  "the multiday hourly-alignment gate must recognize the explicitly confirmed early recovery");

const earlyHourlyRecovery = decide({
  symbol: "HYPE", side: "LONG", strategy: "1H_TREND+5M_PULLBACK+RECLAIM",
  multiTimeframeComparison: { returns: { "15m": 0.15, "1h": 0.4, "4h": 0.8 } },
  chartEvidence: { hourlyEma9: 99.8, hourlyEma21: 100, hourlyPriorEma9: 99.5,
    hourlyReturn6hPct: 0.9, reclaimConfirmed: true, reclaimType: "EMA9_RECOVERY" }
}, { state: "MIXED", direction: "MIXED", multidayEligible: false });
assert.equal(earlyHourlyRecovery.allowed, true,
  "the route gate must honour the hourly analyzer's confirmed rising-EMA9 early recovery when 15m/1h/4h direction agrees");

const suspendedLimitReach = decide({
  symbol: "ETH", side: "LONG", strategy: "LIMIT_REACH_RANGE_REVERSAL",
  edgeRejectionConfirmed: true, rangePositionEntryConfirmed: true,
  symbolLimitReachRegime: { regime: "RANGE", observationWindowMinutes: 240 }
}, { state: "STABLE", direction: "MIXED", multidayEligible: false });
assert.equal(suspendedLimitReach.allowed, false);
assert.equal(suspendedLimitReach.reason, "LIMIT_REACH_SUSPENDED_BY_USER");
assert.ok(source.includes('const actionableTrendStrategies = new Set(["MULTIDAY_TREND_FOLLOWING", "1H_TREND+5M_PULLBACK+RECLAIM"]);'),
  "only Multiday and 1H+5m remain in the actionable trend rotation");
assert.ok(source.includes('reason: "LIMIT_REACH_SUSPENDED_BY_USER"'),
  "the scanner must record the explicit user suspension");
assert.ok(source.includes('var USDC_PAPER_STARTING_BALANCE = 20;'));
assert.ok(source.includes('var USDC_PAPER_COLLATERAL = 5;'));
assert.ok(source.includes('var USDC_PAPER_LEVERAGE = 20;'));
assert.ok(source.includes('"VIRTUAL", "MON"'),
  "MON must be included in the paper symbol allowlist without changing the USDC sizing constants");

const selectLivePositionAction = new Function(extractFunction("selectLeverUpPositionAction") + "; return selectLeverUpPositionAction;")();
const aiCloseWithoutEvidence = selectLivePositionAction({
  fixedAction: { action: "HOLD" }, adaptive: { action: "HOLD" },
  aiReview: { status: "REVIEWED", action: "CLOSE", confidence: 99 }, aiCloseEligible: false,
  positionSide: "LONG"
});
assert.equal(aiCloseWithoutEvidence.action, "HOLD",
  "live AI must not close a losing position without the same adverse-evidence gate used by paper");
const aiCloseWithEvidence = selectLivePositionAction({
  fixedAction: { action: "HOLD" }, adaptive: { action: "HOLD" },
  aiReview: { status: "REVIEWED", action: "CLOSE", confidence: 99 }, aiCloseEligible: true,
  positionSide: "LONG"
});
assert.equal(aiCloseWithEvidence.action, "MARKET_CLOSE");
const aiCloseDuringVenueHold = selectLivePositionAction({
  fixedAction: { action: "WAIT", reason: "MINIMUM_HOLD_NOT_REACHED" }, adaptive: { action: "HOLD" },
  aiReview: { status: "REVIEWED", action: "CLOSE", confidence: 99 }, aiCloseEligible: true,
  positionSide: "LONG"
});
assert.equal(aiCloseDuringVenueHold.action, "WAIT");
assert.equal(aiCloseDuringVenueHold.aiClosePending, true,
  "the venue's earliest-close constraint must remain binding");
const aiReverseWithEvidence = selectLivePositionAction({
  fixedAction: { action: "HOLD" }, adaptive: { action: "HOLD" },
  aiReview: { status: "REVIEWED", action: "REVERSE", confidence: 99, reversalConfirmed: true },
  aiCloseEligible: true, positionSide: "SHORT"
});
assert.equal(aiReverseWithEvidence.action, "MARKET_CLOSE");
assert.equal(aiReverseWithEvidence.reverseSide, "LONG");

const liveManagerSource = extractFunction("runLeverUpPositionManager");
const paperManagerSource = extractFunction("managePaperTrades");
const sharedLiveExitSource = extractFunction("evaluateAdaptiveLeverUpExit");
assert.ok(liveManagerSource.includes('liveTrailProfile === "STRUCTURE" ? 24 : 16'));
assert.ok(liveManagerSource.includes('liveTrailProfile === "STRUCTURE" ? 180e3 : 45e3'));
assert.ok(liveManagerSource.includes("aiCloseEligible"));
assert.ok(liveManagerSource.includes("GEMINI_PAPER_POSITION_CLOSE_MIN_CONFIDENCE || 85"));
assert.ok(liveManagerSource.includes("const maxHoldAdverseClose = false"),
  "live max-hold expiry should trigger an adverse review, not an automatic close");
assert.ok(paperManagerSource.includes("evaluateAdaptiveMarketPosition2"));
assert.ok(sharedLiveExitSource.includes("evaluateAdaptiveMarketPosition("),
  "live adaptive exits must continue to wrap the same adaptive position manager used by paper");
assert.ok(!source.includes("negativeProfitTrailReversalConfirmed"));
assert.ok(!source.includes("severeGivebackTrailReversalConfirmed"));


const localStart = source.indexOf("function classifyLimitReachEntryRegime(");
const localEnd = source.indexOf("\nfunction analyzeLimitReach(", localStart);
assert.ok(localStart >= 0 && localEnd > localStart, "Limit Reach local range classifier must remain present");
const classifyLocalRange = new Function(source.slice(localStart, localEnd) + "; return classifyLimitReachEntryRegime;")();
const locationBars = Array.from({ length: 49 }, (_, i) => ({
  h: i === 48 ? 99.5 : 100, l: i === 48 ? 98.5 : 90,
  c: i === 48 ? 99 : 95
}));
const longAtTop = assessEntryLocation(locationBars, "LONG", 48);
assert.equal(longAtTop.allowed, false, "the range-location diagnostic must flag a long entry near the upper 20% of the prior four-hour range");
assert.equal(longAtTop.reason, "DIRECTIONAL_LONG_TOO_CLOSE_TO_INTRADAY_RANGE_HIGH");
assert.equal(longAtTop.position, 0.9);
const shortAtBottom = assessEntryLocation(locationBars.map((bar, i) => ({ ...bar, c: i === 48 ? 91 : 95 })), "SHORT", 48);
assert.equal(shortAtBottom.allowed, false, "the range-location diagnostic must flag a short entry near the lower 20% of the prior four-hour range");
const longAtBottom = assessEntryLocation(locationBars.map((bar, i) => ({ ...bar, c: i === 48 ? 91 : 95 })), "LONG", 48);
assert.equal(longAtBottom.allowed, true, "long entries near the lower range edge remain eligible");
const shortAtTop = assessEntryLocation(locationBars, "SHORT", 48);
assert.equal(shortAtTop.allowed, true, "short entries near the upper range edge remain eligible");
assert.equal(assessEntryLocation(locationBars.slice(0, 20), "LONG", 48).allowed, false,
  "insufficient local range history must fail closed");

const now = 1_800_000_000_000;
const makeDaily = (direction = "MIXED", count = 10, closeAt = now - 3_600_000) => new Map(
  Array.from({ length: count }, (_, i) => [`S${i}`, { direction, availableHorizons: 5, strength: direction === "MIXED" ? 0.1 : 0.5, latestCloseAt: closeAt }])
);
const makeInput = (overrides = {}) => {
  const timeframe = (direction = "MIXED", medianReturnPct = 0, validCount = 18) => ({ direction, medianReturnPct, validCount });
  return {
    now,
    breadth: { at: now, expectedMarketCount: 18, marketCount: 18, direction: "MIXED", isConfirmed: false },
    broadRegime: { direction: "MIXED", confirmed: false },
    comparison: { at: now, expectedCount: 18, byTimeframe: { "15m": timeframe(), "1h": timeframe(), "4h": timeframe() } },
    dailyTrendBySymbol: makeDaily(),
    volatilitySnapshot: { ready: true, volatile: false, sampleCount: 16, medianAtrExpansionRatio: 0.92 },
    volatilityMode: { active: false },
    ...overrides
  };
};

const stable = classify(makeInput());
assert.equal(stable.state, "STABLE", "flat, complete, fresh evidence plus contracting volatility confirms stable conditions");
assert.equal(classify(makeInput({ comparison: { at: now, expectedCount: 18, byTimeframe: {
  "15m": { direction: "MIXED", medianReturnPct: 0, validCount: 18 },
  "1h": { direction: "MIXED", medianReturnPct: 0, validCount: 18 },
  "4h": { direction: "MIXED", medianReturnPct: null, validCount: 18 }
} } })).state, "MIXED", "a missing HTF median return must not be coerced to a flat zero");
assert.equal(classify(makeInput({ breadth: { at: now - 4 * 60_000, expectedMarketCount: 18, marketCount: 18, direction: "MIXED", isConfirmed: false } })).state, "MIXED",
  "stale breadth must not be interpreted as stable");
assert.equal(classify(makeInput({ comparison: { at: now, expectedCount: 18, byTimeframe: { "15m": { direction: "MIXED", medianReturnPct: 0, validCount: 18 }, "1h": { direction: "MIXED", medianReturnPct: 0, validCount: 18 } } } })).reason,
  "ENTRY_REGIME_HIGHER_TIMEFRAME_CONTEXT_INCOMPLETE", "missing 4h context must fail closed");
assert.equal(classify(makeInput({ dailyTrendBySymbol: makeDaily("MIXED", 4) })).reason,
  "ENTRY_REGIME_DAILY_CONTEXT_INCOMPLETE", "insufficient daily context must not be treated as a range");
assert.equal(classify(makeInput({ dailyTrendBySymbol: makeDaily("MIXED", 10, now - 60 * 60 * 60_000) })).reason,
  "ENTRY_REGIME_DAILY_CONTEXT_INCOMPLETE", "stale daily context must fail closed");
assert.equal(classify(makeInput({ volatilitySnapshot: { ready: false, volatile: false, sampleCount: 5, medianAtrExpansionRatio: null } })).state,
  "MIXED", "unready volatility evidence cannot establish a stable range");
assert.equal(classify(makeInput({ volatilitySnapshot: { ready: true, volatile: false, sampleCount: 16, medianAtrExpansionRatio: null } })).state,
  "MIXED", "missing ATR expansion data must not be coerced to zero volatility");
assert.equal(classify(makeInput({ volatilityMode: { active: true } })).state,
  "MIXED", "the existing volatility cooldown must prevent stable regime admission");
assert.equal(classify(makeInput({ volatilitySnapshot: { ready: true, volatile: false, sampleCount: 16, medianAtrExpansionRatio: 1.05 } })).state,
  "MIXED", "stable state requires measured volatility at or below its baseline");

const oscillatingOneMinuteBars = Array.from({ length: 240 }, (_, i) => {
  const open = 100 + 0.2 * Math.sin((i - 1) * 2 * Math.PI / 40);
  const close = 100 + 0.2 * Math.sin(i * 2 * Math.PI / 40);
  const closeAt = now - (239 - i) * 60_000;
  return { open_ts_ms: closeAt - 60_000, close_ts_ms: closeAt, open_price: open,
    high_price: Math.max(open, close) + 0.01, low_price: Math.min(open, close) - 0.01, close_price: close };
});
const confirmedFourHourRange = classifyLocalRange(oscillatingOneMinuteBars, [], now);
assert.equal(confirmedFourHourRange.regime, "RANGE", "a complete oscillating four-hour candle history should confirm a two-sided range");
assert.equal(confirmedFourHourRange.observationWindowMinutes, 240);
const oscillatingFiveMinuteBars = Array.from({ length: 48 }, (_, i) => {
  const open = 100 + 0.2 * Math.sin((i - 1) * 2 * Math.PI / 8);
  const close = 100 + 0.2 * Math.sin(i * 2 * Math.PI / 8);
  const closeAt = now - (47 - i) * 5 * 60_000;
  return { open_ts_ms: closeAt - 5 * 60_000, close_ts_ms: closeAt, open_price: open,
    high_price: Math.max(open, close) + 0.01, low_price: Math.min(open, close) - 0.01, close_price: close };
});
assert.equal(classifyLocalRange([], oscillatingFiveMinuteBars, now).regime, "RANGE",
  "a complete 48-bar 5m history must qualify when 1m history is unavailable");
const postImpulseBars = Array.from({ length: 288 }, (_, i) => {
  let close;
  if (i < 240) close = 100 + 2 * Math.sin(2 * Math.PI * i / 24);
  else {
    const j = i - 240;
    if (j < 12) close = 100 + 0.5 * Math.sin(j / 12 * Math.PI / 2);
    else if (j < 24) close = 100.5 - 1.0 * Math.sin((j - 12) / 12 * Math.PI / 2);
    else if (j < 36) close = 99.5 + 0.4 * Math.sin((j - 24) / 12 * Math.PI / 2);
    else close = 99.9 - 0.4 * Math.sin((j - 36) / 12 * Math.PI / 2);
  }
  const previous = i === 0 ? close : i <= 240
    ? 100 + 2 * Math.sin(2 * Math.PI * (i - 1) / 24)
    : (() => {
      const j = i - 1 - 240;
      if (j < 12) return 100 + 0.5 * Math.sin(j / 12 * Math.PI / 2);
      if (j < 24) return 100.5 - 1.0 * Math.sin((j - 12) / 12 * Math.PI / 2);
      if (j < 36) return 99.5 + 0.4 * Math.sin((j - 24) / 12 * Math.PI / 2);
      return 99.9 - 0.4 * Math.sin((j - 36) / 12 * Math.PI / 2);
    })();
  const closeAt = now - (287 - i) * 5 * 60_000;
  return { open_ts_ms: closeAt - 5 * 60_000, close_ts_ms: closeAt,
    open_price: previous, high_price: Math.max(previous, close) + 0.03,
    low_price: Math.min(previous, close) - 0.03, close_price: close };
});
const postImpulseRange = classifyLocalRange([], postImpulseBars, now);
assert.equal(postImpulseRange.regime, "RANGE",
  "a compressed four-hour range inside a repeatedly tested 24-hour post-impulse structure must qualify per symbol");
assert.equal(postImpulseRange.rangeType, "POST_IMPULSE_CONSOLIDATION");
assert.equal(postImpulseRange.observationWindowMinutes, 1440);
assert.ok(postImpulseRange.dailyHighTouches >= 3 && postImpulseRange.dailyLowTouches >= 3);
assert.ok(postImpulseRange.recentCompressionRatio <= 0.65);
assert.equal(classifyLocalRange([], postImpulseBars.slice(-48), now).regime, "TRANSITION",
  "the same short window without 24-hour repeated-level context must not be promoted to a post-impulse range");
assert.equal(classifyLocalRange(oscillatingOneMinuteBars.slice(-90), [], now).regime, "NO_TRADE",
  "a 90-minute pause alone must not qualify as a stable range");

const bullishInput = makeInput({
  breadth: { at: now, expectedMarketCount: 18, marketCount: 18, direction: "LONG", isConfirmed: true },
  broadRegime: { direction: "LONG", confirmed: true },
  comparison: { at: now, expectedCount: 18, byTimeframe: {
    "15m": { direction: "LONG", medianReturnPct: 0.2, validCount: 18 },
    "1h": { direction: "LONG", medianReturnPct: 0.4, validCount: 18 },
    "4h": { direction: "LONG", medianReturnPct: 0.8, validCount: 18 }
  } },
  dailyTrendBySymbol: makeDaily("LONG", 10)
});
const bullish = classify(bullishInput);
assert.equal(bullish.state, "BULLISH", "broad breadth, 15m/1h/4h, and reliable daily direction must align");
assert.equal(classify({ ...bullishInput, dailyTrendBySymbol: makeDaily("SHORT", 10) }).state, "MIXED",
  "daily conflict must block directional routing");
assert.equal(classify({ ...bullishInput, comparison: { ...bullishInput.comparison, byTimeframe: { ...bullishInput.comparison.byTimeframe, "4h": { direction: "SHORT", medianReturnPct: -0.5, validCount: 18 } } } }).state,
  "MIXED", "higher-timeframe conflict must block directional routing");

const intradayBullInput = makeInput({
  breadth: { at: now, expectedMarketCount: 18, marketCount: 18, direction: "MIXED", isConfirmed: false },
  broadRegime: { direction: "MIXED", confirmed: false },
  comparison: { at: now, expectedCount: 18, byTimeframe: {
    "15m": { direction: "MIXED", medianReturnPct: -0.05, validCount: 16 },
    "1h": { direction: "LONG", medianReturnPct: 0.45, validCount: 18 },
    "4h": { direction: "LONG", medianReturnPct: 0.44, validCount: 18 }
  } },
  dailyTrendBySymbol: makeDaily("MIXED", 19)
});
const intradayBull = classify(intradayBullInput);
assert.equal(intradayBull.state, "BULLISH", "aligned 1h and 4h direction must remain actionable when 15m and daily context are mixed");
assert.equal(intradayBull.scope, "INTRADAY", "mixed daily consensus must not be mislabeled as a confirmed multiday regime");
assert.equal(intradayBull.multidayEligible, false, "multiday entries need broad daily consensus");
const intradayWithoutDaily = classify({ ...intradayBullInput, dailyTrendBySymbol: makeDaily("MIXED", 4) });
assert.equal(intradayWithoutDaily.state, "BULLISH", "stale or incomplete daily data must not suppress a fresh aligned 1h/4h intraday regime");
assert.equal(intradayWithoutDaily.scope, "INTRADAY", "missing daily context must never promote an intraday setup to multiday");
assert.equal(intradayWithoutDaily.multidayEligible, false, "missing daily data must disable multiday eligibility");
assert.equal(classify({ ...intradayBullInput, comparison: { ...intradayBullInput.comparison, byTimeframe: {
  ...intradayBullInput.comparison.byTimeframe, "15m": { direction: "SHORT", medianReturnPct: -0.2, validCount: 16 }
} } }).state, "MIXED", "a confirmed opposing 15m direction must block an intraday trend regime");
assert.equal(classify({ ...intradayBullInput, dailyTrendBySymbol: makeDaily("SHORT", 19) }).state, "MIXED",
  "a confirmed opposing global daily direction must block an intraday trend regime");

const limitReach = {
  strategy: "LIMIT_REACH_RANGE_REVERSAL", side: "LONG", edgeRejectionConfirmed: true,
  rejectionValidationStatus: "CONFIRMED", rangePositionEntryConfirmed: true,
  limitReachLocalRegime: { regime: "RANGE", observationWindowMinutes: 1440, rangeType: "POST_IMPULSE_CONSOLIDATION" }
};
assert.equal(decide(limitReach, stable).allowed, true, "qualified Limit Reach is actionable in a per-symbol stable range");
assert.equal(decide(limitReach, bullish).allowed, true, "a different market-wide regime must not override this symbol's confirmed local range");
assert.equal(decide(limitReach, { state: "MIXED", direction: "MIXED" }).allowed, true,
  "a mixed global regime must not suppress a locally confirmed range entry");
assert.equal(decide({ ...limitReach, edgeRejectionConfirmed: false }, bullish).allowed, false,
  "Limit Reach still needs its fresh edge rejection");
assert.equal(decide({ ...limitReach, rangePositionEntryConfirmed: false }, bullish).allowed, false,
  "Limit Reach still needs a confirmed entry position at the range edge");
assert.equal(decide({ ...limitReach, limitReachLocalRegime: { regime: "TRANSITION", observationWindowMinutes: 240 } }, bullish).allowed, false,
  "Limit Reach still needs a confirmed per-symbol stable range");
assert.equal(decide({ ...limitReach, limitReachLocalRegime: { regime: "RANGE", observationWindowMinutes: 90 } }, bullish).allowed, false,
  "a short pause cannot qualify as a four-hour local range");

const oneMinuteWindow = rejectionWindow(true, 5 * 60_000);
assert.equal(oneMinuteWindow.lookbackBars, 6, "1m Limit Reach confirmation must cover one five-minute scan interval plus margin");
assert.equal(oneMinuteWindow.maxAgeMs, 6 * 60_000, "1m rejection freshness must cover the five-minute advisor cadence");
assert.equal(oneMinuteWindow.durationMinutes, 6);
const differentCadenceWindow = rejectionWindow(true, 3 * 60_000);
assert.equal(differentCadenceWindow.lookbackBars, 4, "the 1m lookback must follow the actual advisor cadence plus one candle");
assert.equal(differentCadenceWindow.maxAgeMs, 4 * 60_000, "rejection age must follow the active scan interval plus margin");
const fiveMinuteWindow = rejectionWindow(false, 5 * 60_000, 15 * 60_000);
assert.equal(fiveMinuteWindow.lookbackBars, 3, "5m confirmation keeps its existing three-candle window");
assert.equal(fiveMinuteWindow.maxAgeMs, 15 * 60_000);
assert.equal(source.includes("limitReachRejectionWindow(useOneMinute, CYCLE, 10 * 6e4)"), true,
  "the seven-day outer-range strategy must use the live advisor cadence");
assert.equal(source.includes("limitReachRejectionWindow(oneReady, CYCLE, 9e5)"), true,
  "the repeated-level strategy must use the live advisor cadence");

const hourlyLong = { strategy: "1H_TREND+5M_PULLBACK+RECLAIM", side: "LONG", chartEvidence: { hourlyEma9: 101, hourlyEma21: 100, reclaimType: "PREVIOUS_CANDLE_BREAK" } };
assert.equal(decide(hourlyLong, stable).allowed, true, "stable mode permits only a qualified 1h bias plus 5m reclaim");
assert.equal(decide({ ...hourlyLong, chartEvidence: { ...hourlyLong.chartEvidence, reclaimType: null } }, stable).allowed, false,
  "a stable label cannot manufacture the 5m reclaim trigger");
assert.equal(decide(hourlyLong, bullish).allowed, true, "directional hourly entries must align with the broad direction");
assert.equal(decide({ ...hourlyLong, side: "SHORT" }, bullish).allowed, false,
  "opposite-side hourly candidates must be rejected in a bullish regime");
const perSymbolStable = { ...hourlyLong, symbolLimitReachRegime: { regime: "RANGE", observationWindowMinutes: 1440 } };
assert.equal(decide(perSymbolStable, { state: "MIXED", direction: "MIXED" }).allowed, true,
  "a symbol's own stable range must qualify 1h+5m even when the broad market is mixed");
assert.equal(decide({ ...hourlyLong, multiTimeframeComparison: { returns: { "15m": 0.1, "1h": 0.2, "4h": 0.35 } } },
  { state: "MIXED", direction: "MIXED" }).allowed, true,
  "a symbol's own aligned hourly and four-hour trend must qualify 1h+5m in a mixed broad market");

const multidayLong = { strategy: "MULTIDAY_TREND_FOLLOWING", side: "LONG",
  multiDayTrend: { direction: "LONG", strength: 0.5, availableHorizons: 6 } };
assert.equal(decide(multidayLong, bullish).allowed, true, "multiday requires aligned directional state and reliable daily trend");
assert.equal(decide({ ...multidayLong, side: "SHORT" }, bullish).allowed, false,
  "multiday must not trade against the confirmed broad direction");
assert.equal(decide(multidayLong, stable).allowed, false, "multiday entries are disabled in stable mode");
const localMultidayLong = { ...multidayLong,
  symbolLimitReachRegime: { regime: "TREND", observationWindowMinutes: 240 },
  multiTimeframeComparison: { returns: { "15m": 0.18, "1h": 0.3, "4h": 0.5 } } };
assert.equal(decide(localMultidayLong, { state: "MIXED", direction: "MIXED" }).allowed, true,
  "a symbol's aligned daily, hourly and four-hour pump/dump context can qualify multiday without global consensus");
assert.equal(decide({ ...localMultidayLong, symbolLimitReachRegime: { regime: "RANGE", observationWindowMinutes: 1440 } },
  { state: "MIXED", direction: "MIXED" }).allowed, false,
  "multiday must stand down when this symbol itself is stable");
assert.equal(decide(hourlyLong, { state: "MIXED", direction: "MIXED" }).allowed, false,
  "mixed or transitioning conditions without per-symbol confirmation must wait");

const cycleStart = source.indexOf("async function runAdvisorCycle(");
const cycleEnd = source.indexOf("__name(runAdvisorCycle", cycleStart);
assert.ok(cycleStart >= 0 && cycleEnd > cycleStart, "shared advisor cycle must remain present");
const cycle = source.slice(cycleStart, cycleEnd);
assert.equal(cycle.split("entryMarketRegimeStrategyDecision(candidate, entryMarketRegime)").length - 1, 2,
  "candidate eligibility must be checked before per-symbol ranking and again defensively before entry");
assert.ok(cycle.indexOf("const routeDecision = entryMarketRegimeStrategyDecision(candidate, entryMarketRegime)") < cycle.indexOf("const ranked = eligibleGroup.slice().sort"),
  "regime-ineligible candidates must be removed before the best candidate for a symbol is selected");
assert.ok(source.includes("localPumpDumpConfirmed"),
  "multiday admission must require this symbol's daily direction and 1h/4h structure");
assert.ok(cycle.includes("symbolLimitReachRegime = classifyLimitReachEntryRegime"),
  "every symbol's local range regime must be measured for all three core strategies");
assert.ok(cycle.indexOf("const regimeEligibleCandidates") < cycle.indexOf("const actionableTrendStrategies"),
  "the final shared defensive gate must remain before any mode-specific entry handling");
assert.equal(source.split("assessDirectionalEntryLocation(rows, side, 48)").length - 1, 2,
  "both hourly and multiday directional entries must enforce the same per-symbol four-hour location gate");
assert.equal((source.match(/entryRangePosition\s*:\s*entryLocation\.position/g) || []).length, 2,
  "both directional strategies must retain their entry-location evidence for audit");
assert.ok(source.includes('observationWindowMinutes: postImpulseConsolidation && !stableRange ? 1440 : 240') &&
  source.includes('const recentOne = one.slice(-240)') &&
  source.includes('dailyBars = five.slice(-288)') &&
  source.includes('recentCompressionRatio <= 0.65'),
  "Limit Reach must retain its four-hour gate while also recognizing compressed 24-hour post-impulse consolidations");

console.log("PASS: entry regime evidence, stable/directional routing, fresh Limit Reach rejection, multiday alignment, and shared live/paper candidate gating.");
