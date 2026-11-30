import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}

once(
  "      const hasFreshConfirmedRejection = params.edgeRejectionConfirmed === true && rejectionAtMs > closedAtMs && rejectionAtMs <= now;",
  "      const hasFreshConfirmedRejection = params.edgeRejectionConfirmed === true && rejectionAtMs > closedAtMs && rejectionAtMs <= now;\n      const hasRecentConfirmedRejection = params.edgeRejectionConfirmed === true && rejectionAtMs > now - 5 * 6e4 && rejectionAtMs <= now;",
  "calculate current confirmed rejection freshness"
);
once(
  '      } else if (limitReachRearm.mode === "WAIT_FRESH_REJECTION") {\n        if (!hasFreshConfirmedRejection) {',
  '      } else if (limitReachRearm.mode === "WAIT_FRESH_REJECTION") {\n        if (!hasRecentConfirmedRejection) {',
  "use recent confirmed rejection for same-side post-exit rearm"
);
once(
  "      candidate: { symbol, side, strategy: params.strategy, entry: Number(params.entryPrice), rejectionAtMs: Number(params.rejectionAtMs) || null },",
  "      candidate: { symbol, side, strategy: params.strategy, entry: Number(params.entryPrice), rejectionAtMs: Number(params.rejectionAtMs) || null, edgeRejectionConfirmed: params.edgeRejectionConfirmed === true },",
  "pass rejection confirmation into the paper re-entry cooldown"
);

if (!source.includes("hasRecentConfirmedRejection") ||
    !source.includes("edgeRejectionConfirmed: params.edgeRejectionConfirmed === true")) {
  throw new Error("Limit Reach re-entry freshness patch validation failed.");
}

await writeFile(file, source);
console.log("Applied 5-minute confirmed-rejection freshness for same-side Limit Reach paper re-entry; opposite-side post-TP re-arm remains strictly post-exit.");
