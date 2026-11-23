import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const workerFile = path.join(process.cwd(), "reconstructed", "patched-worker.js");
const moduleFile = path.join(process.cwd(), "src", "opportunity-awareness.js");
let source = await readFile(workerFile, "utf8");
const moduleSource = (await readFile(moduleFile, "utf8")).replace(/^export\s+/gm, "");
const runSignature = "async function runAdvisorCycle(env, prices, now, lastTickAt, priceHistory, liveEvidence, paperStorage, coreScalpCandles = {}, coreTrendCandles = {}) {";
if (!source.includes(runSignature)) throw new Error("runAdvisorCycle insertion point not found; refusing to patch an unknown Worker.");
if (source.includes("function analyzeOpportunityAwareness(")) throw new Error("Opportunity-awareness module is already in the Worker.");
source = source.replace(runSignature, moduleSource + "\n" + runSignature);

const scannerAnchor = "  const initialRiskCandidates = candidates.slice();";
const scannerInsert = [
  "  const opportunityAwarenessAnalyses = [];",
  "  for (const symbol of orderedSymbols) {",
  "    if (symbol === \\"MON\\") continue;",
  "    const candleSet = coreScalpData.get(symbol);",
  "    const awareness = analyzeOpportunityAwareness(symbol, candleSet?.five || [], now);",
  "    opportunityAwarenessAnalyses.push(awareness);",
  "  }",
  "  const opportunityAwareness = summarizeOpportunityAwareness(opportunityAwarenessAnalyses);",
  "  const opportunityShadow = await recordOpportunityAwareness(env, opportunityAwarenessAnalyses, now);",
  "  for (const awareness of opportunityAwarenessAnalyses) {",
  "    for (const setup of awareness.setups || []) {",
  "      if (setup.status === \\"NO_TRIGGER\\" || setup.status === \\"INSUFFICIENT_DATA\\") continue;",
  "      scanDiagnostics.push({",
  "        symbol: awareness.symbol, strategy: \\"SHADOW_\\" + setup.strategy,",
  "        side: setup.side || null, status: setup.status, reason: setup.reason,",
  "        volumeRatio: setup.volumeRatio ?? null, stopPct: setup.stopPct ?? null, targetPct: setup.targetPct ?? null",
  "      });",
  "    }",
  "  }",
  ""
].join("\n");
if (source.split(scannerAnchor).length !== 2) throw new Error("Unique scan-loop exit point not found.");
source = source.replace(scannerAnchor, scannerInsert + scannerAnchor);

const snapshotAnchor = "candidateCount: candidates.length, noSetupSymbols, scanDiagnostics: scanDiagnostics.slice(-120), candidates:";
const snapshotReplacement = "candidateCount: candidates.length, opportunityAwareness, opportunityShadow, noSetupSymbols, scanDiagnostics: scanDiagnostics.slice(-160), candidates:";
if (source.split(snapshotAnchor).length !== 2) throw new Error("Unique advisor scan snapshot anchor not found.");
source = source.replace(snapshotAnchor, snapshotReplacement);
await writeFile(workerFile, source);
console.log("Applied independent multi-timeframe opportunity awareness and shadow tracking. No trading candidates, order paths, D1 schemas, or risk controls were changed.");
