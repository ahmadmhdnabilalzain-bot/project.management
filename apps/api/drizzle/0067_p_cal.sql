-- The Arabic name of a public holiday, beside `label`, the English one. Nullable: rows that exist
-- and the demo seed have none. The table grants of 0017 cover the new column.
-- Rollback: ALTER TABLE "tenant_calendar_holiday" DROP COLUMN "label_ar".
ALTER TABLE "tenant_calendar_holiday" ADD COLUMN "label_ar" text;--> statement-breakpoint
ALTER TABLE "tenant_calendar_holiday" ADD CONSTRAINT "tenant_calendar_holiday_label_ar_length" CHECK ("tenant_calendar_holiday"."label_ar" is null or char_length("tenant_calendar_holiday"."label_ar") between 1 and 120);
