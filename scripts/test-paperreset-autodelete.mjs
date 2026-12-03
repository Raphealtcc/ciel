import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile("production/ciel2.worker.js", "utf8");
for (const fragment of [
  'async function deleteTelegramMessage(env, chatId, messageId)',
  '"/deleteMessage"',
  'async function deletePaperResetMessagesAfterDelay(env, chatId, messageIds)',
  'setTimeout(resolve, 10e3)',
  'async function handlePaperResetCommand(env, command, message, ctx)',
  'const messageIdsToDelete = [Number(message?.message_id)]',
  'if (sent?.message_id) messageIdsToDelete.push(Number(sent.message_id))',
  'ctx.waitUntil(cleanup)',
  'handlePaperResetCommand(env, command, message, ctx)',
  'async fetch(request, env, ctx)',
  'handleTelegramWebhook(request, env, ctx)'
]) assert.ok(source.includes(fragment), "missing paper-reset auto-delete behavior: " + fragment);
console.log("Paper reset Telegram auto-delete wiring tests passed.");
