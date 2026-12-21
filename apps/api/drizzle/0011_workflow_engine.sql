-- Approval and workflow engine, slice 1 (ADR-0014): versioned immutable templates, instances,
-- steps and decisions per record class (WSH, GRT, CON), timers, per-organisation work items, the
-- security_invoker read views, and the two SECURITY DEFINER work-item functions.
-- Requires the roles `pm_timer` and `pm_workflow_definer` (infra/docker/postgres/init/01-roles.sql);
-- a real environment provisions them the same way, and makes pm_migrator a member of
-- pm_workflow_definer. Function ownership is handed over below with a temporary CREATE grant.
-- Also adds `record_party_grant` and `contract_party`, read-only for the runtime role. They are
-- PROVISIONAL: the party catalogue slice owns them and replaces these definitions.
-- Numbered 0011, after 0010 on main; the leader renumbers it at merge if another migration lands first
-- (rename this file, re-chain the journal entry and the snapshot prevId). Self-contained.
-- Rollback/restore: the tables are new. Before the first instance exists, dropping the views, the
-- two functions and the tables in reverse dependency order undoes it. After instances exist, restore
-- the pre-migration backup instead: decisions are append-only audit evidence.

CREATE TABLE "con_work_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"instance_class" text NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contract_id" uuid NOT NULL,
	CONSTRAINT "con_work_item_step_user_uq" UNIQUE("tenant_id","step_id","owner_user_id"),
	CONSTRAINT "con_work_item_status_valid" CHECK ("con_work_item"."status" in ('open', 'closed', 'cancelled')),
	CONSTRAINT "con_work_item_closed_has_time" CHECK (("con_work_item"."status" = 'open') = ("con_work_item"."closed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "con_work_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "con_workflow_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"cycle" integer NOT NULL,
	"actor_id" uuid,
	"outcome" text NOT NULL,
	"has_text" boolean DEFAULT false NOT NULL,
	"signature_event_id" uuid,
	"decided_at" timestamp with time zone NOT NULL,
	"contract_id" uuid NOT NULL,
	CONSTRAINT "con_workflow_decision_outcome_valid" CHECK ("con_workflow_decision"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "con_workflow_decision_system_iff_deemed" CHECK (("con_workflow_decision"."actor_id" is null) = ("con_workflow_decision"."outcome" = 'deemed_accepted')),
	CONSTRAINT "con_workflow_decision_cycle_positive" CHECK ("con_workflow_decision"."cycle" >= 1)
);
--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "con_workflow_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" integer NOT NULL,
	"cycle" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"close_outcome" text,
	"decisive_outcome" text,
	"closed_by" text,
	"close_reason_code" text,
	"submitter_id" uuid NOT NULL,
	"submitter_organisation_id" uuid NOT NULL,
	"facts_public" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extra_constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deemed_provision" boolean DEFAULT false NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"previous_instance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contract_id" uuid NOT NULL,
	"facts_commercial" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "con_workflow_instance_scope_uq" UNIQUE("tenant_id","id","contract_id"),
	CONSTRAINT "con_workflow_instance_chain_uq" UNIQUE("tenant_id","project_id","record_type","record_id","id"),
	CONSTRAINT "con_workflow_instance_status_valid" CHECK ("con_workflow_instance"."status" in ('open', 'awaiting_resubmission', 'closed')),
	CONSTRAINT "con_workflow_instance_close_outcome_valid" CHECK ("con_workflow_instance"."close_outcome" is null or "con_workflow_instance"."close_outcome" in ('approved', 'approved_with_comments', 'noted', 'deemed_accepted', 'withdrawn')),
	CONSTRAINT "con_workflow_instance_closed_has_outcome" CHECK (("con_workflow_instance"."status" = 'closed') = ("con_workflow_instance"."close_outcome" is not null)),
	CONSTRAINT "con_workflow_instance_closed_by_valid" CHECK ("con_workflow_instance"."closed_by" is null or "con_workflow_instance"."closed_by" in ('user', 'system')),
	CONSTRAINT "con_workflow_instance_close_reason_valid" CHECK ("con_workflow_instance"."close_reason_code" is null or "con_workflow_instance"."close_reason_code" in ('source_cleared', 'reassigned', 'cancelled', 'voided')),
	CONSTRAINT "con_workflow_instance_close_reason_required" CHECK (("con_workflow_instance"."close_reason_code" is not null) = ("con_workflow_instance"."close_outcome" is not distinct from 'withdrawn' and "con_workflow_instance"."closed_by" is not distinct from 'system')),
	CONSTRAINT "con_workflow_instance_cycle_positive" CHECK ("con_workflow_instance"."cycle" >= 1),
	CONSTRAINT "con_workflow_instance_row_version_positive" CHECK ("con_workflow_instance"."row_version" >= 1),
	CONSTRAINT "con_workflow_instance_previous_not_self" CHECK ("con_workflow_instance"."previous_instance_id" <> "con_workflow_instance"."id")
);
--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "con_workflow_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"stage_index" integer NOT NULL,
	"cycle" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opened_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"outcome" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reminders_fired" integer DEFAULT 0 NOT NULL,
	"breach_level" integer DEFAULT 0 NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contract_id" uuid NOT NULL,
	CONSTRAINT "con_workflow_step_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "con_workflow_step_cycle_key_uq" UNIQUE("tenant_id","instance_id","cycle","step_key"),
	CONSTRAINT "con_workflow_step_status_valid" CHECK ("con_workflow_step"."status" in ('pending', 'open', 'decided', 'skipped', 'cancelled', 'unassignable')),
	CONSTRAINT "con_workflow_step_outcome_valid" CHECK ("con_workflow_step"."outcome" is null or "con_workflow_step"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "con_workflow_step_decided_has_outcome" CHECK (("con_workflow_step"."status" = 'decided') = ("con_workflow_step"."outcome" is not null)),
	CONSTRAINT "con_workflow_step_cycle_positive" CHECK ("con_workflow_step"."cycle" >= 1),
	CONSTRAINT "con_workflow_step_counters_valid" CHECK ("con_workflow_step"."reminders_fired" >= 0 and "con_workflow_step"."breach_level" >= 0),
	CONSTRAINT "con_workflow_step_row_version_positive" CHECK ("con_workflow_step"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "con_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "contract_party" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_party_uq" UNIQUE("tenant_id","contract_id","participant_id")
);
--> statement-breakpoint
ALTER TABLE "contract_party" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_workflow_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"cycle" integer NOT NULL,
	"actor_id" uuid,
	"outcome" text NOT NULL,
	"has_text" boolean DEFAULT false NOT NULL,
	"signature_event_id" uuid,
	"decided_at" timestamp with time zone NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	CONSTRAINT "grt_workflow_decision_outcome_valid" CHECK ("grt_workflow_decision"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "grt_workflow_decision_system_iff_deemed" CHECK (("grt_workflow_decision"."actor_id" is null) = ("grt_workflow_decision"."outcome" = 'deemed_accepted')),
	CONSTRAINT "grt_workflow_decision_cycle_positive" CHECK ("grt_workflow_decision"."cycle" >= 1)
);
--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_workflow_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" integer NOT NULL,
	"cycle" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"close_outcome" text,
	"decisive_outcome" text,
	"closed_by" text,
	"close_reason_code" text,
	"submitter_id" uuid NOT NULL,
	"submitter_organisation_id" uuid NOT NULL,
	"facts_public" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extra_constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deemed_provision" boolean DEFAULT false NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"previous_instance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grt_workflow_instance_scope_uq" UNIQUE("tenant_id","id","record_type","record_id"),
	CONSTRAINT "grt_workflow_instance_chain_uq" UNIQUE("tenant_id","project_id","record_type","record_id","id"),
	CONSTRAINT "grt_workflow_instance_status_valid" CHECK ("grt_workflow_instance"."status" in ('open', 'awaiting_resubmission', 'closed')),
	CONSTRAINT "grt_workflow_instance_close_outcome_valid" CHECK ("grt_workflow_instance"."close_outcome" is null or "grt_workflow_instance"."close_outcome" in ('approved', 'approved_with_comments', 'noted', 'deemed_accepted', 'withdrawn')),
	CONSTRAINT "grt_workflow_instance_closed_has_outcome" CHECK (("grt_workflow_instance"."status" = 'closed') = ("grt_workflow_instance"."close_outcome" is not null)),
	CONSTRAINT "grt_workflow_instance_closed_by_valid" CHECK ("grt_workflow_instance"."closed_by" is null or "grt_workflow_instance"."closed_by" in ('user', 'system')),
	CONSTRAINT "grt_workflow_instance_close_reason_valid" CHECK ("grt_workflow_instance"."close_reason_code" is null or "grt_workflow_instance"."close_reason_code" in ('source_cleared', 'reassigned', 'cancelled', 'voided')),
	CONSTRAINT "grt_workflow_instance_close_reason_required" CHECK (("grt_workflow_instance"."close_reason_code" is not null) = ("grt_workflow_instance"."close_outcome" is not distinct from 'withdrawn' and "grt_workflow_instance"."closed_by" is not distinct from 'system')),
	CONSTRAINT "grt_workflow_instance_cycle_positive" CHECK ("grt_workflow_instance"."cycle" >= 1),
	CONSTRAINT "grt_workflow_instance_row_version_positive" CHECK ("grt_workflow_instance"."row_version" >= 1),
	CONSTRAINT "grt_workflow_instance_previous_not_self" CHECK ("grt_workflow_instance"."previous_instance_id" <> "grt_workflow_instance"."id")
);
--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "grt_workflow_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"stage_index" integer NOT NULL,
	"cycle" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opened_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"outcome" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reminders_fired" integer DEFAULT 0 NOT NULL,
	"breach_level" integer DEFAULT 0 NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	CONSTRAINT "grt_workflow_step_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "grt_workflow_step_cycle_key_uq" UNIQUE("tenant_id","instance_id","cycle","step_key"),
	CONSTRAINT "grt_workflow_step_status_valid" CHECK ("grt_workflow_step"."status" in ('pending', 'open', 'decided', 'skipped', 'cancelled', 'unassignable')),
	CONSTRAINT "grt_workflow_step_outcome_valid" CHECK ("grt_workflow_step"."outcome" is null or "grt_workflow_step"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "grt_workflow_step_decided_has_outcome" CHECK (("grt_workflow_step"."status" = 'decided') = ("grt_workflow_step"."outcome" is not null)),
	CONSTRAINT "grt_workflow_step_cycle_positive" CHECK ("grt_workflow_step"."cycle" >= 1),
	CONSTRAINT "grt_workflow_step_counters_valid" CHECK ("grt_workflow_step"."reminders_fired" >= 0 and "grt_workflow_step"."breach_level" >= 0),
	CONSTRAINT "grt_workflow_step_row_version_positive" CHECK ("grt_workflow_step"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "record_party_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"party_org_id" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_party_grant_uq" UNIQUE("tenant_id","record_type","record_id","party_org_id")
);
--> statement-breakpoint
ALTER TABLE "record_party_grant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "work_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_org_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"instance_class" text NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_item_step_user_uq" UNIQUE("tenant_id","step_id","owner_user_id"),
	CONSTRAINT "work_item_status_valid" CHECK ("work_item"."status" in ('open', 'closed', 'cancelled')),
	CONSTRAINT "work_item_closed_has_time" CHECK (("work_item"."status" = 'open') = ("work_item"."closed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "work_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflow_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"cycle" integer NOT NULL,
	"actor_id" uuid,
	"outcome" text NOT NULL,
	"has_text" boolean DEFAULT false NOT NULL,
	"signature_event_id" uuid,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workflow_decision_outcome_valid" CHECK ("workflow_decision"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "workflow_decision_system_iff_deemed" CHECK (("workflow_decision"."actor_id" is null) = ("workflow_decision"."outcome" = 'deemed_accepted')),
	CONSTRAINT "workflow_decision_cycle_positive" CHECK ("workflow_decision"."cycle" >= 1)
);
--> statement-breakpoint
ALTER TABLE "workflow_decision" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflow_instance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" integer NOT NULL,
	"cycle" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"close_outcome" text,
	"decisive_outcome" text,
	"closed_by" text,
	"close_reason_code" text,
	"submitter_id" uuid NOT NULL,
	"submitter_organisation_id" uuid NOT NULL,
	"facts_public" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extra_constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deemed_provision" boolean DEFAULT false NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"previous_instance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_instance_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_instance_chain_uq" UNIQUE("tenant_id","project_id","record_type","record_id","id"),
	CONSTRAINT "workflow_instance_status_valid" CHECK ("workflow_instance"."status" in ('open', 'awaiting_resubmission', 'closed')),
	CONSTRAINT "workflow_instance_close_outcome_valid" CHECK ("workflow_instance"."close_outcome" is null or "workflow_instance"."close_outcome" in ('approved', 'approved_with_comments', 'noted', 'deemed_accepted', 'withdrawn')),
	CONSTRAINT "workflow_instance_closed_has_outcome" CHECK (("workflow_instance"."status" = 'closed') = ("workflow_instance"."close_outcome" is not null)),
	CONSTRAINT "workflow_instance_closed_by_valid" CHECK ("workflow_instance"."closed_by" is null or "workflow_instance"."closed_by" in ('user', 'system')),
	CONSTRAINT "workflow_instance_close_reason_valid" CHECK ("workflow_instance"."close_reason_code" is null or "workflow_instance"."close_reason_code" in ('source_cleared', 'reassigned', 'cancelled', 'voided')),
	CONSTRAINT "workflow_instance_close_reason_required" CHECK (("workflow_instance"."close_reason_code" is not null) = ("workflow_instance"."close_outcome" is not distinct from 'withdrawn' and "workflow_instance"."closed_by" is not distinct from 'system')),
	CONSTRAINT "workflow_instance_cycle_positive" CHECK ("workflow_instance"."cycle" >= 1),
	CONSTRAINT "workflow_instance_row_version_positive" CHECK ("workflow_instance"."row_version" >= 1),
	CONSTRAINT "workflow_instance_previous_not_self" CHECK ("workflow_instance"."previous_instance_id" <> "workflow_instance"."id")
);
--> statement-breakpoint
ALTER TABLE "workflow_instance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflow_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"stage_index" integer NOT NULL,
	"cycle" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opened_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"outcome" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reminders_fired" integer DEFAULT 0 NOT NULL,
	"breach_level" integer DEFAULT 0 NOT NULL,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_step_scope_uq" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_step_cycle_key_uq" UNIQUE("tenant_id","instance_id","cycle","step_key"),
	CONSTRAINT "workflow_step_status_valid" CHECK ("workflow_step"."status" in ('pending', 'open', 'decided', 'skipped', 'cancelled', 'unassignable')),
	CONSTRAINT "workflow_step_outcome_valid" CHECK ("workflow_step"."outcome" is null or "workflow_step"."outcome" in ('approved', 'approved_with_comments', 'revise_and_resubmit', 'rejected', 'for_information', 'deemed_accepted')),
	CONSTRAINT "workflow_step_decided_has_outcome" CHECK (("workflow_step"."status" = 'decided') = ("workflow_step"."outcome" is not null)),
	CONSTRAINT "workflow_step_cycle_positive" CHECK ("workflow_step"."cycle" >= 1),
	CONSTRAINT "workflow_step_counters_valid" CHECK ("workflow_step"."reminders_fired" >= 0 and "workflow_step"."breach_level" >= 0),
	CONSTRAINT "workflow_step_row_version_positive" CHECK ("workflow_step"."row_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "workflow_step" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflow_template_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"definition_hash" text NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_template_version_key_uq" UNIQUE("tenant_id","template_key","version"),
	CONSTRAINT "workflow_template_version_version_positive" CHECK ("workflow_template_version"."version" >= 1),
	CONSTRAINT "workflow_template_version_hash_valid" CHECK ("workflow_template_version"."definition_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "workflow_template_version_key_valid" CHECK ("workflow_template_version"."template_key" ~ '^[a-z0-9][a-z0-9._-]{0,63}$')
);
--> statement-breakpoint
ALTER TABLE "workflow_template_version" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflow_timer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"instance_class" text NOT NULL,
	"instance_id" uuid NOT NULL,
	"step_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"fire_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"party_org_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"fired_at" timestamp with time zone,
	"row_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_timer_step_kind_level_uq" UNIQUE("tenant_id","step_id","kind","level"),
	CONSTRAINT "workflow_timer_class_valid" CHECK ("workflow_timer"."instance_class" in ('wsh', 'grt', 'con')),
	CONSTRAINT "workflow_timer_kind_valid" CHECK ("workflow_timer"."kind" in ('reminder', 'breach', 'escalation', 'deemed')),
	CONSTRAINT "workflow_timer_status_valid" CHECK ("workflow_timer"."status" in ('pending', 'fired', 'cancelled')),
	CONSTRAINT "workflow_timer_level_valid" CHECK ("workflow_timer"."level" >= 0)
);
--> statement-breakpoint
ALTER TABLE "workflow_timer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_work_item" ADD CONSTRAINT "con_work_item_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_work_item" ADD CONSTRAINT "con_work_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD CONSTRAINT "con_workflow_decision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ADD CONSTRAINT "con_workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id") REFERENCES "public"."con_workflow_step"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_template_fk" FOREIGN KEY ("tenant_id","template_key","template_version") REFERENCES "public"."workflow_template_version"("tenant_id","template_key","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" ADD CONSTRAINT "con_workflow_instance_previous_fk" FOREIGN KEY ("tenant_id","project_id","record_type","record_id","previous_instance_id") REFERENCES "public"."con_workflow_instance"("tenant_id","project_id","record_type","record_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD CONSTRAINT "con_workflow_step_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "con_workflow_step" ADD CONSTRAINT "con_workflow_step_instance_fk" FOREIGN KEY ("tenant_id","instance_id","contract_id") REFERENCES "public"."con_workflow_instance"("tenant_id","id","contract_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_party" ADD CONSTRAINT "contract_party_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD CONSTRAINT "grt_workflow_decision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ADD CONSTRAINT "grt_workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id") REFERENCES "public"."grt_workflow_step"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_template_fk" FOREIGN KEY ("tenant_id","template_key","template_version") REFERENCES "public"."workflow_template_version"("tenant_id","template_key","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" ADD CONSTRAINT "grt_workflow_instance_previous_fk" FOREIGN KEY ("tenant_id","project_id","record_type","record_id","previous_instance_id") REFERENCES "public"."grt_workflow_instance"("tenant_id","project_id","record_type","record_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD CONSTRAINT "grt_workflow_step_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" ADD CONSTRAINT "grt_workflow_step_instance_fk" FOREIGN KEY ("tenant_id","instance_id","record_type","record_id") REFERENCES "public"."grt_workflow_instance"("tenant_id","id","record_type","record_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_party_grant" ADD CONSTRAINT "record_party_grant_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_party_grant" ADD CONSTRAINT "record_party_grant_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD CONSTRAINT "workflow_decision_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_decision" ADD CONSTRAINT "workflow_decision_step_fk" FOREIGN KEY ("tenant_id","step_id") REFERENCES "public"."workflow_step"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_template_fk" FOREIGN KEY ("tenant_id","template_key","template_version") REFERENCES "public"."workflow_template_version"("tenant_id","template_key","version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_instance" ADD CONSTRAINT "workflow_instance_previous_fk" FOREIGN KEY ("tenant_id","project_id","record_type","record_id","previous_instance_id") REFERENCES "public"."workflow_instance"("tenant_id","project_id","record_type","record_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_instance_fk" FOREIGN KEY ("tenant_id","instance_id") REFERENCES "public"."workflow_instance"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_template_version" ADD CONSTRAINT "workflow_template_version_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_timer" ADD CONSTRAINT "workflow_timer_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."projects"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "con_work_item_owner_idx" ON "con_work_item" USING btree ("tenant_id","owner_org_id","owner_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "con_workflow_decision_step_uq" ON "con_workflow_decision" USING btree ("tenant_id","step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "con_workflow_decision_signature_uq" ON "con_workflow_decision" USING btree ("tenant_id","signature_event_id") WHERE "con_workflow_decision"."signature_event_id" is not null;--> statement-breakpoint
CREATE INDEX "con_workflow_decision_instance_idx" ON "con_workflow_decision" USING btree ("tenant_id","instance_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "con_workflow_instance_record_open_uq" ON "con_workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "con_workflow_instance"."status" <> 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX "con_workflow_instance_record_first_uq" ON "con_workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "con_workflow_instance"."previous_instance_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "con_workflow_instance_previous_uq" ON "con_workflow_instance" USING btree ("tenant_id","previous_instance_id");--> statement-breakpoint
CREATE INDEX "con_workflow_instance_project_status_idx" ON "con_workflow_instance" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "con_workflow_step_instance_idx" ON "con_workflow_step" USING btree ("tenant_id","instance_id","cycle");--> statement-breakpoint
CREATE INDEX "contract_party_participant_idx" ON "contract_party" USING btree ("tenant_id","participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "grt_workflow_decision_step_uq" ON "grt_workflow_decision" USING btree ("tenant_id","step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "grt_workflow_decision_signature_uq" ON "grt_workflow_decision" USING btree ("tenant_id","signature_event_id") WHERE "grt_workflow_decision"."signature_event_id" is not null;--> statement-breakpoint
CREATE INDEX "grt_workflow_decision_instance_idx" ON "grt_workflow_decision" USING btree ("tenant_id","instance_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "grt_workflow_instance_record_open_uq" ON "grt_workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "grt_workflow_instance"."status" <> 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX "grt_workflow_instance_record_first_uq" ON "grt_workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "grt_workflow_instance"."previous_instance_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "grt_workflow_instance_previous_uq" ON "grt_workflow_instance" USING btree ("tenant_id","previous_instance_id");--> statement-breakpoint
CREATE INDEX "grt_workflow_instance_project_status_idx" ON "grt_workflow_instance" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "grt_workflow_step_instance_idx" ON "grt_workflow_step" USING btree ("tenant_id","instance_id","cycle");--> statement-breakpoint
CREATE INDEX "record_party_grant_org_idx" ON "record_party_grant" USING btree ("tenant_id","party_org_id");--> statement-breakpoint
CREATE INDEX "work_item_owner_idx" ON "work_item" USING btree ("tenant_id","owner_org_id","owner_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_decision_step_uq" ON "workflow_decision" USING btree ("tenant_id","step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_decision_signature_uq" ON "workflow_decision" USING btree ("tenant_id","signature_event_id") WHERE "workflow_decision"."signature_event_id" is not null;--> statement-breakpoint
CREATE INDEX "workflow_decision_instance_idx" ON "workflow_decision" USING btree ("tenant_id","instance_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_instance_record_open_uq" ON "workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "workflow_instance"."status" <> 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_instance_record_first_uq" ON "workflow_instance" USING btree ("tenant_id","record_type","record_id") WHERE "workflow_instance"."previous_instance_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_instance_previous_uq" ON "workflow_instance" USING btree ("tenant_id","previous_instance_id");--> statement-breakpoint
CREATE INDEX "workflow_instance_project_status_idx" ON "workflow_instance" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "workflow_step_instance_idx" ON "workflow_step" USING btree ("tenant_id","instance_id","cycle");--> statement-breakpoint
CREATE INDEX "workflow_template_version_tenant_idx" ON "workflow_template_version" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "workflow_timer_due_idx" ON "workflow_timer" USING btree ("fire_at") WHERE "workflow_timer"."status" = 'pending';--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "con_work_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("con_work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "con_work_item" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("con_work_item"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid and exists (select 1 from contract_party cp where cp.tenant_id = "con_work_item"."tenant_id" and cp.contract_id = "con_work_item"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "definer_scope" ON "con_work_item" AS PERMISSIVE FOR ALL TO "pm_workflow_definer" USING ("con_work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "con_workflow_decision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("con_workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "con_workflow_decision" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_decision"."tenant_id" and cp.contract_id = "con_workflow_decision"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)) WITH CHECK (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_decision"."tenant_id" and cp.contract_id = "con_workflow_decision"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "con_workflow_instance" AS PERMISSIVE FOR ALL TO "pm_app" USING ("con_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "con_workflow_instance" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_instance"."tenant_id" and cp.contract_id = "con_workflow_instance"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)) WITH CHECK (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_instance"."tenant_id" and cp.contract_id = "con_workflow_instance"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "con_workflow_step" AS PERMISSIVE FOR ALL TO "pm_app" USING ("con_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("con_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "con_workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "con_contract_party" ON "con_workflow_step" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_step"."tenant_id" and cp.contract_id = "con_workflow_step"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid)) WITH CHECK (exists (select 1 from contract_party cp where cp.tenant_id = "con_workflow_step"."tenant_id" and cp.contract_id = "con_workflow_step"."contract_id" and cp.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "contract_party" AS PERMISSIVE FOR ALL TO "pm_app" USING ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_read" ON "contract_party" AS PERMISSIVE FOR SELECT TO "pm_workflow_definer" USING ("contract_party"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "contract_party"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_workflow_decision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_workflow_decision" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_decision"."tenant_id" and g.record_type = "grt_workflow_decision"."record_type" and g.record_id = "grt_workflow_decision"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_decision"."tenant_id" and g.record_type = "grt_workflow_decision"."record_type" and g.record_id = "grt_workflow_decision"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_workflow_instance" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_workflow_instance" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_instance"."tenant_id" and g.record_type = "grt_workflow_instance"."record_type" and g.record_id = "grt_workflow_instance"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_instance"."tenant_id" and g.record_type = "grt_workflow_instance"."record_type" and g.record_id = "grt_workflow_instance"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "grt_workflow_step" AS PERMISSIVE FOR ALL TO "pm_app" USING ("grt_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("grt_workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "grt_workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "grt_record_grant" ON "grt_workflow_step" AS RESTRICTIVE FOR ALL TO "pm_app" USING (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_step"."tenant_id" and g.record_type = "grt_workflow_step"."record_type" and g.record_id = "grt_workflow_step"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid)) WITH CHECK (exists (select 1 from record_party_grant g where g.tenant_id = "grt_workflow_step"."tenant_id" and g.record_type = "grt_workflow_step"."record_type" and g.record_id = "grt_workflow_step"."record_id" and g.party_org_id = nullif(current_setting('app.party_org_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "record_party_grant" AS PERMISSIVE FOR ALL TO "pm_app" USING ("record_party_grant"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_party_grant"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("record_party_grant"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "record_party_grant"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "work_item" AS PERMISSIVE FOR ALL TO "pm_app" USING ("work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "prv_owner_org" ON "work_item" AS RESTRICTIVE FOR SELECT TO "pm_app" USING ("work_item"."owner_org_id" = nullif(current_setting('app.party_org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "definer_scope" ON "work_item" AS PERMISSIVE FOR ALL TO "pm_workflow_definer" USING ("work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("work_item"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "work_item"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_decision" AS PERMISSIVE FOR ALL TO "pm_app" USING ("workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("workflow_decision"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_decision"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_instance" AS PERMISSIVE FOR ALL TO "pm_app" USING ("workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("workflow_instance"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_instance"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_step" AS PERMISSIVE FOR ALL TO "pm_app" USING ("workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("workflow_step"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_step"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "workflow_template_version" AS PERMISSIVE FOR ALL TO public USING ("workflow_template_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("workflow_template_version"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_project_scope" ON "workflow_timer" AS PERMISSIVE FOR ALL TO "pm_app" USING ("workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid) WITH CHECK ("workflow_timer"."tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid and "workflow_timer"."project_id" = nullif(current_setting('app.project_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "timer_due_for_tick" ON "workflow_timer" AS PERMISSIVE FOR SELECT TO "pm_timer" USING ("workflow_timer"."status" = 'pending' and "workflow_timer"."fire_at" <= now());

--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------
-- Hand-completed part (the generated DDL above is drizzle-kit output; everything below is not).
-- ---------------------------------------------------------------------------------------------

-- FORCE ROW LEVEL SECURITY: the owner is subject to the policies too, as in 0000_init.
ALTER TABLE "workflow_template_version" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_instance" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_step" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_workflow_decision" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workflow_timer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "con_work_item" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "record_party_grant" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contract_party" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Append-only tables: a published template version and a decision are never edited or removed.
-- ENABLE ALWAYS keeps the trigger firing even when a session sets session_replication_role = replica.
CREATE FUNCTION "workflow_refuse_change"() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "workflow_template_version_append_only" BEFORE UPDATE OR DELETE ON "workflow_template_version" FOR EACH ROW EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "workflow_template_version_no_truncate" BEFORE TRUNCATE ON "workflow_template_version" FOR EACH STATEMENT EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "workflow_decision_append_only" BEFORE UPDATE OR DELETE ON "workflow_decision" FOR EACH ROW EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "workflow_decision_no_truncate" BEFORE TRUNCATE ON "workflow_decision" FOR EACH STATEMENT EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "grt_workflow_decision_append_only" BEFORE UPDATE OR DELETE ON "grt_workflow_decision" FOR EACH ROW EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "grt_workflow_decision_no_truncate" BEFORE TRUNCATE ON "grt_workflow_decision" FOR EACH STATEMENT EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "con_workflow_decision_append_only" BEFORE UPDATE OR DELETE ON "con_workflow_decision" FOR EACH ROW EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
CREATE TRIGGER "con_workflow_decision_no_truncate" BEFORE TRUNCATE ON "con_workflow_decision" FOR EACH STATEMENT EXECUTE FUNCTION "workflow_refuse_change"();--> statement-breakpoint
ALTER TABLE "workflow_template_version" ENABLE ALWAYS TRIGGER "workflow_template_version_append_only";--> statement-breakpoint
ALTER TABLE "workflow_template_version" ENABLE ALWAYS TRIGGER "workflow_template_version_no_truncate";--> statement-breakpoint
ALTER TABLE "workflow_decision" ENABLE ALWAYS TRIGGER "workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "workflow_decision" ENABLE ALWAYS TRIGGER "workflow_decision_no_truncate";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ALWAYS TRIGGER "grt_workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "grt_workflow_decision" ENABLE ALWAYS TRIGGER "grt_workflow_decision_no_truncate";--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ENABLE ALWAYS TRIGGER "con_workflow_decision_append_only";--> statement-breakpoint
ALTER TABLE "con_workflow_decision" ENABLE ALWAYS TRIGGER "con_workflow_decision_no_truncate";--> statement-breakpoint

-- Least privilege for the runtime role. No DELETE anywhere; mutable columns are listed one by one,
-- so a code path cannot rewrite an identity, scope or provenance column. Work items are read-only
-- for pm_app: they are opened and closed only through the two functions below.
GRANT SELECT, INSERT ON "workflow_template_version" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "workflow_instance", "grt_workflow_instance", "con_workflow_instance" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("template_version", "cycle", "status", "close_outcome", "decisive_outcome", "closed_by", "close_reason_code", "submitter_id", "submitter_organisation_id", "facts_public", "plan", "extra_constraints", "deemed_provision", "row_version", "updated_at") ON "workflow_instance", "grt_workflow_instance", "con_workflow_instance" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("facts_commercial") ON "con_workflow_instance" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "candidates", "opened_at", "due_at", "outcome", "decided_by", "decided_at", "reminders_fired", "breach_level", "row_version", "updated_at") ON "workflow_step", "grt_workflow_step", "con_workflow_step" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "workflow_decision", "grt_workflow_decision", "con_workflow_decision" TO "pm_app";--> statement-breakpoint
GRANT SELECT, INSERT ON "workflow_timer" TO "pm_app";--> statement-breakpoint
GRANT UPDATE ("status", "fired_at", "row_version") ON "workflow_timer" TO "pm_app";--> statement-breakpoint
GRANT SELECT ON "work_item", "con_work_item", "record_party_grant", "contract_party" TO "pm_app";--> statement-breakpoint

-- The tick role (ADR-0014 D4) reads due timers across tenants through its own policy and nothing else.
GRANT SELECT ON "workflow_timer" TO "pm_timer";--> statement-breakpoint

-- The definer role (R10) reaches only the work-item tables and the contract membership it checks.
GRANT SELECT, INSERT, UPDATE ON "work_item", "con_work_item" TO "pm_workflow_definer";--> statement-breakpoint
GRANT SELECT ON "contract_party" TO "pm_workflow_definer";--> statement-breakpoint

-- Read path across classes (ADR-0014 D9, rule R9): security_invoker views, so the caller's own
-- class policies apply to every branch. A caller sees exactly the rows of the classes it may read.
-- Money never appears here: the commercial facts of a CON instance are not a view column.
CREATE VIEW "workflow_instance_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, NULL::uuid AS contract_id, previous_instance_id, close_reason_code FROM "workflow_instance"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, NULL::uuid, previous_instance_id, close_reason_code FROM "grt_workflow_instance"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, record_type, record_id, template_key, template_version, cycle, status, close_outcome, decisive_outcome, closed_by, submitter_id, submitter_organisation_id, facts_public, plan, extra_constraints, deemed_provision, row_version, created_at, updated_at, contract_id, previous_instance_id, close_reason_code FROM "con_workflow_instance";--> statement-breakpoint
CREATE VIEW "workflow_step_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, NULL::uuid AS contract_id FROM "workflow_step"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, NULL::uuid FROM "grt_workflow_step"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, instance_id, step_key, stage_index, cycle, status, candidates, opened_at, due_at, outcome, decided_by, decided_at, reminders_fired, breach_level, row_version, created_at, updated_at, contract_id FROM "con_workflow_step";--> statement-breakpoint
CREATE VIEW "workflow_decision_all" WITH (security_invoker = true) AS
  SELECT 'wsh'::text AS instance_class, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, NULL::uuid AS contract_id FROM "workflow_decision"
  UNION ALL
  SELECT 'grt'::text, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, NULL::uuid FROM "grt_workflow_decision"
  UNION ALL
  SELECT 'con'::text, id, tenant_id, project_id, instance_id, step_id, step_key, cycle, actor_id, outcome, has_text, signature_event_id, decided_at, contract_id FROM "con_workflow_decision";--> statement-breakpoint
CREATE VIEW "work_item_all" WITH (security_invoker = true) AS
  SELECT id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, status, due_at, closed_at, row_version, created_at, NULL::uuid AS contract_id FROM "work_item"
  UNION ALL
  SELECT id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, status, due_at, closed_at, row_version, created_at, contract_id FROM "con_work_item";--> statement-breakpoint
GRANT SELECT ON "workflow_instance_all", "workflow_step_all", "workflow_decision_all", "work_item_all" TO "pm_app";--> statement-breakpoint

-- Work-item functions (leader ruling R10). A work item is private to the candidate's organisation,
-- so the organisation that decides a step cannot write or update it directly. These two SECURITY
-- DEFINER functions are the only path. Each: is owned by the dedicated NOLOGIN role
-- pm_workflow_definer (whose policies are `TO pm_workflow_definer`), pins its search_path, takes
-- NO tenant or project argument (both come from the transaction's settings, which a caller cannot
-- widen), checks the caller's contract membership for CON rows, and is executable by pm_app only.
CREATE FUNCTION "workflow_work_item_open"(
  p_instance_class text,
  p_instance_id uuid,
  p_step_id uuid,
  p_step_key text,
  p_record_type text,
  p_record_id uuid,
  p_contract_id uuid,
  p_owner_org_id uuid,
  p_owner_user_id uuid,
  p_due_at timestamptz
) RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_id uuid := gen_random_uuid();
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_open needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_instance_class NOT IN ('wsh', 'grt', 'con') THEN
    RAISE EXCEPTION 'unknown instance class %', p_instance_class USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (p_instance_class = 'con') <> (p_contract_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a contract id belongs to CON items and only to them' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_instance_class = 'con' THEN
    IF v_participant IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contract_party cp
       WHERE cp.tenant_id = v_tenant AND cp.contract_id = p_contract_id AND cp.participant_id = v_participant
    ) THEN
      RAISE EXCEPTION 'the caller is not a party to the contract' USING ERRCODE = 'insufficient_privilege';
    END IF;
    INSERT INTO public.con_work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at, contract_id)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at, p_contract_id);
  ELSE
    INSERT INTO public.work_item (id, tenant_id, project_id, owner_org_id, owner_user_id, instance_class, instance_id, step_id, step_key, record_type, record_id, due_at)
    VALUES (v_id, v_tenant, v_project, p_owner_org_id, p_owner_user_id, p_instance_class, p_instance_id, p_step_id, p_step_key, p_record_type, p_record_id, p_due_at);
  END IF;
  RETURN v_id;
END;
$$;--> statement-breakpoint
CREATE FUNCTION "workflow_work_item_close"(p_step_id uuid, p_status text) RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_project uuid := nullif(current_setting('app.project_id', true), '')::uuid;
  v_participant uuid := nullif(current_setting('app.participant_id', true), '')::uuid;
  v_plain integer;
  v_con integer;
BEGIN
  IF v_tenant IS NULL OR v_project IS NULL THEN
    RAISE EXCEPTION 'workflow_work_item_close needs a bound tenant and project' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'a work item closes as closed or cancelled, not %', p_status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.work_item
     SET status = p_status, closed_at = now(), row_version = row_version + 1
   WHERE tenant_id = v_tenant AND project_id = v_project AND step_id = p_step_id AND status = 'open';
  GET DIAGNOSTICS v_plain = ROW_COUNT;
  UPDATE public.con_work_item w
     SET status = p_status, closed_at = now(), row_version = w.row_version + 1
   WHERE w.tenant_id = v_tenant AND w.project_id = v_project AND w.step_id = p_step_id AND w.status = 'open'
     AND EXISTS (
       SELECT 1 FROM public.contract_party cp
        WHERE cp.tenant_id = w.tenant_id AND cp.contract_id = w.contract_id AND cp.participant_id = v_participant
     );
  GET DIAGNOSTICS v_con = ROW_COUNT;
  RETURN v_plain + v_con;
END;
$$;--> statement-breakpoint
-- Hand ownership to the dedicated role. ALTER FUNCTION ... OWNER TO needs CREATE on the schema for
-- the new owner, so it is granted for this statement and taken straight back.
GRANT CREATE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_work_item_open"(text, uuid, uuid, text, text, uuid, uuid, uuid, uuid, timestamptz) OWNER TO "pm_workflow_definer";--> statement-breakpoint
ALTER FUNCTION "workflow_work_item_close"(uuid, text) OWNER TO "pm_workflow_definer";--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM "pm_workflow_definer";--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO "pm_workflow_definer";--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_work_item_open"(text, uuid, uuid, text, text, uuid, uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION "workflow_work_item_close"(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_work_item_open"(text, uuid, uuid, text, text, uuid, uuid, uuid, uuid, timestamptz) TO "pm_app";--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "workflow_work_item_close"(uuid, text) TO "pm_app";--> statement-breakpoint
-- Closed is terminal (ADR-0014 D3): no statement, by any role, reopens a closed instance. A revision
-- after it is a new instance that names it in previous_instance_id.
CREATE FUNCTION "workflow_instance_closed_is_terminal"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'a closed workflow instance is immutable'
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_closed_terminal';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "workflow_instance_closed_terminal" BEFORE UPDATE ON "workflow_instance"
  FOR EACH ROW WHEN (OLD.status = 'closed') EXECUTE FUNCTION "workflow_instance_closed_is_terminal"();--> statement-breakpoint
CREATE TRIGGER "grt_workflow_instance_closed_terminal" BEFORE UPDATE ON "grt_workflow_instance"
  FOR EACH ROW WHEN (OLD.status = 'closed') EXECUTE FUNCTION "workflow_instance_closed_is_terminal"();--> statement-breakpoint
CREATE TRIGGER "con_workflow_instance_closed_terminal" BEFORE UPDATE ON "con_workflow_instance"
  FOR EACH ROW WHEN (OLD.status = 'closed') EXECUTE FUNCTION "workflow_instance_closed_is_terminal"();--> statement-breakpoint
-- The children of a closed instance are terminal too. FOR SHARE makes a writer that races a close
-- wait for it. The application role is also refused when the parent is missing or hidden from it
-- (fail closed). AFTER, so that a row's own constraints report first; the refusal still rolls back.
CREATE FUNCTION "workflow_child_requires_open_instance"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  parent_table text := TG_ARGV[0];
  parent_status text;
BEGIN
  IF parent_table IS NULL THEN
    parent_table := CASE NEW.instance_class
      WHEN 'wsh' THEN 'workflow_instance'
      WHEN 'grt' THEN 'grt_workflow_instance'
      WHEN 'con' THEN 'con_workflow_instance'
    END;
  END IF;
  EXECUTE format('SELECT status FROM public.%I WHERE tenant_id = $1 AND id = $2 FOR SHARE', parent_table)
    INTO parent_status USING NEW.tenant_id, NEW.instance_id;
  IF parent_status = 'closed' OR (parent_status IS NULL AND current_user = 'pm_app') THEN
    RAISE EXCEPTION 'the workflow instance of this row is closed or not visible'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_parent_open';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "workflow_step_parent_open" AFTER INSERT OR UPDATE ON "workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('workflow_instance');--> statement-breakpoint
CREATE TRIGGER "workflow_decision_parent_open" AFTER INSERT ON "workflow_decision"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('workflow_instance');--> statement-breakpoint
CREATE TRIGGER "grt_workflow_step_parent_open" AFTER INSERT OR UPDATE ON "grt_workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('grt_workflow_instance');--> statement-breakpoint
CREATE TRIGGER "grt_workflow_decision_parent_open" AFTER INSERT ON "grt_workflow_decision"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('grt_workflow_instance');--> statement-breakpoint
CREATE TRIGGER "con_workflow_step_parent_open" AFTER INSERT OR UPDATE ON "con_workflow_step"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('con_workflow_instance');--> statement-breakpoint
CREATE TRIGGER "con_workflow_decision_parent_open" AFTER INSERT ON "con_workflow_decision"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"('con_workflow_instance');--> statement-breakpoint
CREATE TRIGGER "workflow_timer_parent_open" AFTER INSERT OR UPDATE ON "workflow_timer"
  FOR EACH ROW EXECUTE FUNCTION "workflow_child_requires_open_instance"();
