/**
 * Workshop · گاڑی کا خرچہ — what the trucks cost in the workshop, picked up by itself from the truck ledgers.
 *
 * Nobody types anything here. A truck ledger row of the kind Tyre, Parts bill, Garage, Mobil oil or Battery IS a
 * workshop expense; this lists them all with their truck, adds them up (per kind, per month, per truck, per 1,000 km
 * of GPS distance) and raises the things a person would want to look at: the same bill entered twice, tyres or oil or a
 * battery bought again too soon, an amount far above what that kind usually costs.
 *
 *   GET /api/workshop?from=&to=       the entries with their checks, totals per kind and month
 *   GET /api/workshop/trucks?from=&to= per truck: cost per kind, GPS km, cost per 1,000 km, last oil change and km since
 */
import { Router, Response } from "express";
import { sql } from "drizzle-orm";
import { requireAuth, AuthRequest } from "../src/middleware/auth.ts";
import { db } from "../src/db/index.ts";
import { gpsDistanceKm } from "./gps_distance.ts";

const router = Router();
const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);
const DAY = 86400_000;

export const WORKSHOP_CATS = ["Tyre", "PartsBill", "Garage", "MobilOil", "Battery"] as const;
export const CAT_NAME: Record<string, { en: string; ur: string }> = {
  Tyre: { en: "Tyres", ur: "ٹائر" },
  PartsBill: { en: "Spare parts", ur: "پرزے" },
  Garage: { en: "Garage / labour", ur: "گیراج" },
  MobilOil: { en: "Mobil oil", ur: "موبل آئل" },
  Battery: { en: "Batteries", ur: "بیٹری" },
};
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

interface Entry {
  id: number; ledgerId: number; date: string; category: string; description: string; paid: number; method: string | null;
  key: string; vehicleId: number | null; truck: string; flags: Array<{ code: string; level: "amber" | "info"; text: string; textUr: string }>;
}

async function loadEntries(): Promise<Entry[]> {
  const list = await rowsOf(sql`select e.id, e.ledger_id, to_char(e.entry_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, e.category, e.description, e.paid, e.method, l.registration,
      coalesce(l.vehicle_id, (select v.id from vehicles v where not v.is_deleted
        and regexp_replace(upper(v.vehicle_number), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(l.registration), '[^A-Z0-9]', '', 'g') order by v.id limit 1)) as vehicle_id
    from truck_ledger_entries e join truck_ledgers l on l.id = e.ledger_id
    where e.category = any(${`{${WORKSHOP_CATS.join(",")}}`}::text[]) and e.paid > 0 and not e.is_deleted and not l.is_deleted and e.entry_date is not null
    order by e.entry_date, e.id`);
  const names = new Map<number, string>();
  const vids = [...new Set(list.filter((r) => r.vehicle_id).map((r) => Number(r.vehicle_id)))];
  if (vids.length) for (const v of await rowsOf(sql`select id, vehicle_number from vehicles where id = any(${`{${vids.join(",")}}`}::int[])`)) names.set(Number(v.id), String(v.vehicle_number));
  return list.map((r) => {
    const vid = r.vehicle_id ? Number(r.vehicle_id) : null;
    const truck = (vid && names.get(vid)) || String(r.registration || "—");
    return { id: Number(r.id), ledgerId: Number(r.ledger_id), date: String(r.ts), category: String(r.category), description: String(r.description || ""), paid: Number(r.paid), method: r.method || null, key: vid ? `v${vid}` : `r${truck}`, vehicleId: vid, truck, flags: [] };
  });
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY);

/** What a person would want to look at, written on each entry. Uses every entry of the truck, not only the ones in view. */
function addChecks(all: Entry[]) {
  const byCat = new Map<string, number[]>();
  for (const e of all) byCat.set(e.category, [...(byCat.get(e.category) || []), e.paid]);
  const usual = new Map([...byCat].map(([c, v]) => [c, v.length >= 8 ? median(v) : 0]));

  const groups = new Map<string, Entry[]>();
  for (const e of all) groups.set(`${e.key}|${e.category}`, [...(groups.get(`${e.key}|${e.category}`) || []), e]);
  // a set of tyres or a pair of batteries is often paid in pieces over a few days, so a gap under 3 days is one purchase;
  // tyres are not checked (a truck's tyres are bought in lots, whenever they are needed)
  const AGAIN: Record<string, { days: number; text: (d: number) => string; ur: (d: number) => string }> = {
    MobilOil: { days: 14, text: (d) => `Mobil oil paid for again only ${d} days after the last oil entry of this truck — oil is not changed that often`, ur: (d) => `موبل آئل اس ٹرک کی پچھلی آئل کی اندراج کے صرف ${d} دن بعد دوبارہ ادا کیا گیا — آئل اتنی جلدی نہیں بدلا جاتا` },
    Battery: { days: 60, text: (d) => `A battery paid for again only ${d} days after the last one — a battery should last much longer`, ur: (d) => `بیٹری پچھلی کے صرف ${d} دن بعد دوبارہ ادا کی گئی — بیٹری اس سے بہت زیادہ چلنی چاہیے` },
  };
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const prev = i > 0 ? list[i - 1] : null;
      const dup = list.find((o, j) => j !== i && o.paid === e.paid && Math.abs(daysBetween(o.date, e.date)) <= 3);
      if (dup) e.flags.push({ code: "DUPLICATE", level: "amber", text: `The same amount (PKR ${n0(e.paid)}) for ${CAT_NAME[e.category].en.toLowerCase()} is on this truck twice within 3 days — it may have been entered twice`, textUr: `اسی ٹرک پر ${CAT_NAME[e.category].ur} کی وہی رقم (${n0(e.paid)} روپے) ۳ دن کے اندر دو بار درج ہے — شاید دو بار لکھ دی گئی ہو` });
      else if (prev && AGAIN[e.category]) {
        const d = daysBetween(prev.date, e.date);
        if (d >= 3 && d < AGAIN[e.category].days) e.flags.push({ code: "TOO_SOON", level: "amber", text: AGAIN[e.category].text(d), textUr: AGAIN[e.category].ur(d) });
      }
      const u = usual.get(e.category) || 0;
      if (u > 0 && e.paid > u * 4) e.flags.push({ code: "UNUSUAL_AMOUNT", level: "amber", text: `PKR ${n0(e.paid)} is ${(e.paid / u).toFixed(1)}× what ${CAT_NAME[e.category].en.toLowerCase()} usually cost (PKR ${n0(u)} is the middle value over all trucks)`, textUr: `${n0(e.paid)} روپے ${CAT_NAME[e.category].ur} کے عام خرچے سے ${(e.paid / u).toFixed(1)} گنا ہیں (تمام ٹرکوں کی درمیانی رقم ${n0(u)} روپے ہے)` });
    }
  }
}

router.get("/", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const from = day(req.query.from);
    const to = day(req.query.to);
    const all = await loadEntries();
    addChecks(all);
    const inRange = all.filter((e) => (!from || e.date.slice(0, 10) >= from) && (!to || e.date.slice(0, 10) <= to));

    const cats = WORKSHOP_CATS.map((c) => {
      const r = inRange.filter((e) => e.category === c);
      return { category: c, en: CAT_NAME[c].en, ur: CAT_NAME[c].ur, count: r.length, total: r.reduce((s, e) => s + e.paid, 0) };
    });
    const monthMap = new Map<string, number>();
    for (const e of inRange) monthMap.set(e.date.slice(0, 7), (monthMap.get(e.date.slice(0, 7)) || 0) + e.paid);
    const months = [...monthMap].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, total]) => ({ month, total }));
    const trucks = new Set(inRange.map((e) => e.key));
    const total = inRange.reduce((s, e) => s + e.paid, 0);
    const top = new Map<string, { truck: string; total: number; count: number }>();
    for (const e of inRange) {
      const t = top.get(e.key) || { truck: e.truck, total: 0, count: 0 };
      t.total += e.paid;
      t.count++;
      top.set(e.key, t);
    }
    res.json({
      summary: {
        entries: inRange.length,
        total,
        trucks: trucks.size,
        avgPerTruck: trucks.size ? Math.round(total / trucks.size) : 0,
        flagged: inRange.filter((e) => e.flags.some((f) => f.level === "amber")).length,
        firstDate: all[0]?.date.slice(0, 10) || null,
      },
      cats,
      months,
      topTrucks: [...top.values()].sort((a, b) => b.total - a.total).slice(0, 10),
      rows: inRange.slice().reverse().slice(0, 3000).map((e) => ({ ...e, label: `${CAT_NAME[e.category].en} · ${CAT_NAME[e.category].ur}` })),
      truncated: inRange.length > 3000,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ---- per truck, with the GPS distance (cached for a while: it reads the GPS trail of every truck) ------------------------------
const kmCache = new Map<string, { at: number; km: number | null }>();
async function km(vid: number, from: Date, to: Date) {
  const k = `${vid}|${from.toISOString().slice(0, 10)}|${to.toISOString().slice(0, 10)}`;
  const hit = kmCache.get(k);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.km;
  const v = await gpsDistanceKm(vid, from, to).catch(() => null);
  kmCache.set(k, { at: Date.now(), km: v });
  return v;
}

router.get("/trucks", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const from = day(req.query.from);
    const to = day(req.query.to);
    const all = await loadEntries();
    addChecks(all);
    const inRange = all.filter((e) => (!from || e.date.slice(0, 10) >= from) && (!to || e.date.slice(0, 10) <= to));
    const now = new Date();
    // the GPS window: the chosen dates, but never more than the last year (the trail is heavy)
    const winTo = to ? new Date(`${to}T23:59:59Z`) : now;
    const winFrom = new Date(Math.max(from ? new Date(`${from}T00:00:00Z`).getTime() : 0, winTo.getTime() - 365 * DAY, new Date(all[0]?.date || now).getTime()));

    const groups = new Map<string, Entry[]>();
    for (const e of inRange) groups.set(e.key, [...(groups.get(e.key) || []), e]);
    const trucks: any[] = [];
    for (const [key, list] of groups) {
      const byCat: Record<string, number> = {};
      for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + e.paid;
      const total = list.reduce((s, e) => s + e.paid, 0);
      const vid = list[0].vehicleId;
      const lastOf = (c: string) => all.filter((e) => e.key === key && e.category === c).pop() || null;
      trucks.push({ key, vehicleId: vid, truck: list[0].truck, total, count: list.length, byCat, flagged: list.filter((e) => e.flags.some((f) => f.level === "amber")).length, lastOil: lastOf("MobilOil"), lastTyre: lastOf("Tyre"), lastBattery: lastOf("Battery") });
    }
    // when each truck's GPS trail starts (a "km since the last oil change" can only count from there)
    const firstGps = new Map<number, string>();
    const vids = trucks.filter((t) => t.vehicleId).map((t) => t.vehicleId);
    if (vids.length) for (const r of await rowsOf(sql`select vehicle_id, to_char(min(recorded_at), 'YYYY-MM-DD') d from vehicle_positions where vehicle_id = any(${`{${vids.join(",")}}`}::int[]) group by 1`)) firstGps.set(Number(r.vehicle_id), String(r.d));
    // the GPS distance, a few trucks at a time
    const queue = trucks.filter((t) => t.vehicleId);
    let i = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (i < queue.length) {
        const t = queue[i++];
        t.km = await km(t.vehicleId, winFrom, winTo);
        t.kmSinceOil = t.lastOil ? await km(t.vehicleId, new Date(t.lastOil.date), now) : null;
      }
    }));
    const per1000 = trucks.filter((t) => t.km && t.km >= 500).map((t) => (t.total / t.km) * 1000);
    const mid = median(per1000);
    for (const t of trucks) {
      t.costPer1000km = t.km && t.km >= 500 ? Math.round((t.total / t.km) * 1000) : null;
      t.highVsFleet = !!(t.costPer1000km && mid > 0 && t.costPer1000km > mid * 2);
      const g = t.vehicleId ? firstGps.get(t.vehicleId) : null;
      t.gpsSince = g || null;
      t.kmSinceOilPartial = !!(t.lastOil && g && g > t.lastOil.date.slice(0, 10));
      t.lastOil = t.lastOil ? { date: t.lastOil.date, paid: t.lastOil.paid } : null;
      t.lastTyre = t.lastTyre ? { date: t.lastTyre.date, paid: t.lastTyre.paid } : null;
      t.lastBattery = t.lastBattery ? { date: t.lastBattery.date, paid: t.lastBattery.paid } : null;
    }
    res.json({ gpsFrom: winFrom.toISOString().slice(0, 10), gpsTo: winTo.toISOString().slice(0, 10), fleetCostPer1000km: Math.round(mid), trucks: trucks.sort((a, b) => b.total - a.total) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
