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

// ---- the system looks the price up itself ------------------------------------------------------------------
// Nobody types the diesel price. About once a day the server reads today's High Speed Diesel price (the OGRA-notified
// one, as published by PakWheels) and, when it is different from the one in force, adds it with the date it started.
// If the page cannot be read the last known price simply stays in force — nothing breaks.
const SOURCES: Array<{ name: string; url: string }> = [
  { name: "PakWheels (OGRA notified price)", url: "https://www.pakwheels.com/petroleum-prices-in-pakistan" },
];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "… Prices w.e.f 28-November-2026 … High Speed Diesel PKR 346.0 PKR 346.0 …" or "High Speed Diesel is Rs. 346/Ltr" */
export function parseDieselPage(html: string): { rate: number; date: string | null } | null {
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  let rate: number | null = null;
  const table = text.match(/High Speed Diesel\s+(?:PKR|Rs\.?)\s*([\d,.]+)\s+(?:PKR|Rs\.?)\s*([\d,.]+)/i); // old price, new price
  if (table) rate = parseFloat(table[2].replace(/,/g, ""));
  if (rate == null || !Number.isFinite(rate)) {
    const line = text.match(/High Speed Diesel is Rs\.?\s*([\d,.]+)/i);
    if (line) rate = parseFloat(line[1].replace(/,/g, ""));
  }
  if (rate == null || !Number.isFinite(rate) || rate < 100 || rate > 1000) return null;
  let date: string | null = null;
  const w = text.match(/w\.?e\.?f\.?\s*(\d{1,2})[\s-]+([A-Za-z]+)[\s-]+(\d{4})/i);
  if (w) {
    const mi = MONTHS.indexOf(w[2].toLowerCase());
    if (mi >= 0) date = `${w[3]}-${String(mi + 1).padStart(2, "0")}-${w[1].padStart(2, "0")}`;
  }
  return { rate, date };
}

let lastCheck = 0;
let lastCheckOk: { at: number; source: string; rate: number } | null = null;
export const dieselCheckedAgoMs = () => Date.now() - lastCheck;
export const dieselLastCheck = () => lastCheckOk;

/** Read today's price and record it if it changed. Returns whether a new price was added. Never throws. */
export async function refreshDieselPrice(): Promise<{ changed: boolean; rate: number | null; source: string | null }> {
  lastCheck = Date.now();
  for (const s of SOURCES) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15_000);
      const r = await fetch(s.url, { signal: ac.signal, headers: { "user-agent": "Mozilla/5.0 (compatible; fuel price check)", accept: "text/html" } });
      clearTimeout(timer);
      if (!r.ok) continue;
      const found = parseDieselPage(await r.text());
      if (!found) continue;
      const today = new Date().toISOString().slice(0, 10);
      const date = found.date && found.date <= today ? found.date : today;
      const prices = await loadPrices();
      const inForce = priceAt(prices, today);
      lastCheckOk = { at: Date.now(), source: s.name, rate: found.rate };
      if (inForce && Math.abs(inForce.rate - found.rate) < 0.005) return { changed: false, rate: found.rate, source: s.name };
      await db.execute(sql`insert into fuel_prices (effective_date, diesel_rate, notes) values (${date}::date, ${String(found.rate)}, ${`Auto: ${s.name}`})
        on conflict (effective_date) do update set diesel_rate = excluded.diesel_rate, notes = excluded.notes`);
      return { changed: true, rate: found.rate, source: s.name };
    } catch (e: any) {
      console.warn(`[fuel] diesel price check at ${s.name} failed: ${e?.message || e}`);
    }
  }
  return { changed: false, rate: null, source: null };
}
