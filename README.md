# CIEL

## Current production sync (2026-12-20)

The authoritative Ciel2 Worker snapshot is stored at `production/ciel2.worker.js` and was read back from the active Cloudflare Worker after deployment. The file in this repository is synced to the deployed module.

- Worker: `ciel2` at `https://ciel2.gatakehanami.workers.dev`
- Production build marker: `paper-research-inversion-thesis-profit-v1`
- Cloudflare deployment: `3a599860-6092-4ad1-bfe9-45d27d60ba4f`
- Worker version: `680`
- Cloudflare version ID: `0e9c593e-7043-4469-91f6-1342398eb059`
- Bundle bytes: `1891406`
- Paper trading: enabled. Live trading: disabled. Kill switch: enabled.
- Paper inversion rules: all paper-entry signals are inverted unless the broad regime is both confirmed and multi-timeframe confirmed as bullish or bearish; in those clear regimes, the original research direction is used. This applies to all paper strategies, including Limit Reach.
- STRUCTURE paper positions take fee-adjusted positive profit once the profit protection threshold is armed unless 1h/4h evidence still supports the position thesis. Unknown or invalid thesis evidence takes the protected profit; original hard stops retain priority.
- Telegram trade cards distinguish inverted paper entries from signals preserved during confirmed broad regimes.
- Runtime secrets are not stored in this repository.

The snapshot above is the current Ciel2 production baseline. The recovery, staging and original `ciel.leno3z4rrrri.workers.dev` notes below are historical context; do not treat their version numbers, bindings, or deployment identifiers as current Ciel2 production state.

Original Ciel Worker (historical reference; not the current Ciel2 deployment):

- Legacy Worker: https://ciel.leno3z4rrrri.workers.dev
- Legacy health endpoint: https://ciel.leno3z4rrrri.workers.dev/health
- Historical bundle SHA-256: `24e6452b4a2854a1e37f864adcb201d588771460eed68bcd100f5cfbafd564b6`
- Historical version: 505. Use the Ciel2 production sync section above for current deployment details.

## Repository branches

- `main`: staging candidate plus the byte-exact recovered production baseline and audit evidence. The recovered production bundle remains immutable.
- `audit/paper-trading-fix`: source branch containing the staging patch, behavioral tests, current source-account audit and account handoff.

The staging candidate targets only the separate `ciel2` Worker and its isolated D1/KV resources. Its primary-account workers.dev hostname is not available in this session. Do not use `ciel2.gatakehanami.workers.dev` or the connected account host as a substitute, and do not deploy it to the source production Worker.

## Layout

- `recovered-src/`: recovered JavaScript module fragments from the deployed bundle. Treat as immutable evidence.
- `cloudflare-export/`: compressed original Worker export, split into chunks.
- `scripts/`: exact bundle reconstruction, isolated staging patch, behavioral tests and REA summary helper.
- `migrations/0000_recovered_live_schema.sql`: recovered live D1 schema; this is not a data backup.
- `docs/`: architecture, runtime snapshot, REA findings, live Cloudflare audit and account handoff.
- `wrangler.jsonc`: isolated `ciel2` staging config using the user-supplied staging D1/KV IDs and SQLite-backed Durable Object migrations. It does not point to source resources.

## Verify

Requires Node.js and npm.

```sh
npm run check
npm run check:paper
```

- `npm run check` reconstructs the exact deployed bundle, verifies its length and SHA-256, and runs Node syntax validation.
- `npm run check:paper` reconstructs the baseline, applies the patch to `reconstructed/patched-worker.js`, syntax-checks that candidate, and runs deterministic paper-entry, P&L, close-lifecycle, profit-protection and Telegram-copy tests.
- The patch never edits `recovered-src/` or `reconstructed/worker.js`.

## Paper trading

The source production baseline currently has a 60 MON paper ledger; staging starts a fresh paper ledger at 100 MON. Paper minimum collateral is denominated in USD-equivalent terms: $0.23 at 100x and $0.43 at 50x. The paper engine converts those floors into MON at each entry using the current Hyperliquid MON/USD mid and rounds upward to avoid underfunding; it does not store fixed MON minimums. Gemini chooses the actual margin inside deterministic limits: no less than the dynamically converted floor and no more than available paper cash. The normal per-trade cap remains 5% of starting balance; only `5M_TREND+1M_PULLBACK+RECLAIM` can use up to 7.5% when its USD-equivalent venue minimum requires it. The combined open stop-risk cap remains 10%; `LIMIT_REACH_RANGE_REVERSAL` is unchanged at 5%. If Gemini sizing is unavailable or the setup is only a fallback, CIEL uses the dynamically converted market minimum. Leverage itself is not chosen by Gemini: it is capped by the verified market maximum, with 100x simulation for 100x markets. 25x/5x/3x markets remain excluded until minimum-hold and collateral behavior are modeled.

The market leverage map is hardcoded, but the current 25-symbol watchlist was checked against LeverUp pair API + Monad Diamond (23 pool markets) or Hyperliquid public metadata (2 markets). The staging map has zero mismatches; BTC/ETH were corrected from 1001x to 100x. The verified global minimum notional is $20. Exact MON collateral still depends on live CR and order-panel rounding. The staging candidate includes a separate xyz:QNT price/book monitor path, but QNT remains monitor-only because it has no verified derivatives context and its 5x tier is unsupported. It is never promoted to an advisor-ready or paper-eligible market by price/book availability alone. The simulator is gross and mark-based; it does not model fees, funding, spread, slippage, gap-through fills, LeverUp collateral ratio, mark/oracle differences or liquidation. Do not interpret its paper P&L as LeverUp execution profitability.

## Staging safety

Do not deploy the template until:
1. The target account has its own D1 database and KV namespace and their IDs replace the placeholders.
2. The target Durable Object namespaces are created with the declared `new_sqlite_classes` migration.
3. The recovered D1 schema is reviewed and applied to the target database.
4. Fresh Gemini/Telegram secrets are configured outside Git. Use a separate Telegram bot for staging so its webhook does not overwrite the live bot's webhook. Set `TELEGRAM_WEBHOOK_URL` only after the primary account staging hostname is known, and set `TELEGRAM_STAGING_BOT_ID` to the separate bot ID.
5. The staging Worker has a separate name and does not receive production traffic.

No LeverUp order credentials are configured. CIEL remains advisory-only; paper trading is automatic and separate from manual START TRACKING.

## Recovery limits

Cloudflare exposed the deployed JavaScript bundle, not the original TypeScript project. Original TypeScript, original source maps, package lock, test suite, and release pipeline were not recovered. The D1 schema is in GitLab, but D1 row data, KV values, Durable Object state and secret plaintext are not. The paper ledger lives inside the feed Durable Object; a read-only aggregate view is now available at `/api/paper`.

See `docs/HANDOFF-2026-11-02.md` before changing the connected Cloudflare account. It records the source account, live Worker, bindings, resource IDs, secret names, current D1 activity and what cannot be cloned.


## Current live coverage and account-switch warning

The primary-account staging hostname is not available in this session, so endpoint observations from the connected Cloudflare account are not accepted as staging validation. The smoke script requires `CIEL_STAGING_BASE_URL` and refuses the connected-account host. The isolated `ciel2` Workers Build is tracked separately through GitLab. QNT is designed as monitor-only until derivatives context and an eligible leverage tier exist.

Do not connect the second Cloudflare account until the account-switch preflight is reviewed. The source secrets and Durable Object paper ledger are not exportable through the available API. The new staging Worker must use new D1/KV/DO resources and a separate Telegram bot.


The staging Worker is `ciel2`; its D1/KV bindings are the confirmed isolated staging resources. Workers Builds must build `main` from the repository root. The build's Wrangler binding summary must show the staging IDs before deployment is allowed. Run `npm run check:paper` to reconstruct, patch and test the candidate before deploying with `npx wrangler deploy --config wrangler.jsonc`.
