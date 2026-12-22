-- P-KEYS part 3 (ADR-0019 D5.2): an escrow copy of every person data key, on the key's own row.
-- Rollback: drop the constraint and the two columns. Nothing else reads them.
ALTER TABLE "person_data_key" ADD COLUMN "escrow_key_id" text;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD COLUMN "escrow_wrapped_key" bytea;--> statement-breakpoint
ALTER TABLE "person_data_key" ADD CONSTRAINT "person_data_key_escrow" CHECK (("person_data_key"."escrow_wrapped_key" is null) = ("person_data_key"."escrow_key_id" is null)
  and ("person_data_key"."destroyed_at" is null or "person_data_key"."escrow_wrapped_key" is null));--> statement-breakpoint
GRANT UPDATE ("escrow_key_id", "escrow_wrapped_key") ON "person_data_key" TO "pm_app";
