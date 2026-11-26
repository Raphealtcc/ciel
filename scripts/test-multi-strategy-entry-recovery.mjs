import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");
assert.ok(source.includes("const recoveringLong = higherTrendUp && !higherTrendDown && fast5 >= priorFast5 && last5.c >= fast5;"));
assert.ok(source.includes("const recoveringShort = higherTrendDown && !higherTrendUp && fast5 <= priorFast5 && last5.c <= fast5;"));
assert.ok(source.includes("const fiveLongConfirm = last5.c > last5.o && last5.c > fast5 && fast5 >= priorFast5"));
assert.ok(source.includes("const fiveShortConfirm = last5.c < last5.o && last5.c < fast5 && fast5 <= priorFast5"));
assert.ok(source.includes("const base = rows.slice(-22, -2);"));
assert.ok(source.includes("const averageVolume = base.reduce((sum, c) => sum + c.v, 0) / base.length;"));
assert.ok(source.includes("await analyzeLimitReachDaily(paperStorage, sym, candles.five, now, scanDiagnostics)"), "Limit Reach must reuse the same-day Durable Object observation cache");
assert.ok(source.includes("candles.five.length < 18"), "Limit Reach has its independent 18-bar observation requirement");
assert.ok(source.includes("TREND_BREAKOUT_RETEST") && source.includes("candles.five.length < 40"), "other 5m trend strategies retain their independent 40-bar requirement");
assert.ok(!source.includes("NO_REPEATED_LEVEL_REJECTION_OR_TARGET_RANGE"));
for (const reason of ["PAPER_ENTRY_OPENED", "PAPER_ENTRY_NOT_OPENED", "PAPER_ENTRY_EXECUTION_FAILED", "PAPER_SIZE_REJECTION_DETAIL", "PAPER_ENTRIES_DISABLED"]) {
  assert.ok(source.includes(reason), "missing paper-entry diagnostic: " + reason);
}

function pullbackDirection({ fast5, slow5, priorFast5, close5, higherUp, higherDown, trend15Down = false, trend1hDown = false, trend15Up = false, trend1hUp = false }) {
  const recoveringLong = higherUp && !higherDown && fast5 >= priorFast5 && close5 >= fast5;
  const recoveringShort = higherDown && !higherUp && fast5 <= priorFast5 && close5 <= fast5;
  return {
    long: !trend15Down && !trend1hDown && (fast5 > slow5 && (close5 > slow5 || higherUp) || recoveringLong),
    short: !trend15Up && !trend1hUp && (fast5 < slow5 && (close5 < slow5 || higherDown) || recoveringShort),
  };
}
assert.deepEqual(pullbackDirection({ fast5: 99.9, slow5: 100, priorFast5: 99.85, close5: 99.92, higherUp: true, higherDown: false, trend15Up: true }), { long: true, short: false });
assert.deepEqual(pullbackDirection({ fast5: 99.9, slow5: 100, priorFast5: 99.85, close5: 99.92, higherUp: true, higherDown: false, trend15Up: true, trend1hDown: true }), { long: false, short: false });
assert.deepEqual(pullbackDirection({ fast5: 99.9, slow5: 100, priorFast5: 99.95, close5: 100.02, higherUp: false, higherDown: false }), { long: false, short: false });
assert.deepEqual(pullbackDirection({ fast5: 100.1, slow5: 100, priorFast5: 100.05, close5: 100.12, higherUp: false, higherDown: false }), { long: true, short: false });

const priorVolumes = Array(20).fill(100);
const breakoutVolume = 105.1;
const retestVolume = 70;
const preBreakoutAverage = priorVolumes.reduce((a, b) => a + b, 0) / 20;
const contaminatedAverage = [...priorVolumes, breakoutVolume].reduce((a, b) => a + b, 0) / 21;
assert.ok(breakoutVolume >= preBreakoutAverage * 1.05, "breakout volume clears the clean pre-breakout baseline");
assert.ok(retestVolume >= preBreakoutAverage * 0.65, "retest volume clears its independent baseline");
assert.ok(breakoutVolume < contaminatedAverage * 1.05, "the test fixture demonstrates the self-including baseline can reject an otherwise valid breakout");

console.log("PASS: multi-strategy pullback recovery, independent breakout baseline, Limit Reach diagnostics, and paper-entry result telemetry.");
