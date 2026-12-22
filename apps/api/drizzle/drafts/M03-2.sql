-- Draft migration M03-2 (the leader renumbers it at merge, RULINGS section 7).
-- Signatures (design sections 5.2, 5.3 and 10): the seal keys of each tenant. Only public halves
-- are stored; private keys stay with the key port. Class TEN.
-- Prerequisite: role `pm_app` and `tenants` exist.
-- Rollback/restore: `DROP TABLE signature_key` (then the guard function with DROP FUNCTION). That
-- loses the public keys, so every seal becomes unverifiable: restore from backup, never recreate.

CREATE TABLE "signature_key" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"epoch" integer NOT NULL,
	"kid" text NOT NULL,
	"alg" text NOT NULL,
	"public_key" text NOT NULL,
	"provider_ref" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	"compromised_at" timestamp with time zone,
	CONSTRAINT "signature_key_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "signature_key_kid_uq" UNIQUE("tenant_id","kid"),
	CONSTRAINT "signature_key_epoch_uq" UNIQUE("tenant_id","purpose","epoch"),
	CONSTRAINT "signature_key_purpose" CHECK ("signature_key"."purpose" = 'signature.seal'),
	CONSTRAINT "signature_key_alg" CHECK ("signature_key"."alg" = 'EdDSA'),
	CONSTRAINT "signature_key_public_key" CHECK ("signature_key"."public_key" ~ '^[A-Za-z0-9_-]{43}$'),
	CONSTRAINT "signature_key_state" CHECK (("signature_key"."status" = 'active' and "signature_key"."retired_at" is null and "signature_key"."compromised_at" is null)
        or ("signature_key"."status" = 'retired' and "signature_key"."retired_at" is not null and "signature_key"."compromised_at" is null)
        or ("signature_key"."status" = 'compromised' and "signature_key"."compromised_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "signature_key" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signature_key" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signature_key" ADD CONSTRAINT "signature_key_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "signature_key_active_uq" ON "signature_key" USING btree ("tenant_id","purpose") WHERE "signature_key"."status" = 'active';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "signature_key" AS PERMISSIVE FOR ALL TO "pm_app" USING ("signature_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("signature_key"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON "signature_key" FROM PUBLIC;--> statement-breakpoint
-- No DELETE, and pm_app may change the life-cycle columns only.
GRANT SELECT, INSERT ON "signature_key" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "retired_at", "compromised_at") ON "signature_key" TO "pm_app";--> statement-breakpoint
-- For every role, the schema owner included: a key is born active, keeps its identity, moves only
-- forward (active, retired, compromised) and is never deleted or truncated. A compromise time may
-- be moved earlier, never later and never cleared. ENABLE ALWAYS keeps the triggers firing under
-- `session_replication_role = replica`.
CREATE FUNCTION "signature_key_guard"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'signature_key rows are kept for ever'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'signature_key_no_delete';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'signature_key rows start active'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'signature_key_born_active';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.purpose, NEW.epoch, NEW.kid, NEW.alg, NEW.public_key, NEW.provider_ref, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.purpose, OLD.epoch, OLD.kid, OLD.alg, OLD.public_key, OLD.provider_ref, OLD.created_at) THEN
    RAISE EXCEPTION 'signature_key identity columns are immutable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'signature_key_identity_immutable';
  END IF;
  IF (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at)
     OR (OLD.status = 'compromised'
         AND (NEW.status <> 'compromised'
              OR NEW.retired_at IS DISTINCT FROM OLD.retired_at
              OR NEW.compromised_at IS NULL
              OR NEW.compromised_at > OLD.compromised_at)) THEN
    RAISE EXCEPTION 'signature_key moves forward only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'signature_key_forward_only';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "signature_key_guard" BEFORE INSERT OR UPDATE OR DELETE ON "signature_key"
  FOR EACH ROW EXECUTE FUNCTION "signature_key_guard"();--> statement-breakpoint
CREATE TRIGGER "signature_key_no_truncate" BEFORE TRUNCATE ON "signature_key"
  FOR EACH STATEMENT EXECUTE FUNCTION "signature_key_guard"();--> statement-breakpoint
ALTER TABLE "signature_key" ENABLE ALWAYS TRIGGER "signature_key_guard";--> statement-breakpoint
ALTER TABLE "signature_key" ENABLE ALWAYS TRIGGER "signature_key_no_truncate";
