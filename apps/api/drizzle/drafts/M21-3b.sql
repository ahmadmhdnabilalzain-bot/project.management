-- M21-3b: threads attached to a record (ADR-0020 D2, D3a): a shared thread on a workspace record
-- and each company's internal one. Needs chat_mac_key (M21-2a). Messages and their texts are
-- append only: pm_app holds no UPDATE or DELETE on them.
-- Rollback: drop the eight chat_thread_* tables.
CREATE TABLE "chat_thread_message_prv" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"change_no" bigint NOT NULL,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"sender_user_id" uuid NOT NULL,
	"sender_participant_id" uuid NOT NULL,
	"client_msg_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"client_created_at" timestamp (3) with time zone,
	"mac_key_id" uuid NOT NULL,
	CONSTRAINT "chat_thread_message_prv_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "chat_thread_message_prv_scope_uq" UNIQUE("tenant_id","project_id","owner_org_id","thread_id","id"),
	CONSTRAINT "chat_thread_message_prv_seq_uq" UNIQUE("tenant_id","thread_id","seq")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_message_wsh" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"change_no" bigint NOT NULL,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"sender_user_id" uuid NOT NULL,
	"sender_participant_id" uuid NOT NULL,
	"client_msg_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"client_created_at" timestamp (3) with time zone,
	"mac_key_id" uuid NOT NULL,
	CONSTRAINT "chat_thread_message_wsh_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "chat_thread_message_wsh_scope_uq" UNIQUE("tenant_id","project_id","thread_id","id"),
	CONSTRAINT "chat_thread_message_wsh_seq_uq" UNIQUE("tenant_id","thread_id","seq")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_read_prv" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"last_read_seq" bigint NOT NULL,
	CONSTRAINT "chat_thread_read_prv_pk" PRIMARY KEY("tenant_id","thread_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_read_wsh" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_seq" bigint NOT NULL,
	CONSTRAINT "chat_thread_read_wsh_pk" PRIMARY KEY("tenant_id","thread_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_message_revision_prv" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"rev_no" integer NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"body" text,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "chat_thread_message_revision_prv_pk" PRIMARY KEY("tenant_id","message_id","rev_no"),
	CONSTRAINT "chat_thread_message_revision_prv_chain_uq" UNIQUE("tenant_id","thread_id","chain_no")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_message_revision_wsh" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"rev_no" integer NOT NULL,
	"body" text,
	"chain_no" bigint NOT NULL,
	"chain_mac" text NOT NULL,
	"body_mac" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "chat_thread_message_revision_wsh_pk" PRIMARY KEY("tenant_id","message_id","rev_no"),
	CONSTRAINT "chat_thread_message_revision_wsh_chain_uq" UNIQUE("tenant_id","thread_id","chain_no")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_prv" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"next_seq" bigint DEFAULT 1 NOT NULL,
	"next_chain_no" bigint DEFAULT 1 NOT NULL,
	"next_change_no" bigint DEFAULT 1 NOT NULL,
	"chain_head" text,
	"last_message_at" timestamp (3) with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_thread_prv_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "chat_thread_prv_scope_uq" UNIQUE("tenant_id","project_id","owner_org_id","id"),
	CONSTRAINT "chat_thread_prv_record_uq" UNIQUE("tenant_id","project_id","record_type","record_id","owner_org_id")
);
--> statement-breakpoint
CREATE TABLE "chat_thread_wsh" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"next_seq" bigint DEFAULT 1 NOT NULL,
	"next_chain_no" bigint DEFAULT 1 NOT NULL,
	"next_change_no" bigint DEFAULT 1 NOT NULL,
	"chain_head" text,
	"last_message_at" timestamp (3) with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_thread_wsh_pk" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "chat_thread_wsh_scope_uq" UNIQUE("tenant_id","project_id","id"),
	CONSTRAINT "chat_thread_wsh_record_uq" UNIQUE("tenant_id","project_id","record_type","record_id")
);
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_prv" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_wsh" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ADD CONSTRAINT "chat_thread_message_prv_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ADD CONSTRAINT "chat_thread_message_prv_thread_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","thread_id") REFERENCES "public"."chat_thread_prv"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ADD CONSTRAINT "chat_thread_message_prv_sender_fk" FOREIGN KEY ("tenant_id","sender_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" ADD CONSTRAINT "chat_thread_message_prv_key_fk" FOREIGN KEY ("tenant_id","mac_key_id") REFERENCES "public"."chat_mac_key"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ADD CONSTRAINT "chat_thread_message_wsh_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ADD CONSTRAINT "chat_thread_message_wsh_thread_fk" FOREIGN KEY ("tenant_id","project_id","thread_id") REFERENCES "public"."chat_thread_wsh"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ADD CONSTRAINT "chat_thread_message_wsh_sender_fk" FOREIGN KEY ("tenant_id","sender_user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" ADD CONSTRAINT "chat_thread_message_wsh_key_fk" FOREIGN KEY ("tenant_id","mac_key_id") REFERENCES "public"."chat_mac_key"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_prv" ADD CONSTRAINT "chat_thread_read_prv_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_prv" ADD CONSTRAINT "chat_thread_read_prv_thread_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","thread_id") REFERENCES "public"."chat_thread_prv"("tenant_id","project_id","owner_org_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_wsh" ADD CONSTRAINT "chat_thread_read_wsh_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_wsh" ADD CONSTRAINT "chat_thread_read_wsh_thread_fk" FOREIGN KEY ("tenant_id","project_id","thread_id") REFERENCES "public"."chat_thread_wsh"("tenant_id","project_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_prv" ADD CONSTRAINT "chat_thread_message_revision_prv_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_prv" ADD CONSTRAINT "chat_thread_message_revision_prv_message_fk" FOREIGN KEY ("tenant_id","project_id","owner_org_id","thread_id","message_id") REFERENCES "public"."chat_thread_message_prv"("tenant_id","project_id","owner_org_id","thread_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_wsh" ADD CONSTRAINT "chat_thread_message_revision_wsh_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_wsh" ADD CONSTRAINT "chat_thread_message_revision_wsh_message_fk" FOREIGN KEY ("tenant_id","project_id","thread_id","message_id") REFERENCES "public"."chat_thread_message_wsh"("tenant_id","project_id","thread_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_prv" ADD CONSTRAINT "chat_thread_prv_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_prv" ADD CONSTRAINT "chat_thread_prv_creator_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_wsh" ADD CONSTRAINT "chat_thread_wsh_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "chat_thread_wsh" ADD CONSTRAINT "chat_thread_wsh_creator_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "chat_thread_message_prv_change_idx" ON "chat_thread_message_prv" USING btree ("tenant_id","thread_id","change_no");
--> statement-breakpoint
CREATE INDEX "chat_thread_message_wsh_change_idx" ON "chat_thread_message_wsh" USING btree ("tenant_id","thread_id","change_no");
--> statement-breakpoint
ALTER TABLE "chat_thread_message_prv" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_wsh" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_prv" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_read_wsh" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_prv" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_message_revision_wsh" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_prv" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "chat_thread_wsh" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_message_prv" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_message_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_message_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "chat_thread_message_prv" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_message_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("chat_thread_message_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_writing" ON "chat_thread_message_prv" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_message_prv"."sender_user_id" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_thread_message_prv"."sender_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_message_wsh" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_message_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_message_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_writing" ON "chat_thread_message_wsh" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_message_wsh"."sender_user_id" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_thread_message_wsh"."sender_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_read_prv" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_read_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_read_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_read_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_read_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "chat_thread_read_prv" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_read_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("chat_thread_read_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_read_state" ON "chat_thread_read_prv" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_read_prv"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("chat_thread_read_prv"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid and exists (select 1 from "chat_thread_prv" where "chat_thread_prv"."tenant_id" = "chat_thread_read_prv"."tenant_id" and "chat_thread_prv"."id" = "chat_thread_read_prv"."thread_id"));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_read_wsh" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_read_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_read_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_read_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_read_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_read_state" ON "chat_thread_read_wsh" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_read_wsh"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("chat_thread_read_wsh"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid and exists (select 1 from "chat_thread_wsh" where "chat_thread_wsh"."tenant_id" = "chat_thread_read_wsh"."tenant_id" and "chat_thread_wsh"."id" = "chat_thread_read_wsh"."thread_id"));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_message_revision_prv" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_message_revision_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_revision_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_message_revision_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_revision_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "chat_thread_message_revision_prv" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_message_revision_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("chat_thread_message_revision_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_text" ON "chat_thread_message_revision_prv" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_message_revision_prv"."rev_no" = 0 and exists (select 1 from "chat_thread_message_prv" where "chat_thread_message_prv"."tenant_id" = "chat_thread_message_revision_prv"."tenant_id" and "chat_thread_message_prv"."id" = "chat_thread_message_revision_prv"."message_id" and "chat_thread_message_prv"."sender_user_id" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_thread_message_prv"."sender_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_message_revision_wsh" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_message_revision_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_revision_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_message_revision_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_message_revision_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_text" ON "chat_thread_message_revision_wsh" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_message_revision_wsh"."rev_no" = 0 and exists (select 1 from "chat_thread_message_wsh" where "chat_thread_message_wsh"."tenant_id" = "chat_thread_message_revision_wsh"."tenant_id" and "chat_thread_message_wsh"."id" = "chat_thread_message_revision_wsh"."message_id" and "chat_thread_message_wsh"."sender_user_id" = nullif(current_setting('app.user_id', true), '')::uuid and "chat_thread_message_wsh"."sender_participant_id" = nullif(current_setting('app.participant_id', true), '')::uuid));
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_prv" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_prv"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_prv"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "chat_thread_prv" AS RESTRICTIVE FOR ALL TO "pm_app" USING ("chat_thread_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid) WITH CHECK ("chat_thread_prv"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_opening" ON "chat_thread_prv" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_prv"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "chat_thread_wsh" AS PERMISSIVE FOR ALL TO "pm_app" USING ("chat_thread_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("chat_thread_wsh"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "chat_thread_wsh"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "own_opening" ON "chat_thread_wsh" AS RESTRICTIVE FOR INSERT TO "pm_app" WITH CHECK ("chat_thread_wsh"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_thread_wsh", "chat_thread_message_wsh", "chat_thread_message_revision_wsh", "chat_thread_read_wsh" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("next_seq", "next_chain_no", "next_change_no", "chain_head", "last_message_at") ON "chat_thread_wsh" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("last_read_seq") ON "chat_thread_read_wsh" TO "pm_app";
--> statement-breakpoint
GRANT SELECT, INSERT ON "chat_thread_prv", "chat_thread_message_prv", "chat_thread_message_revision_prv", "chat_thread_read_prv" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("next_seq", "next_chain_no", "next_change_no", "chain_head", "last_message_at") ON "chat_thread_prv" TO "pm_app";
--> statement-breakpoint
GRANT UPDATE ("last_read_seq") ON "chat_thread_read_prv" TO "pm_app";
