import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source = await readFile("production/ciel2.worker.js", "utf8");
assert.ok(source.includes("CIEL_LIMIT_REACH_EMPIRICAL_GATES_V1"));

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name}`);
  const end = source.indexOf(`\n__name(${name},`, start);
  assert.notEqual(end, -1, `Missing end marker for ${name}`);
  return source.slice(start, end);
}

const selectLimitReachCandidate = new Function(
  extractFunction("selectLimitReachCandidate") + "; return selectLimitReachCandidate;"
)();
const limitReachEmpiricalGate = new Function(
  extractFunction("limitReachEmpiricalGate") + "; return limitReachEmpiricalGate;"
)();

const baselineLong = { side: "LONG", entryVariant: "OUTER_RANGE_BASELINE" };
const baselineShort = { side: "SHORT", entryVariant: "OUTER_RANGE_BASELINE" };
const intradayLong = { side: "LONG", entryVariant: "INTRADAY_REPEATED_LEVEL" };
const intradayShort = { side: "SHORT", entryVariant: "INTRADAY_REPEATED_LEVEL" };
const broadDown = { status: "READY", n5: 17, n15: 17, up5Pct: 15, up15Pct: 18 };
const broadUp = { status: "READY", n5: 17, n15: 17, up5Pct: 92, up15Pct: 88 };
const mixed = { status: "READY", n5: 17, n15: 17, up5Pct: 50, up15Pct: 55 };

assert.equal(selectLimitReachCandidate(baselineLong, intradayShort), baselineLong);
assert.equal(selectLimitReachCandidate(baselineShort, intradayShort), intradayShort);
assert.equal(selectLimitReachCandidate(null, intradayShort), intradayShort);

assert.equal(limitReachEmpiricalGate(baselineLong, broadDown).allowed, true);
assert.equal(limitReachEmpiricalGate(baselineLong, mixed).allowed, true);
assert.equal(limitReachEmpiricalGate(baselineLong, broadUp).reason,
  "LIMIT_REACH_BASELINE_LONG_BLOCKED_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(baselineShort, broadDown).reason,
  "LIMIT_REACH_BASELINE_SHORT_NEGATIVE_PAPER_EXPECTANCY");
assert.equal(limitReachEmpiricalGate(intradayLong, broadDown).reason,
  "LIMIT_REACH_INTRADAY_LONG_NEGATIVE_PAPER_EXPECTANCY");
assert.equal(limitReachEmpiricalGate(intradayShort, broadDown).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayShort, mixed).reason,
  "LIMIT_REACH_INTRADAY_SHORT_REQUIRES_BROAD_DOWN_BREADTH");
assert.equal(limitReachEmpiricalGate(intradayShort, null).allowed, false);

console.log("CIEL Limit Reach empirical variant and breadth regression tests passed.");
