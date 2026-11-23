import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(
  source.includes('+ " Entry strategy " + candidate.strategy + " | holding mode " + candidate.mode + "; technical strength model v3: "'),
  "proposal rationale must display the actual strategy and holding mode separately"
);
assert.ok(
  !source.includes('+ " Strategy " + candidate.mode + "; technical strength model v3: "'),
  "the old misleading TREND_HOLD-as-strategy label must be absent"
);
assert.ok(
  source.includes('strategy: candidate.strategy'),
  "the persisted strategy field remains the actual entry strategy"
);

console.log("PASS: proposal rationale distinguishes entry strategy from holding mode.");
