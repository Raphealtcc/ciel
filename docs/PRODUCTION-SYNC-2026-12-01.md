# CIEL2 production sync - 2026-12-01

This directory contains the exact JavaScript module currently deployed to the Cloudflare Worker `ciel2`.

- Cloudflare deployment ID: `b6247883-1adf-424b-9b8b-0d444b1e3066`
- Cloudflare version ID: `08192340-f708-40d9-8eb8-88484f835664`
- Build marker: `ciel2-limitreach-intraday-repeated-level-v2`
- Bundle length: 1700593 bytes
- SHA-256: `5626d77a7cf9ad6081d532d2367d2e7fd5298df76591f039e52feb07a2c638ed`

## Safety state at sync

The D1 control flags were read without modification:
- `ciel:control:live-enabled=false`
- `ciel:control:live-entry-enabled=false`
- `ciel:control:paper-enabled=true`

The active Worker bindings point to the existing isolated D1 and KV namespaces and existing Durable Object namespaces. Secret values were not read or committed. The bundle scan found no embedded Google API keys, bearer tokens, Telegram bot tokens, or standalone 32-byte private-key literals; 64-hex matches inspected at the beginning of the bundle were cryptographic library constants.

## Workflow note

`wrangler.jsonc` now points to `production/ciel2.worker.js`, the exact deployed snapshot. The older `reconstructed/` and `scripts/apply-*.mjs` chain is not a faithful rebuild of this December 1 production bundle. Do not deploy its output over this entrypoint until the source and tests have been reconciled.
