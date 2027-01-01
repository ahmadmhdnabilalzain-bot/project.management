ALTER TABLE "closeout_item_round" ADD COLUMN "review_instance_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "closeout_item_round" ADD COLUMN "review_cycle" integer NOT NULL;--> statement-breakpoint
-- An accepted item only ever becomes reopened, with nothing else changed on it.
CREATE FUNCTION "closeout_item_keep_accepted"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'reopened'
     OR (to_jsonb(NEW) - 'status' - 'updated_by' - 'updated_at' - 'row_version')
        <> (to_jsonb(OLD) - 'status' - 'updated_by' - 'updated_at' - 'row_version') THEN
    RAISE EXCEPTION 'an accepted close-out item is only reopened' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "closeout_item_keep_accepted" BEFORE UPDATE ON "closeout_item"
FOR EACH ROW WHEN (OLD.status = 'accepted') EXECUTE FUNCTION "closeout_item_keep_accepted"();--> statement-breakpoint
-- A decided round is history.
CREATE FUNCTION "closeout_item_round_keep_decision"() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'a decided close-out round is not changed' USING ERRCODE = 'check_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER "closeout_item_round_keep_decision" BEFORE UPDATE ON "closeout_item_round"
FOR EACH ROW WHEN (OLD.outcome <> 'pending') EXECUTE FUNCTION "closeout_item_round_keep_decision"();
