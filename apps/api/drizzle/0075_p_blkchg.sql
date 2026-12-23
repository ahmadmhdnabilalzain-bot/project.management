-- Changing a raised blocker: a cancellation with its reason, and a reassignment to another company
-- with the acting company and cause class that follow from it. Grants only: no row changes.
-- Forward-only. Restore note: revoke the same columns from pm_app.
GRANT UPDATE ("cancel_reason", "blocking_org_id", "proxy_org_id", "cause_class", "cause_authority_kind") ON "blockers" TO "pm_app";
