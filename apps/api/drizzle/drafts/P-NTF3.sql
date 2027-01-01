-- P-NTF3 (ADR-0015 slices 7 and 8): the delivery of a notification by mail, and the one question
-- the sender asks about a person: who the identity provider knows them as. No address is stored.
-- Rollback: DROP FUNCTION "notification_mail_subject"(uuid, text); DROP POLICY
-- "notification_definer_read" ON "identity"; REVOKE SELECT ON "identity", "users" FROM
-- "pm_notification_definer"; DROP TABLE "notification_delivery".
CREATE TABLE "notification_delivery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"expired_leases" integer DEFAULT 0 NOT NULL,
	"failure_code" text,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid,
	"owner_org_id" uuid NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"class" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"suppress_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "notification_delivery_status_valid" CHECK ("status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "notification_delivery_once" UNIQUE ("tenant_id", "recipient_user_id", "event_id"),
	CONSTRAINT "notification_delivery_recipient_fk" FOREIGN KEY ("tenant_id", "recipient_user_id") REFERENCES "users" ("tenant_id", "id") ON DELETE cascade
);--> statement-breakpoint
ALTER TABLE "notification_delivery" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notification_delivery" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notification_delivery" AS PERMISSIVE FOR ALL TO public USING ("notification_delivery"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("notification_delivery"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "notification_delivery" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "lease_token", "lease_until", "expired_leases", "failure_code", "suppress_reason", "sent_at") ON "notification_delivery" TO "pm_app";--> statement-breakpoint
GRANT SELECT ("id", "tenant_id", "identity_id", "deleted_at") ON "users" TO "pm_notification_definer";--> statement-breakpoint
GRANT SELECT ("identity_id", "issuer", "subject") ON "identity" TO "pm_notification_definer";--> statement-breakpoint
CREATE POLICY "notification_definer_read" ON "identity" AS PERMISSIVE FOR SELECT TO "pm_notification_definer" USING (true);--> statement-breakpoint
CREATE FUNCTION "notification_mail_subject"(p_user_id uuid, p_issuer text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
	SELECT i.subject
	  FROM public.users u
	  JOIN public.identity i ON i.identity_id = u.identity_id
	 WHERE u.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
	   AND u.id = p_user_id
	   AND u.deleted_at IS NULL
	   AND i.issuer = p_issuer
	   -- For the worker only: a request, which has a person, learns nothing.
	   AND nullif(current_setting('app.principal_keys', true), '') IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "notification_mail_subject"(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO "pm_notification_definer";--> statement-breakpoint
ALTER FUNCTION "notification_mail_subject"(uuid, text) OWNER TO "pm_notification_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_notification_definer";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "notification_mail_subject"(uuid, text) TO "pm_app";
