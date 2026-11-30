/**
 * The diesel price (Rs per litre), with the date it started — it changes every fortnight, so it is a small list,
 * not a number in the code. Wherever a rate is needed and nobody wrote one (litres worked out from an amount, the
 * form's starting rate, the value of over-drawn fuel) this is what is used: the price that applied ON THAT DAY.
 * Diesel only — not petrol.
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";

export interface DieselPrice { id: number; date: string; rate: number; notes: string | null }

/** Only if the price list is empty or cannot be read. */
export const FALLBACK_DIESEL = 346;

const dayOf = (t: number | Date | string) => (typeof t === "string" && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : new Date(t).toISOString().slice(0, 10));

/** The price row in force on that day (the latest one that started on or before it; before the first one: the first). */
export function priceAt(prices: Array<{ date: string; rate: number }>, t: number | Date | string): { date: string; rate: number } | null {
  if (!prices.length) return null;
  const d = dayOf(t);
  let hit = prices[0];
  for (const p of prices) if (p.date <= d) hit = p;
  return hit;
}
export const rateAt = (prices: Array<{ date: string; rate: number }>, t: number | Date | string) => priceAt(prices, t)?.rate ?? FALLBACK_DIESEL;

/** "1000 litres" / "150 L" / "200 ltr" / "۱۰۰ لیٹر" → litres, when it reads like one */
export function litresFromText(text: string | null | undefined): number | null {
  const t = String(text || "").replace(/,/g, "");
  const m = t.match(/(\d+(?:\.\d+)?)\s*(?:litres?|liters?|ltrs?|ltr|lit|l)\b/i) || t.match(/(\d+(?:\.\d+)?)\s*لیٹر/);
  const v = m ? parseFloat(m[1]) : NaN;
  return Number.isFinite(v) && v >= 10 && v <= 3000 ? v : null;
}

/**
 * Litres written in the description are believed only when they agree with the money: the price they imply must be
 * within half to double the day's diesel price. "40 L" on a PKR 200,000 row is something else (oil, a part payment…).
 */
export function trustedLitres(parsed: number | null, paid: number, dayRate: number): number | null {
  if (!parsed || !(paid > 0)) return null;
  const implied = paid / parsed;
  return implied >= dayRate * 0.5 && implied <= dayRate * 2 ? parsed : null;
}

export async function loadPrices(): Promise<DieselPrice[]> {
  try {
    const rows = (((await db.execute(sql`select id, to_char(effective_date, 'YYYY-MM-DD') as d, diesel_rate::float as r, notes from fuel_prices order by effective_date asc`)) as any).rows as any[]);
    return rows.map((r) => ({ id: Number(r.id), date: String(r.d), rate: Number(r.r), notes: r.notes || null }));
  } catch {
    return [];
  }
}

export async function currentDieselRate(): Promise<number> {
  return rateAt(await loadPrices(), Date.now());
}
