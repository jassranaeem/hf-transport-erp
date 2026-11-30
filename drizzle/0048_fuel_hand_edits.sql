-- Fuel entries can be corrected or removed by hand. A fuel entry that was picked up from a truck ledger row is normally
-- kept in step with that row; once a person has edited it (hand_edited) or removed it (hand_removed) the pick-up leaves it alone.
ALTER TABLE "fuel_transactions" ADD COLUMN IF NOT EXISTS "hand_edited" boolean DEFAULT false NOT NULL;
ALTER TABLE "fuel_transactions" ADD COLUMN IF NOT EXISTS "hand_removed" boolean DEFAULT false NOT NULL;
ALTER TABLE "fuel_transactions" ADD COLUMN IF NOT EXISTS "notes" text;
UPDATE "fuel_prices" SET "notes" = 'Starting price (the system keeps it up to date by itself)' WHERE "effective_date" = '2020-01-01' AND "notes" LIKE 'Diesel Rs 346%';
