-- A fuel entry that was picked up by itself from a Diesel row of the truck ledger: which row, and whether its litres
-- were worked out from the amount (the row did not say how many litres).
ALTER TABLE "fuel_transactions" ADD COLUMN IF NOT EXISTS "ledger_entry_id" integer;
ALTER TABLE "fuel_transactions" ADD COLUMN IF NOT EXISTS "litres_estimated" boolean DEFAULT false NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "fuel_tx_ledger_entry_uq" ON "fuel_transactions" ("ledger_entry_id") WHERE "ledger_entry_id" IS NOT NULL;
