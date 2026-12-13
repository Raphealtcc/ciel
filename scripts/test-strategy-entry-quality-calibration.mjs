import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");
const start = source.indexOf("function analyzeMultiTimeframeMomentumContinuation(");
const end = source.indexOf("\nfunction evaluateBroadMarketPositionBias(", start);
assert.ok(start >= 0 && end > start, "momentum continuation function must exist");
const momentum = source.slice(start, end);
const qualityStart = source.indexOf("function evaluateSignalQuality(");
const qualityEnd = source.indexOf("\n__name(evaluateSignalQuality", qualityStart);
assert.ok(qualityStart >= 0 && qualityEnd > qualityStart, "signal quality function must exist");
const quality = source.slice(qualityStart, qualityEnd);

assert.ok(source.includes("CIEL_STRATEGY_FORECAST_CALIBRATION_V1"));
assert.ok(source.includes("CIEL_MTF_OPTIONAL_PULLBACK_TIMING_V1"));
assert.ok(quality.includes("let rangeForecastScore = 15"));
assert.ok(quality.includes("rangeForecastScore += f60"));
assert.ok(quality.includes("rangeForecastScore += fTrend"));
assert.ok(quality.includes("forecastScore = Math.max(8, Math.min(25, Math.round(rangeForecastScore)))"));
assert.ok(!quality.includes("forecastScore = f60 !== null && f60 <= -0.75 ? 12 : 17"));
assert.ok(!quality.includes("limitReachContextPenalty += 6"));
assert.ok(!quality.includes("limitReachContextPenalty += 3"));

assert.ok(momentum.includes("const entry = last1.c"), "entry should use freshest closed 1m reference");
assert.ok(momentum.includes("const pullbackReclaim = pullbackSeen && reclaimedOneMinuteEma && latestOneMinuteAligned"));
assert.ok(momentum.includes('timingQuality, timingConfidenceAdjustment, entryReferenceTimeframe: "1m"'));
assert.ok(momentum.includes("pullback/reclaim improves timing confidence but is optional"));
assert.ok(!momentum.includes("if (!pullbackReclaim)"));
assert.ok(!momentum.includes("PULLBACK_RECLAIM_REQUIRED"));
assert.ok(!momentum.includes("MTF_CONTINUATION_PULLBACK_REQUIRED"));

console.log("PASS: Limit Reach forecast score uses directional evidence without a new veto; momentum continuation uses 1m entry timing with optional pullback/reclaim.");
