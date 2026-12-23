-- The developer's side and every consultant office read a submittal from the moment it reaches the
-- consultant (ledger L-083). From now on the step that takes it there grants them; this gives the
-- same to the submittals that are there already. Data only: it adds grants and changes no object.
--
-- The tables are FORCE ROW LEVEL SECURITY and their owner has no BYPASSRLS, so FORCE is lifted and
-- put back in this same transaction (as in 0019): the whole migration is one transaction, and
-- ALTER TABLE ... NO FORCE holds an ACCESS EXCLUSIVE lock to its end. Do not split this file.
--
-- A grant that exists is kept, so a company that reviews stays `reviewer`, and running this again
-- adds nothing. No audit entry: the chain is written by the application alone.
-- Rollback: the rows are `copy` grants of record types `submittal` and `submittal_revision`, which
-- nothing else writes.
ALTER TABLE "record_party_grant" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittals" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "record_party_grant"
  ("tenant_id", "project_id", "record_type", "record_id", "org_id", "grant_role", "granted_by_org_id")
SELECT DISTINCT r.tenant_id, r.project_id, record.record_type, record.record_id,
  p.organisation_id, 'copy', r.owner_org_id
FROM submittals s
JOIN submittal_revisions r ON r.tenant_id = s.tenant_id AND r.submittal_id = s.id
CROSS JOIN LATERAL (VALUES ('submittal', s.id), ('submittal_revision', r.id))
  AS record(record_type, record_id)
JOIN participants p ON p.tenant_id = r.tenant_id AND p.project_id = r.project_id
WHERE s.deleted_at IS NULL
  -- The kinds without prices.
  AND s.kind IN ('mas', 'shop_drawing')
  AND r.state NOT IN ('draft', 'discarded')
  -- It reached the consultant: a step other than the contractor's own check opened.
  AND EXISTS (
    SELECT 1 FROM submittal_review_steps step
    WHERE step.tenant_id = r.tenant_id AND step.submittal_revision_id = r.id
      AND step.step_key <> 'contractorCheck'
  )
  AND p.party_class IN ('developer', 'consultant')
  AND p.status = 'active' AND p.access_mode = 'user' AND p.deleted_at IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "participants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_revisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "submittal_review_steps" FORCE ROW LEVEL SECURITY;
