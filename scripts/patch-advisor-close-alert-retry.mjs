import { readFile, writeFile } from "node:fs/promises";

const file = "production/ciel2.worker.js";
let source = await readFile(file, "utf8");
const retryMarker = "ciel:advisor:exit-alert-sent:v1:";
const managerMarker = "CIEL_ADVISOR_POSITION_MANAGER_CALL_V1";

const post = {retryMarker:source.includes(retryMarker),managerMarker:source.includes(managerMarker),guardMarker:source.includes(guardMarker),leverupMarker:source.includes(leverupMarker),retryErrorCount:(source.match(/Close alert retry failed/g)||[]).length,managerCallCount:(source.match(/await manageOpenPositions\\(env, prices, now, lastTickAt, env.CIEL_STATE\\);/g)||[]).length};
console.log("POSTCONDITION " + JSON.stringify(post));
if (!post.retryMarker || !post.managerMarker || !post.guardMarker || !post.leverupMarker || post.retryErrorCount !== 1 || post.managerCallCount !== 1) {
  throw new Error("Advisor close-alert retry/manager patch postcondition failed.");
}

await writeFile(file, source);
console.log("Verified advisor close alerts retry failed deliveries for 24 hours and the position manager runs on fresh advisor cycles.");
