import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
const marker = "/* CIEL_ADVISOR_CYCLE_NONFATAL_D1_V1 */";
let source = await readFile(file, "utf8");
if (source.includes(marker)) {
  console.log("Advisor cycle non-fatal D1 patch is already applied.");
  process.exit(0);
}
function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected exactly one match, found " + count);
  source = source.replace(before, after);
}
once(
  [
    '    await env.CIEL_STATE.put(expirySweepKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);',
    '    await env.DB.prepare("UPDATE advisor_positions SET status=\\'EXPIRED\\',updated_at_ms=? WHERE status=\\'PROPOSED\\' AND expires_at_ms<=?").bind(now, now).run();',
  ].join("\n"),
  [
    '    await env.CIEL_STATE.put(expirySweepKey, String(now), { expirationTtl: 86400 }).catch(() => void 0);',
    "    try {",
    '      await env.DB.prepare("UPDATE advisor_positions SET status=\\'EXPIRED\\',updated_at_ms=? WHERE status=\\'PROPOSED\\' AND expires_at_ms<=?").bind(now, now).run();',
    "    } catch (error) {",
    "      const detail = String(error?.message || error).slice(0, 240);",
    '      console.warn("CIEL proposal-expiry sweep deferred; advisor scan continues: " + detail);',
    '      await env.CIEL_STATE.put("ciel:advisor:proposal-expiry:last-error:v1", JSON.stringify({ at: now, error: detail }), { expirationTtl: 86400 }).catch(() => void 0);',
    "    }",
  ].join("\n"),
  "make the D1 expiry sweep non-fatal",
);

once(
  [
    '    } catch (error) {',
    '      console.error("Ciel advisor cycle failed: " + String(error).slice(0, 400));',
    "    }",
  ].join("\n"),
  [
    "    } catch (error) {",
    '      const cycleError = { at: now, error: String(error?.message || error).slice(0, 400) };',
    '      await this.env.CIEL_STATE.put("ciel:advisor:last-cycle-status:v1", JSON.stringify({ ...cycleError, status: "FAILED" }), { expirationTtl: 86400 }).catch(() => void 0);',
    '      console.error("Ciel advisor cycle failed: " + cycleError.error);',
    "    }",
  ].join("\n"),
  "persist failed advisor cycles",
);

once(
  [
    "      await runAdvisorCycle(this.env, this.latest, now, this.lastTickAt, this.history, this.liveMarketInputs(now), this.state.storage, this.coreScalpCandles, this.coreTrendCandles);",
    "    } catch (error) {",
  ].join("\n"),
  [
    "      await runAdvisorCycle(this.env, this.latest, now, this.lastTickAt, this.history, this.liveMarketInputs(now), this.state.storage, this.coreScalpCandles, this.coreTrendCandles);",
    "      const expectedSlot = Math.floor(now / CYCLE);",
    '      const lastSlotRaw = await this.env.CIEL_STATE.get("ciel:advisor:last-slot").catch(() => null);',
    "      const completedSlot = Number(lastSlotRaw);",
    '      const status = Number.isFinite(completedSlot) && completedSlot === expectedSlot ? "SUCCEEDED" : "SKIPPED";',
    '      await this.env.CIEL_STATE.put("ciel:advisor:last-cycle-status:v1", JSON.stringify({ at: Date.now(), requestedAt: now, slot: expectedSlot, lastCompletedSlot: Number.isFinite(completedSlot) ? completedSlot : null, status }), { expirationTtl: 86400 }).catch(() => void 0);',
    "    } catch (error) {",
  ].join("\n"),
  "persist successful advisor cycles",
);

once(
  '      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "SIGNAL_QUALITY_GATE", score: signalQuality.score, threshold: signalQuality.threshold, flags: signalQuality.vetoes });',
  '      scanDiagnostics.push({ symbol: candidate.symbol, strategy: candidate.strategy, reason: "SIGNAL_QUALITY_GATE", score: signalQuality.score, threshold: signalQuality.threshold, flags: signalQuality.vetoes, components: signalQuality.components, forecastPenalty: signalQuality.forecastPenalty, shadowPenalty: signalQuality.shadowPenalty, premiumDirectionPenalty: signalQuality.premiumDirectionPenalty });',
  "include quality score components in diagnostics",
);

if (!source.includes("ciel:advisor:proposal-expiry:last-error:v1") ||
    !source.includes("ciel:advisor:last-cycle-status:v1") ||
    !source.includes("components: signalQuality.components")) {
  throw new Error("Post-patch assertions failed.");
}
source += "\n" + marker + "\n";
await writeFile(file, source);
console.log("Applied non-fatal advisor D1 maintenance, cycle status persistence and quality score breakdown.");
