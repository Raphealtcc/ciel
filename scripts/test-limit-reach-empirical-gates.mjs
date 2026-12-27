import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source = await readFile("production/ciel2.worker.js", "utf8");
assert.ok(source.includes("CIEL_LIMIT_REACH_EMPIRICAL_GATES_V1"));

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name}`);
  const end = source.indexOf(`\\n__name(${name},`, start);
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
assert.equal(selectLimitReachCandidate(baselineShort, intradayLong), baselineShort);

// The empirical gate is directional, not a hard-coded expectancy table by strategy variant.
assert.equal(limitReachEmpiricalGate(baselineLong, broadDown).reason,
  "LIMIT_REACH_LONG_OPPOSES_BROAD_DOWN_BREADTH");
assert.equal(limitReachEmpiricalGate(intradayLong, broadDown).reason,
  "LIMIT_REACH_LONG_OPPOSES_BROAD_DOWN_BREADTH");
assert.equal(limitReachEmpiricalGate(baselineShort, broadDown).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayShort, broadDown).allowed, true);

assert.equal(limitReachEmpiricalGate(baselineShort, broadUp).reason,
  "LIMIT_REACH_SHORT_OPPOSES_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(intradayShort, broadUp).reason,
  "LIMIT_REACH_SHORT_OPPOSES_BROAD_UP_BREADTH");
assert.equal(limitReachEmpiricalGate(baselineLong, broadUp).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayLong, broadUp).allowed, true);

assert.equal(limitReachEmpiricalGate(baselineLong, mixed).allowed, true);
assert.equal(limitReachEmpiricalGate(intradayShort, mixed).allowed, true);

const missing = limitReachEmpiricalGate(intradayShort, null);
assert.equal(missing.allowed, true);
assert.equal(missing.breadthReady, false);
const insufficient = limitReachEmpiricalGate(intradayLong, { ...broadDown, n5: 3 });
assert.equal(insufficient.allowed, true);
assert.equal(insufficient.breadthReady, false);

console.log("CIEL Limit Reach candidate-selection and directional-breadth regression tests passed.");
