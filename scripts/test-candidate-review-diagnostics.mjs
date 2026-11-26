import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("reconstructed/patched-worker.js", "utf8");

assert.ok(source.includes("const candidateReviewDiagnostics = [];"));
assert.ok(source.includes("const recordCandidateReview = (candidate, stage, reason, details = {}) =>"));
assert.ok(source.includes("ciel:advisor:last-review-diagnostics"));
assert.ok(source.includes("technicalCandidateCount: candidates.length"));
assert.ok(source.includes("processedCandidateCount: processedSymbols"));
assert.ok(source.includes("reviewEventCount: candidateReviewDiagnostics.length"));
assert.ok(source.includes("proposalCount: proposalCountThisCycle"));
for (const token of [
  'recordCandidateReview(candidate, "ELIGIBILITY"',
  'recordCandidateReview(candidate, "COOLDOWN"',
  'recordCandidateReview(candidate, "DUPLICATE"',
  'recordCandidateReview(candidate, "MARKET_QUALITY"',
  'recordCandidateReview(candidate, "POSITIONING"',
  'recordCandidateReview(candidate, "REVIEW_CAP"',
  'recordCandidateReview(candidate, "FORECAST"',
  'recordCandidateReview(candidate, "SIGNAL_QUALITY"',
  'recordCandidateReview(candidate, "AI_REVIEW"',
  'recordCandidateReview(candidate, "PROPOSAL"',
  'recordCandidateReview(candidate, "PERSISTENCE"'
]) assert.ok(source.includes(token), "missing diagnostic stage: " + token);

const start = source.indexOf("const candidateReviewDiagnostics = [];");
const end = source.indexOf('ciel:advisor:last-review-diagnostics', start);
assert.ok(start > 0 && end > start);
const diagnosticSection = source.slice(start, end + 200);
assert.ok(diagnosticSection.includes("proposalCountThisCycle++"));
assert.ok(diagnosticSection.includes("if (proposalCountThisCycle >= maxProposalsPerCycle) break;"));

assert.ok(source.includes("const maxProposalsPerCycle = 5;"));
assert.ok(source.includes("const signalQuality = evaluateSignalQuality("));
assert.ok(source.includes("const reviewed = candidate.strategy"));
assert.ok(source.includes("LEVERUP_KILL_SWITCH"));

console.log("PASS: downstream candidate-review diagnostics cover every major rejection stage without changing gates.");
