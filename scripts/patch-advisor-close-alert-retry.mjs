import { readFile, writeFile } from "node:fs/promises";

const file = "production/ciel2.worker.js";
let source = await readFile(file, "utf8");
const marker = "ciel:advisor:exit-alert-sent:v1:";

if (source.includes(marker)) {
  const hasRetry = /if\s*\(\s*p\.status\s*===\s*["']EXIT_ALERTED["']\s*\)\s*\{/.test(source);
  if (!hasRetry) throw new Error("Close-alert retry marker exists but retry branch is missing.");
  console.log("Advisor close-alert retry patch already present.");
} else {
  const skipPattern = /if\s*\(\s*p\.status\s*===\s*["']EXIT_ALERTED["']\s*\)\s*continue\s*;/g;
  const skips = [...source.matchAll(skipPattern)];
  if (skips.length !== 1) {
    throw new Error("Expected exactly one EXIT_ALERTED skip branch in production bundle; found " + skips.length);
  }

  const retryBranch = `if(p.status==="EXIT_ALERTED"){const sentKey="ciel:advisor:exit-alert-sent:v1:"+String(p.id);const sent=storage?await storage.get(sentKey):null;const alertAt=Number(p.closed_at_ms||p.updated_at_ms||0);if(!sent&&alertAt>0&&now-alertAt<=86400000){const retryExitPrice=Number(p.exit_price)>0?Number(p.exit_price):current;const retryMonPrice=Number(p.exit_mon_usd)>0?Number(p.exit_mon_usd):Number(prices.MON);const retryValue=pnlFor(p,retryExitPrice,retryMonPrice);const retryReason=String(p.exit_reason||"Exit alert threshold reached.");try{await notify(env,closeMessage(p,retryValue,retryReason,retryExitPrice),[[{text:"✅ I'VE CLOSED IT — STOP TRACKING",callback_data:"close:"+p.id}]]);if(storage)await storage.put(sentKey,String(now),{expirationTtl:2592000}).catch(()=>void 0);}catch(error){console.error("Close alert retry failed: "+String(error).slice(0,250));}}continue;}`;
  source = source.replace(skipPattern, retryBranch);

  const sendPattern = /await\s+notify\(env,\s*closeMessage\(p,\s*value,\s*reason,\s*current\)/;
  const send = sendPattern.exec(source);
  if (!send) throw new Error("Could not find the original advisor close Telegram send call.");
  const catchAt = source.indexOf(".catch(", send.index);
  if (catchAt < 0 || catchAt - send.index > 2500) {
    throw new Error("Could not find the close-alert delivery catch handler.");
  }
  source = source.slice(0, catchAt) +
    '.then(async()=>{if(storage)await storage.put("ciel:advisor:exit-alert-sent:v1:"+String(p.id),String(now),{expirationTtl:2592000}).catch(()=>void 0);}).catch(' +
    source.slice(catchAt + ".catch(".length);

  if (!source.includes(marker) || !/Close alert retry failed/.test(source)) {
    throw new Error("Close-alert retry patch verification failed.");
  }
  await writeFile(file, source);
  console.log("Patched advisor close notifications: failed sends retry for up to 24 hours; successful delivery is marked in CIEL_STATE.");
}

const retryCount = (source.match(/Close alert retry failed/g) || []).length;
const sentBranchCount = (source.match(/ciel:advisor:exit-alert-sent:v1:/g) || []).length;
if (retryCount !== 1 || sentBranchCount < 2) {
  throw new Error("Close-alert retry patch postcondition failed.");
}
console.log("Verified advisor close-alert retry patch.");
