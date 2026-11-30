-- The diesel price (Rs per litre) with the date it started. Wherever a rate is needed and none was written (litres worked
-- out from an amount, the fuel form's starting rate) the price of THAT DAY is used. Starts with one price that applies
-- to every date until a newer one is added.
CREATE TABLE IF NOT EXISTS "fuel_prices" (
  "id" serial PRIMARY KEY,
  "effective_date" date NOT NULL,
  "diesel_rate" numeric NOT NULL,
  "notes" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "created_by" integer
);
CREATE UNIQUE INDEX IF NOT EXISTS "fuel_prices_date_uq" ON "fuel_prices" ("effective_date");
INSERT INTO "fuel_prices" ("effective_date", "diesel_rate", "notes") VALUES ('2020-01-01', 346, 'Diesel Rs 346 per litre — change it when the price changes') ON CONFLICT ("effective_date") DO NOTHING;
