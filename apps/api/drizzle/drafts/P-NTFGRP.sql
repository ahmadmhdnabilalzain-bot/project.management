-- Names the table as changed (RULINGS 11): an index alone does not. Row security is already on.
ALTER TABLE "notification" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE INDEX "notification_group_idx" ON "notification" USING btree ("tenant_id","recipient_user_id","group_key","type_key","seq");
