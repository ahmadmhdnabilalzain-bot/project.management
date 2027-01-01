-- M20-1a: a project of the AI hints is on only with its guest terms confirmed (design ai-review-hints 5.2).
ALTER TABLE "ai_project_feature_settings" ADD COLUMN "guest_terms_confirmed_by" uuid;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD COLUMN "guest_terms_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_project_feature_settings" ADD CONSTRAINT "ai_project_feature_settings_hints_need_guest_terms" CHECK (not ("ai_project_feature_settings"."enabled" and "ai_project_feature_settings"."feature" = 'hints') or "ai_project_feature_settings"."guest_terms_confirmed_at" is not null);
