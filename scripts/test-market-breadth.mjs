import assert from 'node:assert/strict';
import { analyzeMarketBreadthImpulse, buildContinuousMarketBreadth } from '../src/market-breadth.js';

const now = 10_000_000;
const symbols = Array.from({ length: 18 }, (_, index) => 'T' + (index + 1));
const core = new Map();

function makeOneMinute(direction, seed) {
  let price = 100 + seed;
  const rows = [];
  for (let i = 0; i < 90; i++) {
    const open = price;
    let pct = 0.00005 * Math.sin(i + seed);
    if (direction === 'SHORT' && i >= 84) pct = i < 87 ? -0.00012 : -0.0006;
    if (direction === 'LONG' && i >= 84) pct = i < 87 ? 0.00012 : 0.0006;
    const close = open * (1 + pct);
    const high = Math.max(open, close) * 1.00025;
    const low = Math.min(open, close) * 0.99975;
    rows.push({
      open_ts_ms: now - (90 - i) * 60_000,
      close_ts_ms: now - (89 - i) * 60_000,
      open_price: open,
      high_price: high,
      low_price: low,
      close_price: close,
      volume: i >= 87 ? 14 : 10,
    });
    price = close;
  }
  return rows;
}

function makeFiveMinute(up = true, seed = 0) {
  let price = 100 + seed;
  const rows = [];
  for (let i = 0; i < 35; i++) {
    const open = price;
    const close = open * (up ? 1.0005 : 0.9995);
    rows.push({
      open_ts_ms: now - (35 - i) * 300_000,
      close_ts_ms: now - (34 - i) * 300_000,
      open_price: open,
      high_price: Math.max(open, close) * 1.0003,
      low_price: Math.min(open, close) * 0.9997,
      close_price: close,
      volume: 10,
    });
    price = close;
  }
  return rows;
}

for (let i = 0; i < symbols.length; i++) {
  const direction = i < 12 ? 'SHORT' : 'NEUTRAL';
  core.set(symbols[i], { one: makeOneMinute(direction, i), five: makeFiveMinute(true, i) });
}
const breadth = buildContinuousMarketBreadth(core, symbols, now);
assert.equal(breadth.direction, 'SHORT');
assert.equal(breadth.marketCount, 18);
assert.ok(breadth.downCount >= 12);
assert.ok(breadth.isConfirmed);
assert.equal(breadth.expectedMarketCount, 18);
assert.ok(breadth.medianSpeedPctPerMinute > 0);
assert.ok(breadth.medianAccelerationPct < 0, 'bearish acceleration should be exposed in the breadth snapshot');

const shortCandidate = analyzeMarketBreadthImpulse('T1', core.get('T1').one, core.get('T1').five, now, 'SHORT', breadth, []);
const longCandidate = analyzeMarketBreadthImpulse('T1', core.get('T1').one, core.get('T1').five, now, 'LONG', breadth, []);
assert.ok(shortCandidate, 'strong synchronized selloff should create a SHORT discovery candidate');
assert.equal(shortCandidate.side, 'SHORT');
assert.equal(shortCandidate.strategy, '1M_MARKET_BREADTH_IMPULSE');
assert.ok(shortCandidate.stopPct >= 0.08 && shortCandidate.stopPct <= 0.90);
assert.equal(longCandidate, null, 'the opposite direction must be assessed and rejected independently');

const upCore = new Map();
for (let i = 0; i < symbols.length; i++) upCore.set(symbols[i], { one: makeOneMinute('LONG', i), five: makeFiveMinute(false, i) });
const upBreadth = buildContinuousMarketBreadth(upCore, symbols, now);
assert.equal(upBreadth.direction, 'LONG');
const longImpulse = analyzeMarketBreadthImpulse('T1', upCore.get('T1').one, upCore.get('T1').five, now, 'LONG', upBreadth, []);
assert.ok(longImpulse, 'strong synchronized rally should create a LONG discovery candidate');
assert.equal(longImpulse.side, 'LONG');

const mixedCore = new Map();
for (let i = 0; i < symbols.length; i++) mixedCore.set(symbols[i], { one: makeOneMinute(i % 2 ? 'LONG' : 'SHORT', i), five: makeFiveMinute(Boolean(i % 2), i) });
const mixedBreadth = buildContinuousMarketBreadth(mixedCore, symbols, now);
assert.equal(mixedBreadth.direction, 'MIXED', 'mixed market movement must not be called broad risk-on or risk-off');
const localShort = analyzeMarketBreadthImpulse('T1', mixedCore.get('T1').one, mixedCore.get('T1').five, now, 'SHORT', mixedBreadth, []);
const localLong = analyzeMarketBreadthImpulse('T1', mixedCore.get('T1').one, mixedCore.get('T1').five, now, 'LONG', mixedBreadth, []);
assert.ok(localShort, 'a strong single-market SHORT should be discoverable without broad confirmation');
assert.equal(localShort.side, 'SHORT');
assert.equal(localLong, null, 'opposite direction should still be rejected independently');

console.log('market breadth tests passed: synchronized SHORT, synchronized LONG, independent opposite-side rejection, and mixed breadth');
