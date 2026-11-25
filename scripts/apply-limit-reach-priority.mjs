import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

const anchor = '    strategyCandidateQueues.get(strategyKey).push(candidate);\\n  }\\n  const strategyQueueOrder =';
const replacement = `    strategyCandidateQueues.get(strategyKey).push(candidate);
  }
  // Prioritize Limit Reach majors only; all other eligible markets remain queued.
  const limitReachQueue = strategyCandidateQueues.get("LIMIT_REACH_RANGE_REVERSAL");
  if (limitReachQueue) {
    const limitReachPriority = new Map([["BTC", 0], ["SOL", 1], ["ETH", 2]]);
    limitReachQueue.sort((a, b) => {
      const left = String(a.symbol || "").toUpperCase();
      const right = String(b.symbol || "").toUpperCase();
      return (limitReachPriority.get(left) ?? 3) - (limitReachPriority.get(right) ?? 3) ||
        left.localeCompare(right);
    });
  }
  const strategyQueueOrder =`;
const count = source.split(anchor).length - 1;
if (count !== 1) throw new Error("Limit Reach queue anchor: expected one match, found " + count);
source = source.replace(anchor, replacement);
await writeFile(file, source);
console.log("Applied Limit Reach-only BTC, SOL, ETH priority; non-major candidates and fair strategy scheduling are retained.");
