import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

const before = '+ " Strategy " + candidate.mode + "; technical strength model v3: "';
const after = '+ " Entry strategy " + candidate.strategy + " | holding mode " + candidate.mode + "; technical strength model v3: "';
const count = source.split(before).length - 1;
if (count !== 1) throw new Error("Expected one proposal-rationale label, found " + count);
source = source.replace(before, after);

if (!source.includes(after) || source.includes(before)) {
  throw new Error("Strategy/mode label patch verification failed");
}

await writeFile(file, source);
console.log("Proposal rationale now distinguishes the actual entry strategy from its holding mode. No signal or risk logic changed.");
