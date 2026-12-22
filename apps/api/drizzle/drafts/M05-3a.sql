-- M05-3a: the responsibility matrix (design docs/design/responsibility-matrix.md). Additive: one
-- new table. Rollback: revert the code and leave the table, or DROP TABLE "responsibility_rows"
-- while it holds nothing that must be kept.
CREATE TABLE "responsibility_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"trade_id" uuid,
	"wbs_node_id" uuid,
	"lbs_node_id" uuid,
	"responsible_participant_id" uuid NOT NULL,
	"note" text,
	"status" text DEFAULT 'active' NOT NULL,
	"retired_reason" text,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "responsibility_rows_tenant_project_id_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "responsibility_rows_kind_valid" CHECK ("responsibility_rows"."kind" in ('blocker_holder', 'escalation_contact', 'default_reviewer')),
	CONSTRAINT "responsibility_rows_status_valid" CHECK ("responsibility_rows"."status" in ('active', 'retired')),
	CONSTRAINT "responsibility_rows_one_scope" CHECK (num_nonnulls("responsibility_rows"."trade_id", "responsibility_rows"."wbs_node_id") = 1),
	CONSTRAINT "responsibility_rows_note_length" CHECK (char_length("responsibility_rows"."note") <= 280),
	CONSTRAINT "responsibility_rows_retired_reason" CHECK ("responsibility_rows"."retired_reason" is null or ("responsibility_rows"."status" = 'retired' and char_length("responsibility_rows"."retired_reason") <= 280))
);
--> statement-breakpoint
ALTER TABLE "responsibility_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "responsibility_rows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_trade_fk" FOREIGN KEY ("tenant_id","trade_id") REFERENCES "public"."trade"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_wbs_fk" FOREIGN KEY ("tenant_id","project_id","wbs_node_id") REFERENCES "public"."wbs_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_lbs_fk" FOREIGN KEY ("tenant_id","project_id","lbs_node_id") REFERENCES "public"."location_nodes"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_participant_fk" FOREIGN KEY ("tenant_id","project_id","responsible_participant_id") REFERENCES "public"."participants"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibility_rows" ADD CONSTRAINT "responsibility_rows_updated_by_fk" FOREIGN KEY ("tenant_id","updated_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- One active row for one kind, scope and zone (R-RM-2): the constraint, not the service, settles a race.
CREATE UNIQUE INDEX "responsibility_rows_scope_uq" ON "responsibility_rows" USING btree ("tenant_id","project_id","kind",coalesce("trade_id", "wbs_node_id"),("trade_id" is null),coalesce("lbs_node_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "responsibility_rows"."status" = 'active' and "responsibility_rows"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "responsibility_rows_participant_idx" ON "responsibility_rows" USING btree ("tenant_id","project_id","responsible_participant_id","status");--> statement-breakpoint
CREATE INDEX "responsibility_rows_list_idx" ON "responsibility_rows" USING btree ("tenant_id","project_id","created_at","id");--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "responsibility_rows" AS PERMISSIVE FOR ALL TO "pm_app" USING ("responsibility_rows"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "responsibility_rows"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("responsibility_rows"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "responsibility_rows"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE TRIGGER "responsibility_rows_bump_row_version" BEFORE UPDATE ON "responsibility_rows"
  FOR EACH ROW EXECUTE FUNCTION "bump_row_version"();--> statement-breakpoint
CREATE FUNCTION "responsibility_rows_refuse_delete"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'DELETE on responsibility_rows is not allowed: retire the row'
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "responsibility_rows_no_delete" BEFORE DELETE ON "responsibility_rows"
  FOR EACH ROW EXECUTE FUNCTION "responsibility_rows_refuse_delete"();--> statement-breakpoint
GRANT SELECT, INSERT ON "responsibility_rows" TO "pm_app";--> statement-breakpoint
-- A row's kind, scope and zone never change: a new scope is a new row.
GRANT UPDATE ("responsible_participant_id", "note", "status", "retired_reason", "updated_by", "updated_at", "row_version") ON "responsibility_rows" TO pm_app;
