-- signed_at is chosen late in the commit transaction, so the window is measured from the clock and
-- not from now(), which is when the transaction began: a commit that waited for a lock for more
-- than the tolerance was refused.
CREATE OR REPLACE FUNCTION "signature_check_time"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF NEW.signed_at > clock_timestamp() + interval '5 seconds'
		OR NEW.signed_at < clock_timestamp() - interval '5 minutes'
	THEN
		RAISE EXCEPTION 'signature_time_out_of_window: signed_at is not the database time'
			USING ERRCODE = 'restrict_violation', CONSTRAINT = 'signature_time_out_of_window';
	END IF;
	RETURN NEW;
END
$$;
