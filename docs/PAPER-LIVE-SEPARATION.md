# CIEL paper/live separation

## Runtime controls

- `PAPER_TRADING_ENABLED=false` is the default. It prevents new automatic paper entries.
- Existing paper positions remain marked and managed until their normal stop, target, profit-protection or maximum-hold exit. This avoids stale OPEN records and preserves clean outcomes.
- Set `PAPER_TRADING_ENABLED=true` to resume paper entries. No ledger reset is required.
- `/profits` and historical paper records remain available while new entries are paused.

## Separation boundaries

- Paper fills, marks and simulated P&L remain based on Hyperliquid.
- Paper balance, open paper positions and paper margin eligibility must not suppress live candidate discovery.
- Adaptive learning continues to read historical closed paper trades while entries are paused. It uses up to 300 closed trades from the preceding 90 days, requires eight samples before adjusting a strategy, and only changes candidate ranking within a bounded multiplier. It does not set LeverUp margin, leverage or portfolio risk.
- Paper entry sizing, leverage, simulated fills and the paper ledger use only the paper engine’s own local balance and risk calculation. Paper entries do not query LeverUp venue minima, supported leverage tiers, wallets, balances or preflight status.
- Live LeverUp preflight and execution use their own venue snapshot, supported leverage tier, collateral, allocation, margin and live portfolio-risk settings. They do not consume paper balances, paper margins, paper open positions or paper risk budgets.
- When live entry is disabled, LeverUp preflight returns before RPC access, dry-run signing, or per-signal preflight persistence. The paper engine continues independently.

## Price-source boundary

CIEL's technical candidate generation still consumes Hyperliquid candles, order-book and derivatives context. Live LeverUp preflight reads the LeverUp/Pyth oracle and pool/account state; the market-open plan uses that oracle for stop and target calculations and LeverUp handles the actual order. Paper simulation and live execution are separate, but the technical signal feed remains Hyperliquid-derived. A fully LeverUp-only signal feed requires a separate continuous LeverUp/Pyth history collector; one preflight oracle read cannot replace OHLCV history.

## Paper balance above 150 MON

Paper margin sizing is based on `startingBalanceMon`, not merely current equity. The normal per-trade stop-risk limit remains 5% of starting balance. `5M_TREND+1M_PULLBACK+RECLAIM` alone may use up to 7.5% per trade when the USD-equivalent venue minimum would otherwise exceed the 5% cap; the combined open-stop-risk ceiling remains 10% for every strategy. `LIMIT_REACH_RANGE_REVERSAL` and all other strategies retain the original 5% per-trade cap. A rise in equity alone does not change these limits while `startingBalanceMon` remains 100. Adaptive ranking is separately bounded and does not directly increase size.
