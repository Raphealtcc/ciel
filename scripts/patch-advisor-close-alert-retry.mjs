import { readFile, writeFile } from "node:fs/promises";

const file = "production/ciel2.worker.js";
let source = await readFile(file, "utf8");
const retryMarker = "ciel:advisor:exit-alert-sent:v1:";
const managerMarker = "CIEL_ADVISOR_POSITION_MANAGER_CALL_V1";

if (!source.includes(retryMarker)) {
  const skipPattern = /if\s*\(\s*p\.status\s*===\s*["']EXIT_ALERTED["']\s*\)\s*continue\s*;/g;
  const skips = [...source.matchAll(skipPattern)];
  if (skips.length !== 1) {
    throw new Error("Expected exactly one EXIT_ALERTED skip branch in production bundle; found " + skips.length);
  }

  const retryBranch = `if(p.status==="EXIT_ALERTED"){const sentKey="ciel:advisor:exit-alert-sent:v1:"+String(p.id);const sent=env.CIEL_STATE?await env.CIEL_STATE.get(sentKey).catch(()=>null):null;const alertAt=Number(p.closed_at_ms||p.updated_at_ms||0);if(!sent&&alertAt>0&&now-alertAt<=86400000){const retryExitPrice=Number(p.exit_price)>0?Number(p.exit_price):current;const retryMonPrice=Number(p.exit_mon_usd)>0?Number(p.exit_mon_usd):Number(prices.MON);const retryValue=pnlFor(p,retryExitPrice,retryMonPrice);const retryReason=String(p.exit_reason||"Exit alert threshold reached.");try{await notify(env,closeMessage(p,retryValue,retryReason,retryExitPrice),[[{text:"✅ I'VE CLOSED IT — STOP TRACKING",callback_data:"close:"+p.id}]]);if(env.CIEL_STATE)await env.CIEL_STATE.put(sentKey,String(now),{expirationTtl:2592000}).catch(()=>void 0);}catch(error){console.error("Close alert retry failed: "+String(error).slice(0,250));}}continue;}`;
  source = source.replace(skipPattern, retryBranch);

  const sendPattern = /await\s+notify\(env,\s*closeMessage\(p,\s*value,\s*reason,\s*current\)/;
  const send = sendPattern.exec(source);
  if (!send) throw new Error("Could not find the original advisor close Telegram send call.");
  const catchAt = source.indexOf(".catch(", send.index);
  if (catchAt < 0 || catchAt - send.index > 2500) {
    throw new Error("Could not find the close-alert delivery catch handler.");
  }
  source = source.slice(0, catchAt) +
    '.then(async()=>{if(env.CIEL_STATE)await env.CIEL_STATE.put("ciel:advisor:exit-alert-sent:v1:"+String(p.id),String(now),{expirationTtl:2592000}).catch(()=>void 0);}).catch(' +
    source.slice(catchAt + ".catch(".length);
  console.log("Patched advisor close-alert retry and success marker.");
} else {
  if (!/Close alert retry failed/.test(source)) {
    throw new Error("Close-alert retry marker exists but retry code is missing.");
  }
  console.log("Advisor close-alert retry patch already present.");
}

if (!source.includes(managerMarker)) {
  const existingManagerCall = /await\s+manageOpenPositions\(\s*env,\s*prices,\s*now,\s*lastTickAt,\s*env.CIEL_STATE\s*\)\s*;/g;
  const existing = [...source.matchAll(existingManagerCall)];
  if (existing.length > 1) throw new Error("Multiple advisor position-manager calls found; refusing to add another.");
  if (existing.length === 1) {
    const index = existing[0].index;
    source = source.slice(0, index) + "/* " + managerMarker + " */" + source.slice(index);
  } else {
    const freshGate = /(if\s*\(\s*now\s*-\s*lastTickAt\s*>\s*MAX_AGE\s*\)\s*return\s*;)(?=\s*const\s+slot\s*=\s*Math\.floor\(now\s*\/\s*CYCLE\))/g;
    const gates = [...source.matchAll(freshGate)];
    if (gates.length !== 1) {
      throw new Error("Expected one fresh-market gate at the start of runAdvisorCycle; found " + gates.length);
    }
    source = source.replace(freshGate, '$1\n/* ' + managerMarker + ' */\nawait manageOpenPositions(env, prices, now, lastTickAt, env.CIEL_STATE);');
  }
  console.log("Connected manageOpenPositions to each fresh advisor cycle.");
} else {
  console.log("Advisor position-manager invocation already present.");
}


const guardMarker = "CIEL_ADVISOR_GUARD_STATE_KV_COMPAT_V1";
if (!source.includes(guardMarker)) {
  const guardReadAt = source.indexOf('let guardStates = storage ? await storage.get("ciel:position-profit-guard:v1")');
  const guardReadEndAt = source.indexOf("guardStates = {};", guardReadAt);
  if (guardReadAt < 0 || guardReadEndAt < 0) {
    const at = source.indexOf("ciel:position-profit-guard:v1");
    console.log("DIAG guard read context: " + (at >= 0 ? source.slice(Math.max(0, at - 220), at + 500) : "not found"));
    throw new Error("Could not locate advisor profit-guard read block.");
  }
  const guardReadEnd = guardReadEndAt + "guardStates = {};".length;
  const guardReadReplacement = 'let guardStates = storage ? await storage.get("ciel:position-profit-guard:v1") || {} : {}; /* ' + guardMarker + ' */ if(typeof guardStates === "string"){try{guardStates=JSON.parse(guardStates);}catch{guardStates={};}} if(!guardStates || typeof guardStates !== "object" || Array.isArray(guardStates)) guardStates = {};';
  source = source.slice(0, guardReadAt) + guardReadReplacement + source.slice(guardReadEnd);
  const guardWrite = 'await storage.put("ciel:position-profit-guard:v1", guardStates)';
  const guardWriteCount = source.split(guardWrite).length - 1;
  if (guardWriteCount !== 1) throw new Error("Expected one advisor guard-state write; found " + guardWriteCount);
  source = source.replace(guardWrite, 'await storage.put("ciel:position-profit-guard:v1", JSON.stringify(guardStates))');
  console.log("Made advisor profit-guard storage compatible with the KV binding.");
}

const leverupMarker = "CIEL_LEVERUP_CLOSE_NOTIFICATION_RETRY_V1";
if (!source.includes(leverupMarker)) {
  const earlyReturn = 'if (!Number(unsettled?.count || 0)) return { checked: 0, reconciled: 0, noUnsettledEntries: true };';
  const earlyReturnCount = source.split(earlyReturn).length - 1;
  if (earlyReturnCount !== 1) {
    const at = source.indexOf("noUnsettledEntries");
    console.log("DIAG unsettled-return context: " + (at >= 0 ? source.slice(Math.max(0, at - 260), at + 180) : "not found"));
    throw new Error("Expected one no-unsettled early return in LeverUp settlement reconciliation; found " + earlyReturnCount);
  }
  source = source.replace(earlyReturn, "/* " + leverupMarker + ": always scan bounded closed history so missing Telegram delivery markers can retry */");
  const notificationGate = "if (!alreadyNotified) {";
  const notificationGateCount = source.split(notificationGate).length - 1;
  if (notificationGateCount !== 1) {
    throw new Error("Expected one LeverUp notification delivery gate; found " + notificationGateCount);
  }
  source = source.replace(notificationGate, "const notificationTooOld = closeTimeMs > 0 && now - closeTimeMs > 7 * 86400000; if (!alreadyNotified && !notificationTooOld) {");
  console.log("Enabled retry of persisted LeverUp settlements with missing Telegram delivery markers; stale alerts older than 7 days are skipped.");
} else {
  console.log("LeverUp close-notification retry patch already present.");
}

if (!source.includes(retryMarker) || !source.includes(managerMarker) || !source.includes(guardMarker) || !source.includes(leverupMarker) ||
    (source.match(/Close alert retry failed/g) || []).length !== 1 ||
    (source.match(/await manageOpenPositions\(env, prices, now, lastTickAt, env.CIEL_STATE\);/g) || []).length !== 1) {
  throw new Error("Advisor close-alert retry/manager patch postcondition failed.");
}

await writeFile(file, source);
console.log("Verified advisor close alerts retry failed deliveries for 24 hours and the position manager runs on fresh advisor cycles.");
