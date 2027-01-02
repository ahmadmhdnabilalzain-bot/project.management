-- P-DEVSIGN: the cost of a deviation gets the value that is hashed with it when the owner signs.
-- Rollback: ALTER TABLE "deviation_commercial" DROP COLUMN "signing_salt"; only while no signature
-- of a deviation has been taken, because its evidence names the value.
ALTER TABLE "deviation_commercial" ADD COLUMN "signing_salt" uuid DEFAULT gen_random_uuid() NOT NULL;
