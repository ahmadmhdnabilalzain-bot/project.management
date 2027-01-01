-- What is printed on a sheet, confirmed by the person who added the revision. Information only:
-- never a key, never unique, and no part of our numbering or publishing.
ALTER TABLE "drawing_revisions" ADD COLUMN "sheet_number" text;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD COLUMN "sheet_revision" text;--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_sheet_number_length"
  CHECK (char_length("sheet_number") BETWEEN 1 AND 60);--> statement-breakpoint
ALTER TABLE "drawing_revisions" ADD CONSTRAINT "drawing_revisions_sheet_revision_length"
  CHECK (char_length("sheet_revision") BETWEEN 1 AND 20);
