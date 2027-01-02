-- M13-6b follow-up: a notice is not dated in the future, whoever writes the row. The UAE calendar
-- is used: from 20:00 UTC it is already tomorrow there.
-- Rollback: DROP TRIGGER "eot_claims_notice_not_ahead" ON "eot_claims";
--           DROP FUNCTION "public"."eot_claims_notice_not_ahead"();
CREATE FUNCTION "public"."eot_claims_notice_not_ahead"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.notice_served_on > (now() AT TIME ZONE 'Asia/Dubai')::date THEN
    RAISE EXCEPTION 'a notice is not dated in the future' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."eot_claims_notice_not_ahead"() FROM PUBLIC;
--> statement-breakpoint
-- Only when the date is written: a row read years later is not judged again.
CREATE TRIGGER "eot_claims_notice_not_ahead" BEFORE UPDATE OF "notice_served_on" ON "eot_claims"
  FOR EACH ROW EXECUTE FUNCTION "public"."eot_claims_notice_not_ahead"();
