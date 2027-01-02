ALTER TABLE "baseline_set_items" ADD COLUMN "item_kind" text DEFAULT 'drawing' NOT NULL;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD COLUMN "requirement_system_id" uuid;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD COLUMN "requirement_revision_id" uuid;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ALTER COLUMN "drawing_revision_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ALTER COLUMN "drawing_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_system_uq" UNIQUE("tenant_id","set_id","requirement_system_id");
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_kind_valid" CHECK ("baseline_set_items"."item_kind" in ('drawing', 'requirements'));
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_one_kind" CHECK (("baseline_set_items"."item_kind" = 'drawing') = ("baseline_set_items"."drawing_revision_id" is not null and "baseline_set_items"."drawing_id" is not null)
          and ("baseline_set_items"."item_kind" = 'requirements') = ("baseline_set_items"."requirement_revision_id" is not null and "baseline_set_items"."requirement_system_id" is not null)
          and num_nonnulls("baseline_set_items"."drawing_revision_id", "baseline_set_items"."drawing_id", "baseline_set_items"."requirement_revision_id", "baseline_set_items"."requirement_system_id") = 2);
--> statement-breakpoint
ALTER TABLE "baseline_set_items" ADD CONSTRAINT "baseline_set_items_requirement_fk" FOREIGN KEY ("tenant_id","project_id","requirement_system_id","requirement_revision_id") REFERENCES "public"."requirement_revisions"("tenant_id","project_id","system_id","id") ON DELETE restrict ON UPDATE no action;
