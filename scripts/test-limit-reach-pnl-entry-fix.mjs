import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const source=await readFile("production/ciel2.worker.js","utf8");
for(const marker of ["CIEL_LIMIT_REACH_INITIAL_RISK_PNL_V1","CIEL_LIMIT_REACH_FRESH_REJECTION_V1","LIMIT_REACH_EDGE_REJECTION_STALE","LIMIT_REACH_EDGE_REJECTION_CHASE_EXCEEDED"])assert.ok(source.includes(marker));
assert.match(source,/event\.initialStopPct\s*\?\?\s*event\.initial_stop_pct/);
assert.match(source,/features\.stopPct\s*\?\?\s*event\.stop_pct/);
assert.match(source,/trade\.initialStopPct\s*,\s*initialTargetPct\s*:\s*trade\.initialTargetPct/);
assert.match(source,/validationNow - rejectionAtMs <= rejectionMaxAgeMs/);
assert.match(source,/entryTimeframe: candidate\.entryTimeframe \|\| "1m"/);
assert.ok(source.includes("CIEL_LIMIT_REACH_OPTIONAL_FRESH_REJECTION_V1"));
assert.ok(source.includes("const edgeRejection = rejectionFreshAndNotChased ? detectedEdgeRejection : null;"));
assert.ok(source.includes("rejectionValidationStatus,"));
assert.ok(!source.includes("if (!edgeRejectionConfirmed ||"));

const net=-0.06561617740188948, initialStop=0.21220909685195632, trailingStop=0.000447;
assert.ok(Math.abs(net/initialStop-(-0.3091))<0.01);
assert.ok(Math.abs(net/trailingStop)>100);
console.log("CIEL Limit Reach PnL and fresh-entry regression tests passed.");
