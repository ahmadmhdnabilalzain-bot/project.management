-- P-SUBAFTER2: when a submittal was withdrawn, kept on the record that every holder reads. A company
-- that was given only an older revision learns that the submittal is withdrawn, and nothing of the
-- revisions it was never given. Records withdrawn before this column keep their revision's state.
-- Restore: ALTER TABLE "submittals" DROP COLUMN "withdrawn_at";
ALTER TABLE "submittals" ADD COLUMN "withdrawn_at" timestamp with time zone;
