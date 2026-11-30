/**
 * Fuel Log — every fuel entry (picked up from the truck ledgers, Trip Desk, or typed) with its truck, driver, trip,
 * litres, amount, the GPS distance until the next fill, km per litre, and what the audit thinks of it:
 *   red    fuel that the distance cannot justify / implausible / rapid refill …  (High / Critical)
 *   amber  needs a look (Medium)
 *   grey   just a note (Low)
 *
 *   GET  /api/fuel-log?from=&to=&sync=1&raise=1     the list (sync = pick up from the ledgers first; raise = write the red alerts)
 *   POST /api/fuel-log/sync                          pick up from the truck ledgers now and run the audit
 */
import { Router, Response } from "express";
import { sql } from "drizzle-orm";
import { requireAuth, AuthRequest } from "../src/middleware/auth.ts";
import { db } from "../src/db/index.ts";
import { runIntegrityAudit } from "./fuel.ts";
import { syncFuelFromLedgers, fuelSyncedAgoMs, scheduleFuelAudit, auditFrom } from "./fuel_sync.ts";
import { loadPrices, priceAt, FALLBACK_DIESEL } from "./fuel_price.ts";

const router = Router();
const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const RANK: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };

router.get("/", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const from = day(req.query.from);
    const to = day(req.query.to);
    const synced = req.query.sync === "1" || fuelSyncedAgoMs() > 5 * 60_000 ? await syncFuelFromLedgers() : null;

    const audit = await runIntegrityAudit(
      { ...(from ? { from } : {}), ...(to ? { to: `${to}T23:59:59` } : {}), ...(req.query.raise === "1" ? { raise: "1" } : {}) },
      req.user?.id,
    );
    const fills = new Map<number, any>((audit.fills || []).map((f: any) => [f.transactionId, f]));

    const list = await rowsOf(sql`select f.id, f.transaction_number, to_char(f.transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, f.vehicle_id, v.vehicle_number,
        f.driver_id, d.driver_name, f.trip_id, t.trip_number, f.litres::float as litres, f.rate::float as rate, f.total, f.odometer, f.payment_type, f.invoice_number,
        f.litres_estimated, f.ledger_entry_id, le.ledger_id, le.description as ledger_description
      from fuel_transactions f
      left join vehicles v on v.id = f.vehicle_id left join drivers d on d.id = f.driver_id left join trips t on t.id = f.trip_id
      left join truck_ledger_entries le on le.id = f.ledger_entry_id
      where not f.is_deleted ${from ? sql`and f.transaction_date >= ${from}::timestamp` : sql``} ${to ? sql`and f.transaction_date < (${to}::date + 1)::timestamp` : sql``}
      order by f.transaction_date desc, f.id desc limit 3000`);

    const rows = list.map((r) => {
      const a = fills.get(Number(r.id));
      const flags: Array<{ code: string; severity: string; detail: string }> = a?.flags || [];
      const worst = flags.reduce((m, x) => Math.max(m, RANK[x.severity] || 0), 0);
      return {
        id: Number(r.id),
        number: r.transaction_number,
        date: r.ts,
        vehicleId: r.vehicle_id ? Number(r.vehicle_id) : null,
        vehicle: r.vehicle_number || null,
        driverId: r.driver_id ? Number(r.driver_id) : null,
        driver: r.driver_name || null,
        tripId: r.trip_id ? Number(r.trip_id) : null,
        trip: r.trip_number || null,
        litres: Number(r.litres),
        litresEstimated: !!r.litres_estimated,
        rate: Number(r.rate),
        total: Number(r.total),
        odometer: Number(r.odometer) || null,
        payment: r.payment_type,
        slip: r.invoice_number || null,
        source: r.ledger_entry_id ? "truck_ledger" : String(r.transaction_number || "").startsWith("FT-") ? "trip_desk" : "typed",
        ledgerId: r.ledger_id ? Number(r.ledger_id) : null,
        ledgerEntryId: r.ledger_entry_id ? Number(r.ledger_entry_id) : null,
        legKm: a?.legKm ?? null,
        legKmpl: a?.legKmpl ?? null,
        expectedLitres: a?.expectedLitresForLeg ?? null,
        overdrawLitres: a?.overdrawLitresForLeg ?? null,
        flags,
        level: worst >= 3 ? "red" : worst === 2 ? "amber" : worst === 1 ? "info" : "ok",
      };
    });

    const price = priceAt(await loadPrices(), Date.now());
    res.json({
      synced,
      price: { rate: price?.rate ?? FALLBACK_DIESEL, from: price?.date ?? null },
      truncated: list.length >= 3000,
      params: audit.params,
      summary: {
        fills: rows.length,
        litres: Math.round(rows.reduce((s, r) => s + r.litres, 0)),
        spent: rows.reduce((s, r) => s + r.total, 0),
        red: rows.filter((r) => r.level === "red").length,
        amber: rows.filter((r) => r.level === "amber").length,
        estimatedLossLitres: audit.summary?.estimatedFuelLossLitres ?? 0,
        estimatedLossValue: audit.summary?.estimatedFuelLossValue ?? 0,
        alertsRaised: audit.params?.alertsRaised ?? 0,
      },
      rows,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ---- the diesel price (Rs per litre) with the date it started --------------------------------------------
router.get("/prices", requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const prices = await loadPrices();
    res.json({ prices: [...prices].reverse(), current: priceAt(prices, Date.now()) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/prices", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const date = day(req.body?.date);
    const rate = Math.round(Number(String(req.body?.rate ?? "").replace(/[^\d.]/g, "")) * 100) / 100;
    if (!date) return res.status(400).json({ error: "Choose the date this price starts · وہ تاریخ منتخب کریں جب سے یہ ریٹ ہے" });
    if (!(rate >= 50 && rate <= 1500)) return res.status(400).json({ error: "Write the diesel price per litre in rupees (for example 346) · ڈیزل کا ریٹ فی لیٹر لکھیں" });
    await db.execute(sql`insert into fuel_prices (effective_date, diesel_rate, notes, created_by) values (${date}::date, ${String(rate)}, ${String(req.body?.notes || "").slice(0, 200) || null}, ${req.user?.id ?? null})
      on conflict (effective_date) do update set diesel_rate = excluded.diesel_rate, notes = excluded.notes`);
    // fuel whose litres were worked out from the amount follows the new price
    const synced = await syncFuelFromLedgers();
    scheduleFuelAudit();
    res.json({ ok: true, synced });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.delete("/prices/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [n] = await rowsOf(sql`select count(*)::int c from fuel_prices`);
    if (Number(n?.c) <= 1) return res.status(400).json({ error: "Keep at least one price — add the new one instead · کم از کم ایک ریٹ رہنا چاہیے" });
    await db.execute(sql`delete from fuel_prices where id = ${parseInt(req.params.id)}`);
    const synced = await syncFuelFromLedgers();
    scheduleFuelAudit();
    res.json({ ok: true, synced });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/sync", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const synced = await syncFuelFromLedgers();
    const audit = await runIntegrityAudit({ raise: "1", from: auditFrom() }, req.user?.id);
    res.json({ synced, alertsRaised: audit.params?.alertsRaised ?? 0, flagged: audit.summary?.flaggedTransactions ?? 0 });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
