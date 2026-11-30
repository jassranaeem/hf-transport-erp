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
import { loadPrices, priceAt, FALLBACK_DIESEL, refreshDieselPrice, dieselCheckedAgoMs, dieselLastCheck } from "./fuel_price.ts";
import { buildTheftCases } from "./fuel_theft.ts";

const router = Router();
const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const RANK: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };

router.get("/", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const from = day(req.query.from);
    const to = day(req.query.to);
    // the diesel price looks itself up (at most every 6 hours, in the background — never makes this wait)
    if (dieselCheckedAgoMs() > 6 * 3600_000) refreshDieselPrice().then((r) => (r.changed ? syncFuelFromLedgers().then(() => scheduleFuelAudit()) : null)).catch(() => {});
    const synced = req.query.sync === "1" || fuelSyncedAgoMs() > 5 * 60_000 ? await syncFuelFromLedgers() : null;

    const audit = await runIntegrityAudit(
      { ...(from ? { from } : {}), ...(to ? { to: `${to}T23:59:59` } : {}), ...(req.query.raise === "1" ? { raise: "1" } : {}) },
      req.user?.id,
    );
    const fills = new Map<number, any>((audit.fills || []).map((f: any) => [f.transactionId, f]));

    const list = await rowsOf(sql`select f.id, f.transaction_number, to_char(f.transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, f.vehicle_id, v.vehicle_number,
        f.driver_id, d.driver_name, f.trip_id, t.trip_number, f.litres::float as litres, f.rate::float as rate, f.total, f.odometer, f.payment_type, f.invoice_number,
        f.litres_estimated, f.ledger_entry_id, le.ledger_id, le.description as ledger_description, f.notes, f.hand_edited, f.payment_type,
        to_char(f.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at, to_char(f.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as updated_at,
        cu.name as created_by_name, uu.name as updated_by_name, f.updated_by
      from fuel_transactions f
      left join vehicles v on v.id = f.vehicle_id left join drivers d on d.id = f.driver_id left join trips t on t.id = f.trip_id
      left join truck_ledger_entries le on le.id = f.ledger_entry_id
      left join users cu on cu.id = f.created_by left join users uu on uu.id = f.updated_by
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
        ledgerDescription: r.ledger_description || null,
        notes: r.notes || null,
        handEdited: !!r.hand_edited,
        createdAt: r.created_at,
        createdBy: r.created_by_name || (r.ledger_entry_id ? "Picked up from the truck ledger" : null),
        updatedAt: r.updated_by ? r.updated_at : null,
        updatedBy: r.updated_by ? r.updated_by_name || "A user" : null,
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

// ---- the diesel price: the system looks it up itself; this only reports what is in force ----------------
router.get("/prices", requireAuth, async (_req: AuthRequest, res: Response) => {
  try {
    const prices = await loadPrices();
    res.json({ prices: [...prices].reverse(), current: priceAt(prices, Date.now()), lastCheck: dieselLastCheck() });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ---- the whole story of one entry: who made it, who changed what, and when -------------------------------
const FIELD_LABEL: Record<string, string> = {
  litres: "Litres", rate: "Rate per litre", total: "Amount", subtotal: "Amount", vehicleId: "Truck", driverId: "Driver", tripId: "Trip",
  transactionDate: "Date & time", invoiceNumber: "Slip no.", odometer: "Odometer", paymentType: "Paid by", notes: "Notes", isDeleted: "Removed",
};
router.get("/transactions/:id/history", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [row] = await rowsOf(sql`select f.id, f.transaction_number, to_char(f.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at, f.ledger_entry_id, f.created_by, u.name as by_name
      from fuel_transactions f left join users u on u.id = f.created_by where f.id = ${id}`);
    if (!row) return res.status(404).json({ error: "Not found" });
    const logs = await rowsOf(sql`select a.id, a.action, to_char(a.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, a.old_values, a.new_values, u.name as by_name
      from audit_logs a left join users u on u.id = a.performed_by
      where a.table_name = 'fuel_transactions' and a.record_id = ${id} order by a.created_at desc, a.id desc limit 100`);
    // names for ids that changed
    const ids = { driverId: new Set<number>(), vehicleId: new Set<number>(), tripId: new Set<number>() };
    for (const l of logs) for (const side of [l.old_values, l.new_values]) for (const k of Object.keys(ids) as Array<keyof typeof ids>) if (side && side[k] != null) ids[k].add(Number(side[k]));
    const names: Record<string, Map<number, string>> = { driverId: new Map(), vehicleId: new Map(), tripId: new Map() };
    const look = async (k: keyof typeof ids, table: string, col: string) => {
      if (!ids[k].size) return;
      for (const r of await rowsOf(sql`select id, ${sql.raw(col)} as n from ${sql.raw(table)} where id = any(${`{${[...ids[k]].join(",")}}`}::int[])`)) names[k].set(Number(r.id), String(r.n));
    };
    await look("driverId", "drivers", "driver_name");
    await look("vehicleId", "vehicles", "vehicle_number");
    await look("tripId", "trips", "trip_number");

    const show = (k: string, v: any) => {
      if (v == null || v === "") return "—";
      if (k in names) return names[k].get(Number(v)) || `#${v}`;
      if (k === "transactionDate") return String(v).replace("T", " ").slice(0, 16);
      if (k === "isDeleted") return v ? "Yes" : "No";
      return String(v);
    };
    const events = logs.map((l) => {
      const o = l.old_values || {};
      const nw = l.new_values || {};
      const changes: Array<{ field: string; from: string; to: string }> = [];
      if (l.action === "UPDATE") {
        for (const k of Object.keys(FIELD_LABEL)) {
          if (k === "subtotal" && "total" in nw) continue;
          if (k in nw && String(o[k] ?? "") !== String(nw[k] ?? "")) changes.push({ field: FIELD_LABEL[k], from: show(k, o[k]), to: show(k, nw[k]) });
        }
      }
      return { at: l.at, by: l.by_name || "A user", action: l.action === "CREATE" ? "Entered" : l.action === "UPDATE" ? "Changed" : "Removed", changes, reason: nw._reason || null };
    });
    if (!events.some((e) => e.action === "Entered")) {
      events.push({ at: row.created_at, by: row.by_name || (row.ledger_entry_id ? "Picked up from the truck ledger by the system" : "—"), action: "Entered", changes: [], reason: null });
    }
    res.json({ number: row.transaction_number, events });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ---- Theft & Security Alerts: every suspicious fill with its proof ------------------------------------------
router.get("/theft", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const days = Math.min(365, Math.max(7, parseInt(String(req.query.days || "90")) || 90));
    res.json(await buildTheftCases(days));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// the truck's latest trips, for choosing the trip of a fill
router.get("/trips", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const vid = parseInt(String(req.query.vehicleId || ""));
    if (!vid) return res.json([]);
    const list = await rowsOf(sql`select t.id, t.trip_number, to_char(t.departure_time, 'YYYY-MM-DD') as dep, r.origin, r.destination
      from trips t left join routes r on r.id = t.route_id where t.vehicle_id = ${vid} and not t.is_deleted order by t.departure_time desc limit 25`);
    res.json(list.map((t) => ({ id: Number(t.id), number: t.trip_number, date: t.dep, route: [t.origin, t.destination].filter(Boolean).join(" → ") })));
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
