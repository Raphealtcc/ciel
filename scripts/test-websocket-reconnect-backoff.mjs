import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const file = process.argv[2] || "production/ciel2.worker.js";
const source = await readFile(file, "utf8");
assert.ok(source.includes("/* CIEL_WS_BACKOFF_V1 */"), "reconnect patch marker must exist");
assert.ok(source.includes("/* CIEL_ADAPTIVE_SNAPSHOT_NUMERIC_FIX_V1 */"), "adaptive numeric patch marker must exist");
assert.ok(source.includes("/* CIEL_ORDERBOOK_BACKOFF_WINDOW_FIX_V1 */"), "order-book backoff patch marker must exist");
assert.ok(source.includes('hyperliquidBookBackoffUntil", now + 6e4'), "order-book 429 backoff must expire before the next two-minute refresh");
assert.ok(source.includes("shared INFO refresh paused for 60 seconds"), "order-book backoff diagnostics must reflect the 60-second cooldown");
assert.ok(source.includes("reconnectFailures = 0") && source.includes("nextReconnectAt = 0"), "reconnect state must exist");
assert.ok(source.includes("Math.min(300e3, 15e3 * (2 ** exponent))"), "backoff must grow exponentially and cap at five minutes");
assert.ok(source.includes("if (now < Number(this.nextReconnectAt || 0)) return;"), "connection attempts must respect persisted backoff");
assert.ok(source.includes("this.connected ? HEARTBEAT_INTERVAL_MS : 60e3"), "idle disconnected feed alarms must be one minute");
assert.ok(source.includes("PAPER_POSITION_CHECK_INTERVAL_MS = 15e3"), "paper-position checks must retain the 15-second cadence");
assert.ok(source.includes("delay = Math.min(delay, PAPER_POSITION_CHECK_INTERVAL_MS)"), "open paper positions must schedule the next alarm within their 15-second check cadence");
assert.ok(source.includes("if (now - this.lastPositionCheckAt < PAPER_POSITION_CHECK_INTERVAL_MS) return;"), "paper position management must enforce the same 15-second check cadence");
assert.ok(source.includes("if (this.hasAdvisorPositionRows) delay = Math.min(delay, 60e3);"), "active advisor positions must keep the scheduled monitor capped at 60 seconds");
assert.ok(source.includes("if (now - this.lastAdvisorManagerAt >= 60e3)"), "live advisor position management must retain its 60-second manager throttle");
assert.ok(source.includes("void this.deferReconnect(this.lastError)"), "socket failures must use shared backoff");
assert.ok(source.includes("for (let offset = 0; offset < missingBooks.length; offset += 1)"), "REST book requests must be serialized");
assert.ok(source.includes("missingBooks.slice(offset, offset + 1)"), "only one REST book request may be in flight");
for (const field of ["tradeCount", "bookEvents", "active10sBuckets"]) {
  assert.ok(source.includes(field + ":adaptiveFinite(flow." + field + ")"), field + " must use the defined numeric helper");
}
assert.ok(source.includes("liquiditySnapshots30s:adaptiveFinite(liquidity.snapshots30s)"), "liquidity snapshot count must use the defined numeric helper");
assert.ok(!source.includes("tradeCount:num2(flow.tradeCount)"), "undefined num2 calls must be removed");
console.log("PASS: reconnect backoff, reduced idle alarms, serialized order books, and valid adaptive snapshot numeric conversion.");
