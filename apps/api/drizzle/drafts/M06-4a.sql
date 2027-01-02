-- A company that checks its own action is written as such (M06-4a).
ALTER TABLE "meeting_action_events" ADD COLUMN "self_checked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_action_events" ADD CONSTRAINT "meeting_action_events_self_checked_only_accepted" CHECK (not "meeting_action_events"."self_checked" or "meeting_action_events"."kind" = 'accepted');
