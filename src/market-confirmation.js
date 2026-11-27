const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function pointAtOrBefore(points, target, toleranceMs) {
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    const ts = Number(point?.t ?? point?.ts_ms);
    const price = Number(point?.p ?? point?.mid_price);
    if (!Number.isFinite(ts) || !Number.isFinite(price) || price <= 0 || ts > target) continue;
    return target - ts <= toleranceMs ? { ts, price } : null;
  }
  return null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Cross-sectional advance/decline breadth from the existing in-memory price
 * history. It deliberately excludes the candidate asset and never writes D1.
 */
export function calculateCrossAssetBreadth({ history = {}, symbols = [], excludeSymbol = "", volumeBySymbol = null, minimumVolumeUsd = 250000, now = Date.now() }) {
  const excluded = String(excludeSymbol).toUpperCase();
  const returns5 = [], returns15 = [];
  const unique = [...new Set((Array.isArray(symbols) ? symbols : []).map((s) => String(s).toUpperCase()))]
    .filter((s) => s && s !== excluded && s !== "MON");
  for (const symbol of unique) {
    if (volumeBySymbol && !(Number(volumeBySymbol[symbol]) >= minimumVolumeUsd)) continue;
    const points = Array.isArray(history?.[symbol]) ? history[symbol] : [];
    if (points.length < 3) continue;
    const latest = pointAtOrBefore(points, now, 120000);
    const base5 = pointAtOrBefore(points, now - 5 * 60000, 120000);
    const base15 = pointAtOrBefore(points, now - 15 * 60000, 150000);
    if (!latest || !base5 || !base15) continue;
    returns5.push((latest.price / base5.price - 1) * 100);
    returns15.push((latest.price / base15.price - 1) * 100);
  }
  const n5 = returns5.length, n15 = returns15.length;
  const minimumPeers = Math.min(2, unique.length);
  const ready = minimumPeers >= 2 && n5 >= minimumPeers && n15 >= minimumPeers;
  const up5Pct = n5 ? returns5.filter((r) => r > 0).length / n5 * 100 : null;
  const up15Pct = n15 ? returns15.filter((r) => r > 0).length / n15 * 100 : null;
  return {
    status: ready ? "READY" : "INSUFFICIENT_COVERAGE",
    asOf: now,
    n5,
    n15,
    up5Pct,
    up15Pct,
    medianReturn5mPct: median(returns5),
    medianReturn15mPct: median(returns15),
    universeSize: unique.length,
    excludedSymbol: excluded || null,
    methodology: "equal-weight core-peer advance/decline breadth; candidate excluded; 5m and 15m sampled returns; at least two valid peers required",
  };
}

function pruneEvents(events, cutoff, maxItems) {
  return (Array.isArray(events) ? events : []).filter((event) => Number(event?.t) >= cutoff).slice(-maxItems);
}

/**
 * Cont-Kukanov-Stoikov best-quote OFI event from consecutive L2 snapshots.
 * This is a research feature, not a standalone trade trigger.
 */
function summarizeBookDepth(levels, mid, side) {
  const normalized = (Array.isArray(levels) ? levels : []).slice(0, 20).map((level) => ({
    price: finite(level?.price),
    size: finite(level?.size),
    orders: Math.max(0, Number(level?.orders) || 0),
  })).filter((level) => level.price > 0 && level.size >= 0);
  const rows = normalized.map((level) => {
    const distanceBps = Math.abs(level.price - mid) / mid * 10000;
    return { ...level, notionalUsd: level.price * level.size, distanceBps };
  }).filter((level) => Number.isFinite(level.notionalUsd) && level.notionalUsd > 0 && level.distanceBps <= 25);
  const near10 = rows.filter((level) => level.distanceBps <= 10);
  const medianNotional = breadthMedian(rows.map((level) => level.notionalUsd)) || 0;
  const walls = rows.filter((level) => medianNotional > 0 && level.notionalUsd >= medianNotional * 3)
    .sort((a, b) => a.distanceBps - b.distanceBps || b.notionalUsd - a.notionalUsd)
    .slice(0, 3)
    .map((level) => ({
      price: level.price,
      notionalUsd: Number(level.notionalUsd.toFixed(2)),
      distanceBps: Number(level.distanceBps.toFixed(2)),
      strengthRatio: Number((level.notionalUsd / medianNotional).toFixed(2)),
      orders: level.orders,
    }));
  return {
    usd10: near10.reduce((sum, level) => sum + level.notionalUsd, 0),
    usd25: rows.reduce((sum, level) => sum + level.notionalUsd, 0),
    walls,
    side,
  };
}

/**
 * Computes best-quote OFI plus small, bounded full-depth liquidity samples.
 * The full L2 snapshot is never retained; only aggregate depth and wall
 * summaries are kept to control Durable Object storage.
 */
export function appendBookFlowSnapshot(previous = {}, snapshot, now = Date.now()) {
  const bid = finite(snapshot?.best_bid), ask = finite(snapshot?.best_ask);
  const bidSize = finite(snapshot?.bid_size), askSize = finite(snapshot?.ask_size);
  if (!(bid > 0 && ask > bid && bidSize >= 0 && askSize >= 0)) return previous || {};
  const next = { ...(previous || {}) };
  const prior = next.lastBook;
  const ts = Number(snapshot?.ts_ms) || now;
  const mid = (bid + ask) / 2;
  next.lastBook = { t: ts, bid, ask, bidSize, askSize };
  next.lastBookAt = ts;
  next.bookReceiptCount = Math.max(0, Number(next.bookReceiptCount) || 0) + 1;
  next.bookEvents = pruneEvents(next.bookEvents, now - 60000, 240);
  // The 15-second continuity window tolerates slower snapshots and brief
  // scheduling jitter without treating a reconnect gap as a continuous flow.
  if (prior && ts - Number(prior.t) >= 0 && ts - Number(prior.t) <= 15000) {
    const bidFlow = bid > prior.bid ? bidSize : bid === prior.bid ? bidSize - prior.bidSize : -prior.bidSize;
    const askFlow = ask < prior.ask ? -askSize : ask === prior.ask ? prior.askSize - askSize : prior.askSize;
    const ofi = bidFlow + askFlow;
    const liquidity = Math.max(1e-12, (prior.bidSize + prior.askSize + bidSize + askSize) / 2);
    next.bookEvents.push({ t: ts, ofi, liquidity });
  }
  next.bookEvents = pruneEvents(next.bookEvents, now - 60000, 240);

  // Sample the 20-level depth at most once every five seconds per market.
  // Store aggregates, not the raw 40 levels, to keep state bounded.
  next.depthEvents = pruneEvents(next.depthEvents, now - 60000, 24);
  if (Array.isArray(snapshot?.depth_bids) && Array.isArray(snapshot?.depth_asks) &&
      now - Number(next.lastDepthSampleAt || 0) >= 5000) {
    const bids = summarizeBookDepth(snapshot.depth_bids, mid, "BID");
    const asks = summarizeBookDepth(snapshot.depth_asks, mid, "ASK");
    next.depthEvents.push({
      t: ts, mid,
      bidUsd10: bids.usd10, askUsd10: asks.usd10,
      bidUsd25: bids.usd25, askUsd25: asks.usd25,
      bidWalls: bids.walls, askWalls: asks.walls,
    });
    next.lastDepthSampleAt = now;
  }
  return next;
}
export function appendTradeFlowEvents(previous = {}, trades, now = Date.now()) {
  const next = { ...(previous || {}) };
  next.tradeEvents = pruneEvents(next.tradeEvents, now - 60000, 500);
  const updates = Array.isArray(trades) ? trades : [trades];
  const seen = new Set((next.tradeEvents || []).map((event) => event.key));
  for (const trade of updates) {
    if (!trade || typeof trade !== "object") continue;
    const price = finite(trade.px), size = finite(trade.sz);
    const ts = finite(trade.time) || now;
    const side = String(trade.side || "").toUpperCase();
    if (!(price > 0 && size > 0) || !["B", "A", "BUY", "SELL"].includes(side)) continue;
    const key = String(trade.tid ?? trade.hash ?? "") + ":" + ts;
    if (seen.has(key)) continue;
    seen.add(key);
    const notional = price * size;
    const signed = side === "B" || side === "BUY" ? notional : -notional;
    next.tradeEvents.push({ t: ts, signed, notional, key });
  }
  next.tradeEvents = pruneEvents(next.tradeEvents, now - 60000, 500);
  next.lastTradeAt = Math.max(Number(next.lastTradeAt) || 0, ...next.tradeEvents.map((event) => Number(event.t) || 0));
  return next;
}

/**
 * Requires sustained agreement across multiple 10-second buckets, book OFI,
 * and signed trade notional. Missing/stale observations remain unavailable.
 */
function relativeDepthChange(first, last) {
  if (!(Number.isFinite(first) && Number.isFinite(last)) || first <= 0) return null;
  return Number(((last / first - 1) * 100).toFixed(2));
}

function summarizeLiquidityMap(record, trades, tradeImbalance, now) {
  const depth = pruneEvents(record?.depthEvents, now - 30000, 12);
  const first = depth[0], last = depth[depth.length - 1];
  const fresh = Boolean(last && now - Number(last.t) <= 15000 && now >= Number(last.t));
  const imbalance = (bid, ask) => bid + ask > 0 ? Number(((bid - ask) / (bid + ask)).toFixed(4)) : null;
  const bidDepthChange10BpsPct = relativeDepthChange(first?.bidUsd10, last?.bidUsd10);
  const askDepthChange10BpsPct = relativeDepthChange(first?.askUsd10, last?.askUsd10);
  const bidDepthChange25BpsPct = relativeDepthChange(first?.bidUsd25, last?.bidUsd25);
  const askDepthChange25BpsPct = relativeDepthChange(first?.askUsd25, last?.askUsd25);
  const midChangePct = first && last && first.mid > 0 ? Number(((last.mid / first.mid - 1) * 100).toFixed(4)) : null;
  const bestWall = (walls) => Array.isArray(walls) && walls.length
    ? walls.slice().sort((a, b) => a.distanceBps - b.distanceBps)[0] : null;
  const bidWall = bestWall(last?.bidWalls);
  const askWall = bestWall(last?.askWalls);
  let absorption = "NONE";
  if (tradeImbalance !== null && midChangePct !== null) {
    if (tradeImbalance <= -0.15 && midChangePct >= -0.03 &&
        bidDepthChange25BpsPct !== null && bidDepthChange25BpsPct >= -20) {
      absorption = "BID_ABSORPTION_CANDIDATE";
    } else if (tradeImbalance >= 0.15 && midChangePct <= 0.03 &&
        askDepthChange25BpsPct !== null && askDepthChange25BpsPct >= -20) {
      absorption = "ASK_ABSORPTION_CANDIDATE";
    }
  }
  return {
    status: !record ? "UNAVAILABLE" : !fresh || depth.length < 2 ? "INSUFFICIENT" : "READY",
    asOf: last?.t || null,
    snapshots30s: depth.length,
    midChangePct,
    bidDepthUsd10Bps: last ? Number(last.bidUsd10.toFixed(2)) : null,
    askDepthUsd10Bps: last ? Number(last.askUsd10.toFixed(2)) : null,
    bidDepthUsd25Bps: last ? Number(last.bidUsd25.toFixed(2)) : null,
    askDepthUsd25Bps: last ? Number(last.askUsd25.toFixed(2)) : null,
    depthImbalance10Bps: last ? imbalance(last.bidUsd10, last.askUsd10) : null,
    depthImbalance25Bps: last ? imbalance(last.bidUsd25, last.askUsd25) : null,
    bidDepthChange10BpsPct,
    askDepthChange10BpsPct,
    bidDepthChange25BpsPct,
    askDepthChange25BpsPct,
    nearestBidWall: bidWall,
    nearestAskWall: askWall,
    absorptionCandidate: absorption,
    methodology: "top 20 aggregated L2 levels per side; notional within 10/25 bps; 5s sampled depth changes; 3x same-side median wall heuristic; 30s window",
    caveat: "Displayed depth changes do not identify whether liquidity was cancelled, filled, or repriced; absorption is a heuristic, not proof.",
  };
}

/**
 * Requires recent agreement between top-quote OFI and signed trade notional.
 * Full-depth liquidity metrics are returned separately as shadow-only context.
 */
export function summarizePersistentOrderFlow(record = null, now = Date.now()) {
  const book = pruneEvents(record?.bookEvents, now - 30000, 240);
  const trades = pruneEvents(record?.tradeEvents, now - 30000, 500);
  const lastBookAt = Number(record?.lastBookAt || 0);
  const stale = !record || !lastBookAt || now - lastBookAt > 15000 || now < lastBookAt;
  const ofi = book.reduce((sum, event) => sum + Number(event.ofi || 0), 0);
  const liquidity = book.reduce((sum, event) => sum + Number(event.liquidity || 0), 0);
  const bookImbalance = liquidity > 0 ? ofi / liquidity : null;
  const signedTrade = trades.reduce((sum, event) => sum + Number(event.signed || 0), 0);
  const totalTrade = trades.reduce((sum, event) => sum + Number(event.notional || 0), 0);
  const tradeImbalance = totalTrade > 0 ? signedTrade / totalTrade : null;
  const bins = [0, 1, 2].map((index) => book.filter((event) => {
    const age = now - Number(event.t);
    return age >= index * 10000 && age < (index + 1) * 10000;
  }));
  const activeBins = bins.filter((items) => items.length > 0);
  const direction = bookImbalance > 0 ? "LONG" : bookImbalance < 0 ? "SHORT" : null;
  const agreeingBins = direction ? activeBins.filter((items) => {
    const total = items.reduce((sum, event) => sum + Number(event.ofi || 0), 0);
    return direction === "LONG" ? total > 0 : total < 0;
  }).length : 0;
  const persistence = activeBins.length ? agreeingBins / activeBins.length : 0;
  const signsAgree = direction && tradeImbalance !== null &&
    (direction === "LONG" ? tradeImbalance > 0 : tradeImbalance < 0);
  // Four book transitions is sufficient for a 30s window when L2 snapshots
  // arrive in bursts; cross-bucket agreement and signed trades remain required.
  const sufficient = book.length >= 4 && trades.length >= 5 && activeBins.length >= 2;
  const persistent = !stale && sufficient && Math.abs(bookImbalance || 0) >= 0.08 &&
    Math.abs(tradeImbalance || 0) >= 0.05 && persistence >= 0.67 && signsAgree;
  const liquidityMap = summarizeLiquidityMap(record, trades, tradeImbalance, now);
  return {
    status: !record ? "UNAVAILABLE" : stale ? "STALE" : !sufficient ? "INSUFFICIENT" : persistent ? "PERSISTENT" : "MIXED",
    direction: persistent ? direction : null,
    asOf: lastBookAt || null,
    bookEvents: book.length,
    tradeCount: trades.length,
    active10sBuckets: activeBins.length,
    bucketAgreement: Number(persistence.toFixed(3)),
    bookImbalance: bookImbalance === null ? null : Number(clamp(bookImbalance, -1, 1).toFixed(4)),
    tradeImbalance: tradeImbalance === null ? null : Number(clamp(tradeImbalance, -1, 1).toFixed(4)),
    liquidityMap,
    methodology: "30s rolling top-quote OFI + signed trade notional; >=4 book events, >=5 trades, >=2 active 10s buckets",
  };
}

