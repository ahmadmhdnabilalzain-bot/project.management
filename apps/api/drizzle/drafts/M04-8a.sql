-- M04-8a: the profile version a frozen report was sealed under (design progress-report-formats.md).
-- Every report so far is version 1. Rollback: the release before this one does not read the
-- column, and its inserts get the default.
ALTER TABLE "progress_report" ADD COLUMN "profile_version" integer DEFAULT 1 NOT NULL;
