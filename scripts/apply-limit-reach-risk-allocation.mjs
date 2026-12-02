import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");
const importLine = 'import { comparePaperRiskCandidates, prioritizePaperRiskStrategies } from "../src/paper-risk-allocation.js";';
source = source.replace(importLine + "\n", "").replace(importLine, "");

if (source.includes("preferredLimitReach") || source.includes("limitReachFirst") ||
    source.includes("LIMIT_REACH_PRIORITY_RISK_REJECTED_DIRECTION_LOCK") ||
    source.includes("SUPPRESSED_BY_LIMIT_REACH_DIRECTION_LOCK")) {
  throw new Error("Obsolete Limit Reach-first allocation remains. Refusing to reintroduce it.");
}
if (!source.includes("const ranked=preferredExpansion?") && !source.includes("const ranked = preferredExpansion ?")) {
  throw new Error("Generic same-symbol confidence/adaptive ranking is missing.");
}
if (!source.includes("const latestPaperState = paperStorage ? await paperStorage.get(PAPER_ACCOUNT_KEY)")) {
  throw new Error("Per-candidate paper balance refresh is missing.");
}
if (!source.includes("candidateOpenPaperRiskMon")) {
  throw new Error("Per-candidate open stop-risk refresh is missing.");
}
await writeFile(file, source);
console.log("PASS: same-symbol candidates use common confidence/adaptive ranking; fresh paper balance and aggregate risk checks remain active.");
