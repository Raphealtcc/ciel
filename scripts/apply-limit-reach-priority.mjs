import { readFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
const source = await readFile(file, "utf8");

if (!source.includes("strategyCandidateQueues.get(strategyKey).push(candidate);")) {
  throw new Error("Limit Reach candidate queue insertion is missing.");
}
if (source.includes("limitReachPriority") || source.includes("limitReachQueue.sort")) {
  throw new Error("Token-specific Limit Reach ordering remains in the generated Worker.");
}
console.log("PASS: Limit Reach candidates use the same fair market order as every other strategy.");
