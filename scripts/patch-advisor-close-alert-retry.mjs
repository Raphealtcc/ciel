import { readFile, writeFile } from "node:fs/promises";

const file = "production/ciel2.worker.js";
let source = await readFile(file, "utf8");
const retryMarker = "ciel:advisor:exit-alert-sent:v1:";
const managerMarker = "CIEL_ADVISOR_POSITION_MANAGER_CALL_V1";
const guardMarker = "CIEL_ADVISOR_GUARD_STATE_KV_COMPAT_V1";
const leverupMarker = "CIEL_LEVERUP_CLOSE_NOTIFICATION_RETRY_V1";

if (!source.includes(retryMarker)) {
  const skipPattern = /if\s*\(\s*p\.status\s*===\s*["\']EXIT_ALERTED["\']\s*\)\s*continue\s*;/g;
  const skips = [...source.matchAll(skipPattern)];
  if (skips.length !== 1) throw new Error("Expected one EXIT_ALERTED skip branch; found " + skips.length);
  const retryBranch = "if(p.status===\"EXIT_ALERTED\"){const sentKey=\"ciel:advisor:exit-alert-sent:v1:\"+String(p.id);const sent=env.CIEL_STATE?await env.CIEL_STATE.get(sentKey).catch(()=>null):null;const alertAt=Number(p.closed_at_ms||p.updated_at_ms||0);if(!sent&&alertAt>0&&now-alertAt<=86400000){const retryExitPrice=Number(p.exit_price)>0?Number(p.exit_price):current;const retryMonPrice=Number(p.exit_mon_usd)>0?Number(p.exit_mon_usd):Number(prices.MON);const retryValue=pnlFor(p,retryExitPrice,retryMonPrice);const retryReason=String(p.exit_reason||\"Exit alert threshold reached.\");try{await notify(env,closeMessage(p,retryValue,retryReason,retryExitPrice),[[{text:\"✅ I'VE CLOSED IT — STOP TRACKING\",callback_data:\"close:\"+p.id}]]);if(env.CIEL_STATE)await env.CIEL_STATE.put(sentKey,String(now),{expirationTtl:2592000}).catch(()=>void 0);}catch(error){console.error(\"Close alert retry failed: \"+String(error).slice(0,250));}}continue;}";
  source = source.replace(skipPattern, retryBranch);
  const sendPattern = /await\s+notify\(env,\s*closeMessage\(p,\s*value,\s*reason,\s*current\)/;
  const send = sendPattern.exec(source);
  if (!send) throw new Error("Could not find original advisor close Telegram send call.");
  const catchAt = source.indexOf(".catch(", send.index);
  if (catchAt < 0 || catchAt - send.index > 2500) throw new Error("Could not find advisor close delivery catch handler.");
  source = source.slice(0, catchAt) + '.then(async()=>{if(env.CIEL_STATE)await env.CIEL_STATE.put("ciel:advisor:exit-alert-sent:v1:"+String(p.id),String(now),{expirationTtl:2592000}).catch(()=>void 0);}).catch(' + source.slice(catchAt + ".catch(".length);
  console.log("Patched advisor close-alert retry and success marker.");
} else {
  if (!source.includes("Close alert retry failed")) throw new Error("Advisor retry marker exists but retry code is missing.");
  console.log("Advisor close-alert retry patch already present.");
}

if (!source.includes(managerMarker)) {
  const existingManagerCall = /await\s+manageOpenPositions\(\s*env,\s*prices,\s*now,\s*lastTickAt,\s*env\.CIEL_STATE\s*\)\s*;/g;
  const existing = [...source.matchAll(existingManagerCall)];
  if (existing.length > 1) throw new Error("Multiple advisor position-manager calls found.");
  if (existing.length === 1) {
    source = source.slice(0, existing[0].index) + "/* " + managerMarker + " */" + source.slice(existing[0].index);
  } else {
    const freshGate = /(if\s*\(\s*now\s*-\s*lastTickAt\s*>\s*MAX_AGE\s*\)\s*return\s*;)(?=\s*const\s+slot\s*=\s*Math\.floor\(now\s*\/\s*CYCLE\))/g;
    const gates = [...source.matchAll(freshGate)];
    if (gates.length !== 1) throw new Error("Expected one fresh advisor-cycle market gate; found " + gates.length);
    source = source.replace(freshGate, "$1\n/* " + managerMarker + " */\nawait manageOpenPositions(env, prices, now, lastTickAt, env.CIEL_STATE);");
  }
  console.log("Connected manageOpenPositions to each fresh advisor cycle.");
} else {
  console.log("Advisor position-manager invocation already present.");
}

if (!source.includes(guardMarker)) {
  const guardReadPattern = /let\s+guardStates\s*=\s*storage\s*\?\s*await\s+storage\.get\(\s*["']ciel:position-profit-guard:v1["']\s*\)\s*\|\|\s*\{\}\s*:\s*\{\}\s*;/;
  const guardReadMatch = guardReadPattern.exec(source);
  if (!guardReadMatch) throw new Error("Could not locate advisor profit-guard read declaration.");

  const guardReadEnd = guardReadMatch.index + guardReadMatch[0].length;
  const guardReadWindow = source.slice(guardReadEnd, guardReadEnd + 1800);
  const normalization = [];
  const hasStringParse = /if\s*\(\s*typeof\s+guardStates\s*===\s*["']string["']\s*\)\s*\{[\s\S]{0,500}?JSON\.parse\(\s*guardStates\s*\)/.test(guardReadWindow);
  const hasObjectSanitization = /if\s*\(\s*!guardStates\s*\|\|\s*typeof\s+guardStates\s*!==\s*["']object["']\s*\|\|\s*Array\.isArray\(\s*guardStates\s*\)\s*\)\s*guardStates\s*=\s*\{\s*\}\s*;/.test(guardReadWindow);
  if (!hasStringParse) normalization.push('if(typeof guardStates === "string"){try{guardStates=JSON.parse(guardStates);}catch{guardStates={};}}');
  if (!hasObjectSanitization) normalization.push('if(!guardStates || typeof guardStates !== "object" || Array.isArray(guardStates)) guardStates = {};');
  if (normalization.length) {
    source = source.slice(0, guardReadEnd) + "\n  " + normalization.join("\n  ") + source.slice(guardReadEnd);
  }

  const markedRead = guardReadPattern.exec(source);
  if (!markedRead) throw new Error("Advisor profit-guard read declaration changed unexpectedly.");
  source = source.slice(0, markedRead.index) + markedRead[0] + " /* " + guardMarker + " */" + source.slice(markedRead.index + markedRead[0].length);

  const guardWritePattern = /await\s+storage\.put\(\s*["']ciel:position-profit-guard:v1["']\s*,\s*(JSON\.stringify\s*\(\s*guardStates\s*\)|guardStates)\s*\)/g;
  const guardWrites = [...source.matchAll(guardWritePattern)];
  if (guardWrites.length !== 1) throw new Error("Expected exactly one advisor guard-state write; found " + guardWrites.length);
  if (guardWrites[0][1] === "guardStates") {
    const oldWrite = guardWrites[0][0];
    const newWrite = oldWrite.replace(/,\s*guardStates\s*\)$/, ", JSON.stringify(guardStates))");
    source = source.slice(0, guardWrites[0].index) + newWrite + source.slice(guardWrites[0].index + oldWrite.length);
    console.log("Made advisor profit-guard storage compatible with the KV binding.");
  } else {
    console.log("Advisor profit-guard read/write is already JSON-compatible; preserving existing logic.");
  }
} else {
  console.log("Advisor guard-state KV compatibility patch already present.");
}

if (!source.includes(leverupMarker)) {
  const earlyReturn = 'if (!Number(unsettled?.count || 0)) return { checked: 0, reconciled: 0, noUnsettledEntries: true };';
  const earlyReturnCount = source.split(earlyReturn).length - 1;
  if (earlyReturnCount === 1) {
    source = source.replace(earlyReturn, "/* " + leverupMarker + ": scan bounded closed history even without unsettled intents */");
    const notificationGate = "if (!alreadyNotified) {";
    const notificationGateCount = source.split(notificationGate).length - 1;
    if (notificationGateCount !== 1) throw new Error("Expected one LeverUp notification gate; found " + notificationGateCount);
    source = source.replace(notificationGate, "const notificationTooOld = closeTimeMs > 0 && now - closeTimeMs > 7 * 86400000; if (!alreadyNotified && !notificationTooOld) {");
    console.log("Enabled retry of persisted LeverUp settlements; stale alerts older than 7 days are skipped.");
  } else {
    const hasExistingSevenDayAgeCheck = [
      'const notificationTooOld = closeTimeMs > 0 && now - closeTimeMs > 7 * 86400000;',
      'const notificationTooOld = closeTimeMs > 0 && now - closeTimeMs > 7 * 864e5;'
    ].some((expression) => source.includes(expression));
    const existingNotificationGate = 'if (!alreadyNotified && !notificationTooOld) {';
    const existingNotificationGateCount = source.split(existingNotificationGate).length - 1;
    if (earlyReturnCount !== 0 || !hasExistingSevenDayAgeCheck || existingNotificationGateCount !== 1) {
      throw new Error("Expected one legacy settlement early return or one existing seven-day notification gate; found earlyReturn=" + earlyReturnCount + ", ageCheck=" + Number(hasExistingSevenDayAgeCheck) + ", notificationGate=" + existingNotificationGateCount);
    }
    const insertAt = source.indexOf(existingNotificationGate);
    const marker = "/* " + leverupMarker + ": bounded settlement history and stale-alert guard already present */";
    source = source.slice(0, insertAt) + marker + "\n    " + source.slice(insertAt);
    console.log("LeverUp settlement scan and seven-day notification guard already present; marked without changing behavior.");
  }
} else {
  console.log("LeverUp close-notification retry patch already present.");
}


const paperCloseStopFormatMarker = "CIEL_PAPER_CLOSE_STOP_FORMAT_SAFE_V1";
if (!source.includes(paperCloseStopFormatMarker)) {
  const before = 'lines.push("Entry $" + fmt(t.entryPrice) + " | protective stop $" + fmt(t.exitDiagnostics.stopPrice) + " | peak favourable " + sign2(t.exitDiagnostics.peakFavourablePct) + "%");';
  const after = 'lines.push("Entry $" + fmt(t.entryPrice) + " | protective stop $" + (t.exitDiagnostics.stopPriceAtClose == null ? "n/a" : fmt(t.exitDiagnostics.stopPriceAtClose)) + " | peak favourable " + sign2(t.exitDiagnostics.peakFavourablePct) + "%"); /* ' + paperCloseStopFormatMarker + ' */';
  const count = source.split(before).length - 1;
  if (count === 1) {
    source = source.replace(before, after);
    console.log("Fixed paper close notification to read stopPriceAtClose and safely render missing stops as n/a.");
  } else if (count === 0) {
    const safe = 'lines.push("Entry $" + fmt(t.entryPrice) + " | protective stop $" + (t.exitDiagnostics.stopPriceAtClose == null ? "n/a" : fmt(t.exitDiagnostics.stopPriceAtClose)) + " | peak favourable " + sign2(t.exitDiagnostics.peakFavourablePct) + "%");';
    const safeCount = source.split(safe).length - 1;
    if (safeCount !== 1) throw new Error("Expected one paper close formatter in either legacy or corrected form; found legacy=" + count + ", corrected=" + safeCount);
    source = source.replace(safe, safe + " /* " + paperCloseStopFormatMarker + " */");
    console.log("Paper close notification formatter is already safe; marked without changing behavior.");
  } else {
    throw new Error("Expected at most one legacy paper close notification formatter; found " + count);
  }} else {
  const start = source.indexOf("async function managePaperTrades(");
  const end = source.indexOf("__name(managePaperTrades", start);
  const body = start >= 0 && end > start ? source.slice(start, end) : "";
  if (!body.includes(paperCloseStopFormatMarker) || body.includes("fmt(t.exitDiagnostics.stopPrice)")) {
    throw new Error("Paper close notification formatter marker exists but stale stop-price access remains.");
  }
  console.log("Paper close notification stop-price formatter patch already present.");
}

const telegramCallbackScopeMarker = "CIEL_TELEGRAM_CALLBACK_MONUSD_SCOPE_V1";
if (!source.includes(telegramCallbackScopeMarker)) {
  const callbackStart = source.indexOf("async function handleAdvisorCallback(");
  const callbackEnd = source.indexOf("__name(handleAdvisorCallback", callbackStart);
  if (callbackStart < 0 || callbackEnd < 0) throw new Error("Could not locate Telegram advisor callback for MON/USD scope repair.");
  let callback = source.slice(callbackStart, callbackEnd);
  const localQuotePattern = /const\s+monUsdPrice2?\s*=\s*Number\(prices\.MON\)\s*>\s*0\s*\?\s*Number\(prices\.MON\)\s*:\s*await\s+getCachedLeverUpMonUsd\(env,\s*now\)\s*;\s*/g;
  const localQuotes = [...callback.matchAll(localQuotePattern)];
  if (localQuotes.length !== 1) throw new Error("Expected exactly one locally-scoped Telegram MON/USD quote declaration; found " + localQuotes.length);
  callback = callback.replace(localQuotePattern, "").replaceAll("monUsdPrice2", "monUsdPrice");
  const functionOpen = callback.indexOf("{");
  if (functionOpen < 0) throw new Error("Telegram callback function opening brace was not found.");
  const callbackQuote = "\n  const monUsdPrice = Number(prices.MON) > 0 ? Number(prices.MON) : await getCachedLeverUpMonUsd(env, now); /* " + telegramCallbackScopeMarker + " */";
  callback = callback.slice(0, functionOpen + 1) + callbackQuote + callback.slice(functionOpen + 1);
  const quoteCount = (callback.match(/const\s+monUsdPrice\s*=/g) || []).length;
  const startBranchAt = callback.indexOf('if (action === "start")');
  if (quoteCount !== 1 || startBranchAt < 0 || callback.indexOf("const monUsdPrice", startBranchAt) >= 0) {
    throw new Error("Telegram callback MON/USD quote did not move to function scope cleanly.");
  }
  source = source.slice(0, callbackStart) + callback + source.slice(callbackEnd);
  console.log("Moved Telegram callback MON/USD quote into function scope so both Start and Close actions can use it.");
} else {
  const callbackStart = source.indexOf("async function handleAdvisorCallback(");
  const callbackEnd = source.indexOf("__name(handleAdvisorCallback", callbackStart);
  const callback = callbackStart >= 0 && callbackEnd > callbackStart ? source.slice(callbackStart, callbackEnd) : "";
  if (!callback.includes(telegramCallbackScopeMarker) || callback.includes("monUsdPrice2")) {
    throw new Error("Telegram callback scope marker exists but callback still contains the stale variable.");
  }
  console.log("Telegram callback MON/USD function-scope repair already present.");
}

const post = {
  paperCloseStopFormat: (() => { const start=source.indexOf("async function managePaperTrades("); const end=source.indexOf("__name(managePaperTrades",start); if(start<0||end<0)return false; const body=source.slice(start,end); return body.includes(paperCloseStopFormatMarker) && body.includes('t.exitDiagnostics.stopPriceAtClose == null ? "n/a" : fmt(t.exitDiagnostics.stopPriceAtClose)') && !body.includes("fmt(t.exitDiagnostics.stopPrice)"); })(),
  telegramCallbackScopeMarker: source.includes(telegramCallbackScopeMarker),
  callbackQuoteCount: (() => { const start=source.indexOf("async function handleAdvisorCallback("); const end=source.indexOf("__name(handleAdvisorCallback",start); if(start<0||end<0)return 0; const cb=source.slice(start,end); return (cb.match(/const\s+monUsdPrice\s*=\s*Number\(prices\.MON\)/g) || []).length; })(),
  callbackFunctionScope: (() => { const start=source.indexOf("async function handleAdvisorCallback("); const end=source.indexOf("__name(handleAdvisorCallback",start); if(start<0||end<0)return false; const cb=source.slice(start,end); const quote=cb.indexOf(telegramCallbackScopeMarker); const startBranch=cb.indexOf('if (action === "start")'); return quote>0 && startBranch>quote && !cb.includes("monUsdPrice2"); })(),

  retryMarker: source.includes(retryMarker),
  managerMarker: source.includes(managerMarker),
  guardMarker: source.includes(guardMarker),
  leverupMarker: source.includes(leverupMarker),
  retryErrorCount: (source.match(/Close alert retry failed/g) || []).length,
  managerCallCount: (source.match(/await manageOpenPositions\(env, prices, now, lastTickAt, env\.CIEL_STATE\);/g) || []).length
};
console.log("POSTCONDITION " + JSON.stringify(post));
if (!post.retryMarker || !post.managerMarker || !post.guardMarker || !post.leverupMarker || !post.paperCloseStopFormat || !post.telegramCallbackScopeMarker || post.callbackQuoteCount !== 1 || !post.callbackFunctionScope || post.retryErrorCount !== 1 || post.managerCallCount !== 1) {
  throw new Error("Advisor close-alert retry/manager patch postcondition failed.");
}

await writeFile(file, source);
console.log("Verified advisor close notifications, KV guard-state compatibility, and LeverUp settlement retries.");
