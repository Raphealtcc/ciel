-- Remove the global two-active-entry cap so distinct CIEL candidates can use
-- the same paper sizing and aggregate stop-risk rules as the paper path.
-- Per-signal idempotency remains enforced by the unique idempotency_key.
DROP TRIGGER IF EXISTS trg_leverup_max_two_active_entries;
