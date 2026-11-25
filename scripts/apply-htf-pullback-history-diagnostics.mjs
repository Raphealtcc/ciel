import { readFile, writeFile } from "node:fs/promises";

const file = "reconstructed/patched-worker.js";
let source = await readFile(file, "utf8");

function once(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(label + ": expected one exact match, found " + count);
  source = source.replace(before, after);
}

once(
  "function analyse(symbol, rows, now = Date.now()) {",
  "function analyse(symbol, rows, now = Date.now(), diagnostics = null) {\n  const reject = (reason, details = {}) => { if (Array.isArray(diagnostics)) diagnostics.push({ symbol, strategy: \"TREND_HOLD\", reason, ...details }); return null; };",
  "enable TREND_HOLD history diagnostics"
);

once(
  "const baseSignals = [analyzeCandleLevelReversal(sym,marketRows,candleStructureRows.get(sym),now), analyse(sym,marketRows,now)];",
  "const baseSignals = [analyzeCandleLevelReversal(sym,marketRows,candleStructureRows.get(sym),now), analyse(sym,marketRows,now,scanDiagnostics)];",
  "pass TREND_HOLD diagnostics into candidate review"
);

once(
  "  const trendUp=fast5>slow5&&last5.c>slow5&&(!trend15.down)&&(!trend1h.down);\n  const trendDown=fast5<slow5&&last5.c<slow5&&(!trend15.up)&&(!trend1h.up);",
  "  const higherTrendUp = trend15.up || trend1h.up;\n  const higherTrendDown = trend15.down || trend1h.down;\n  const trendUp = fast5 > slow5 && !trend15.down && !trend1h.down && (last5.c > slow5 || higherTrendUp);\n  const trendDown = fast5 < slow5 && !trend15.up && !trend1h.up && (last5.c < slow5 || higherTrendDown);",
  "allow a confirmed 1m reclaim inside an aligned 15m/1h trend pullback"
);

once(
  '  const recent = points.filter((point) => point.t >= latest.t - 30 * 60000).slice(-40);',
  '  const recent = points.filter((point) => point.t >= latest.t - 30 * 60000).slice(-80);',
  "retain enough points to satisfy the 24-minute TREND_HOLD coverage requirement"
);

once(
  [
    "  if (recent.length < 25 || recent[recent.length - 1].t - recent[0].t < 24 * 60000) {",
    "    return { regime: \"NO_TRADE\", reason: \"Not enough contiguous 30-minute data to classify the market.\" };",
    "  }",
    "  for (let i = 1; i < recent.length; i++) {",
    "    if (recent[i].t - recent[i - 1].t > 180000) return { regime: \"NO_TRADE\", reason: \"The recent range history contains a data gap.\" };",
    "  }"
  ].join("\n"),
  [
    "  const recentSpanMs = recent.length ? recent[recent.length - 1].t - recent[0].t : 0;",
    "  if (recent.length < 25 || recentSpanMs < 24 * 60000) {",
    "    return { regime: \"NO_TRADE\", reason: \"Not enough contiguous 30-minute data to classify the market.\", recentSampleCount: recent.length, recentSpanMs };",
    "  }",
    "  for (let i = 1; i < recent.length; i++) {",
    "    const gapMs = recent[i].t - recent[i - 1].t;",
    "    if (gapMs > 180000) return { regime: \"NO_TRADE\", reason: \"The recent range history contains a data gap.\", recentSampleCount: recent.length, recentSpanMs, maxGapMs: gapMs };",
    "  }"
  ].join("\n"),
  "expose sample-count, span, and gap details for TREND_HOLD history failures"
);

once(
  '  if (!(low > 0 && high > low && width > 0)) return { regime: "NO_TRADE", reason: "The recent price range is degenerate." };',
  '  if (!(low > 0 && high > low && width > 0)) return { regime: "NO_TRADE", reason: "The recent price range is degenerate.", recentSampleCount: recent.length, recentSpanMs };',
  "expose degenerate TREND_HOLD range details"
);

once(
  '  if (regimeData.regime === "NO_TRADE") return null;',
  '  if (regimeData.regime === "NO_TRADE") return reject("TREND_HOLD_MARKET_REGIME_NOT_CONFIRMED", { regime: regimeData.regime, regimeReason: regimeData.reason || null, recentSampleCount: regimeData.recentSampleCount ?? null, recentSpanMs: regimeData.recentSpanMs ?? null, maxGapMs: regimeData.maxGapMs ?? null, efficiency: regimeData.efficiency, emaGapPct: regimeData.emaGapPct, widthPct: regimeData.widthPct, return5mPct: r5, return15mPct: r15, return60mPct: r60 });',
  "attach the detailed TREND_HOLD NO_TRADE reason to scan diagnostics"
);

await writeFile(file, source);
console.log("Applied HTF-supported pullback continuation, consistent TREND_HOLD history coverage, and detailed history diagnostics. No confidence, volume, stop, AI, liquidity, fee, or risk limits changed.");
