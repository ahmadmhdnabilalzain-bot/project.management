-- M20-4a: the installation's tally of verdicts and the checks switched off. Needs M20-3a.
CREATE TABLE "ai_hint_check_states" (
	"tenant_id" uuid NOT NULL,
	"check_id" text NOT NULL,
	"state" text NOT NULL,
	"reason" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_hint_check_states_pk" PRIMARY KEY("tenant_id","check_id"),
	CONSTRAINT "ai_hint_check_states_state_valid" CHECK ("ai_hint_check_states"."state" in ('on', 'suppressed', 'killed')),
	CONSTRAINT "ai_hint_check_states_reason_valid" CHECK ("ai_hint_check_states"."reason" in ('manual', 'auto_feedback'))
);
--> statement-breakpoint
CREATE TABLE "ai_hint_check_verdicts" (
	"tenant_id" uuid NOT NULL,
	"hint_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"check_id" text NOT NULL,
	"verdict" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_hint_check_verdicts_pk" PRIMARY KEY("tenant_id","hint_id","user_id"),
	CONSTRAINT "ai_hint_check_verdicts_verdict_valid" CHECK ("ai_hint_check_verdicts"."verdict" in ('useful', 'wrong', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "ai_hint_check_states" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_hint_check_states" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_hint_check_states" ADD CONSTRAINT "ai_hint_check_states_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_hint_check_states" AS PERMISSIVE FOR ALL TO public USING ("ai_hint_check_states"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_hint_check_states"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "ai_hint_check_verdicts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_hint_check_verdicts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_hint_check_verdicts" ADD CONSTRAINT "ai_hint_check_verdicts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ai_hint_check_verdicts" AS PERMISSIVE FOR ALL TO public USING ("ai_hint_check_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("ai_hint_check_verdicts"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE INDEX "ai_hint_check_verdicts_window_idx" ON "ai_hint_check_verdicts" USING btree ("tenant_id","check_id","created_at");
--> statement-breakpoint
GRANT SELECT, INSERT ON "ai_hint_check_states", "ai_hint_check_verdicts" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("state", "reason", "changed_at") ON "ai_hint_check_states" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("verdict", "created_at") ON "ai_hint_check_verdicts" TO "pm_app";
