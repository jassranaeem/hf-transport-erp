/**
 * Fuel that is picked up by itself.
 *
 * Diesel is written once — in the Truck Ledger (directly, from the Daily Cash Book, or through Trip Desk) with the
 * kind "Diesel". This turns each such row into a fuel entry, so the whole Fuel module works on it without anyone
 * typing it twice:
 *
 *   truck       the ledger's truck
 *   trip        the one the row belongs to (typed through it, or dated inside its days), and so its driver
 *   litres      read from the description ("1000 litres", "150 L") when that agrees with the money; otherwise worked
 *               out from the amount at the diesel price of that day (fuel_prices) and marked as an estimate
 *   GPS         the distance between one fill and the next comes from the truck's GPS trail (see the audit)
 *
 * It writes ONLY the fuel entry — no journal entry (the ledger already posted the expense to the books) and no odometer.
 * Keeps itself in step: a changed row updates its entry, a deleted / no longer Diesel row retires it (and its alerts).
 * After a change it asks for the fuel audit to run (soon, once), which raises the red alerts for suspicious fills.
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { tripSpansForTruck, spanOf, type TripSpan } from "./trip_close.ts";
import { runIntegrityAudit } from "./fuel.ts";
import { loadPrices, rateAt, litresFromText, trustedLitres } from "./fuel_price.ts";

export { litresFromText } from "./fuel_price.ts";

const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);
const DAY = 86400_000;

let lastFull = 0;
export const fuelSyncedAgoMs = () => Date.now() - lastFull;

/** The audit only looks at the last stretch for the alerts (older findings stay in the Fuel Log): cheap enough to run often. */
const auditFrom = () => new Date(Date.now() - 75 * DAY).toISOString().slice(0, 10);

let auditTimer: ReturnType<typeof setTimeout> | null = null;
/** Run the fuel audit (and raise its High / Critical findings as alerts) soon — once, however many rows changed. */
export function scheduleFuelAudit(delayMs = 20_000) {
  if (auditTimer) clearTimeout(auditTimer);
  auditTimer = setTimeout(() => {
    auditTimer = null;
    runIntegrityAudit({ raise: "1", from: auditFrom() }).catch((e) => console.error("[fuel] audit failed", e?.message));
  }, delayMs);
}
export { auditFrom };

export interface FuelSyncResult { created: number; updated: number; removed: number; adopted: number; total: number }

type NewFill = { num: string; vid: number; driverId: number | null; tripId: number | null; ts: string; litres: number; rate: number; paid: number; payment: string; entryId: number; estimated: boolean };

export async function syncFuelFromLedgers(opts: { ledgerId?: number } = {}): Promise<FuelSyncResult> {
  const { ledgerId } = opts;
  const scope = ledgerId ? sql`and e.ledger_id = ${ledgerId}` : sql``;
  const out: FuelSyncResult = { created: 0, updated: 0, removed: 0, adopted: 0, total: 0 };

  const diesel = await rowsOf(sql`select e.id, e.ledger_id, to_char(e.entry_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, e.description, e.paid, e.method, e.derived_trip_id,
      coalesce(l.vehicle_id, (select v.id from vehicles v where not v.is_deleted
        and regexp_replace(upper(v.vehicle_number), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(l.registration), '[^A-Z0-9]', '', 'g') order by v.id limit 1)) as vehicle_id
    from truck_ledger_entries e join truck_ledgers l on l.id = e.ledger_id
    where e.category = 'Diesel' and e.paid > 0 and not e.is_deleted and not l.is_deleted and e.entry_date is not null ${scope}`);
  const mirrored = await rowsOf(sql`select f.id, f.ledger_entry_id, f.vehicle_id, f.trip_id, f.driver_id, f.litres::float as litres, f.total, f.litres_estimated, f.is_deleted, f.payment_type, f.hand_edited, f.hand_removed,
      to_char(f.transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts
    from fuel_transactions f where f.ledger_entry_id is not null
    ${ledgerId ? sql`and f.ledger_entry_id in (select id from truck_ledger_entries where ledger_id = ${ledgerId})` : sql``}`);
  const have = new Map(mirrored.map((m) => [Number(m.ledger_entry_id), m]));
  out.total = diesel.length;

  // a diesel row that is gone (deleted, no longer Diesel, amount cleared) retires its fuel entry — and any alert about it
  const live = new Set(diesel.map((d) => Number(d.id)));
  for (const m of mirrored) {
    if (!m.is_deleted && !m.hand_removed && !live.has(Number(m.ledger_entry_id))) {
      await db.execute(sql`update fuel_transactions set is_deleted = true, deleted_at = now(), updated_at = now() where id = ${Number(m.id)}`);
      await db.execute(sql`update fuel_alerts set resolved = true, resolved_at = now() where transaction_id = ${Number(m.id)} and not resolved`);
      out.removed++;
    }
  }
  if (!ledgerId) lastFull = Date.now();
  const withTruck = diesel.filter((d) => d.vehicle_id);
  if (!withTruck.length) return out;

  const vehicleIds = [...new Set(withTruck.map((d) => Number(d.vehicle_id)))];
  const arr = `{${vehicleIds.join(",")}}`;
  const plates = new Map((await rowsOf(sql`select id, vehicle_number from vehicles where id = any(${arr}::int[])`)).map((v) => [Number(v.id), String(v.vehicle_number)]));
  const spans = new Map<number, TripSpan[]>();
  for (const vid of vehicleIds) spans.set(vid, await tripSpansForTruck(vid, plates.get(vid) || null).catch(() => []));
  const assigned = new Map((await rowsOf(sql`select distinct on (assigned_vehicle_id) assigned_vehicle_id as vid, id from drivers
      where assigned_vehicle_id = any(${arr}::int[]) and not is_deleted and status <> 'Terminated' order by assigned_vehicle_id, id desc`)).map((r) => [Number(r.vid), Number(r.id)]));
  const tripDriver = new Map((await rowsOf(sql`select id, driver_id from trips where vehicle_id = any(${arr}::int[]) and not is_deleted`)).map((t) => [Number(t.id), t.driver_id ? Number(t.driver_id) : null]));
  const prices = await loadPrices(); // the diesel price of the day, for rows that do not say their litres

  // fuel entries made some other way (Trip Desk writes one with the litres) that are the same diesel: link, do not duplicate
  const pool = await rowsOf(sql`select id, vehicle_id, total, (extract(epoch from transaction_date) * 1000)::float8 as t from fuel_transactions
      where ledger_entry_id is null and not is_deleted and vehicle_id = any(${arr}::int[])`);

  const fresh: NewFill[] = [];
  for (const d of withTruck) {
    const vid = Number(d.vehicle_id);
    const paid = Number(d.paid);
    const t = new Date(d.ts).getTime();
    const m = have.get(Number(d.id));

    let tripId: number | null = null;
    const span = spanOf(spans.get(vid) || [], { derivedTripId: d.derived_trip_id ? Number(d.derived_trip_id) : null, entryDate: new Date(d.ts) });
    // a journey covers the days up to the next trip, but a fill weeks after the truck came back belongs to no trip
    if (span && (d.derived_trip_id || (t - new Date(`${span.fromDay}T00:00:00Z`).getTime()) / DAY <= 21)) tripId = span.rootId;
    const driverId = (tripId ? tripDriver.get(tripId) : null) ?? assigned.get(vid) ?? null;

    const dayRate = rateAt(prices, t);
    const said = trustedLitres(litresFromText(d.description), paid, dayRate);
    const estimated = said == null;
    const litres = said ?? Math.round((paid / dayRate) * 100) / 100;
    const rate = Math.round((paid / litres) * 100) / 100;
    const payment = /online|bank|cheque|transfer/i.test(String(d.method || "")) ? "Bank" : "Cash";

    if (m) {
      // a person removed it: it stays removed. A person corrected it: their litres / driver / trip stay — only the money follows the ledger
      if (m.hand_removed) continue;
      if (m.hand_edited) {
        if (Number(m.total) !== paid) {
          const keep = Number(m.litres) > 0 ? Number(m.litres) : litres;
          await db.execute(sql`update fuel_transactions set subtotal = ${paid}, total = ${paid}, rate = ${String(Math.round((paid / keep) * 100) / 100)}, updated_at = now() where id = ${Number(m.id)}`);
          out.updated++;
        }
        continue;
      }
      const changed =
        Number(m.vehicle_id) !== vid || (m.trip_id ? Number(m.trip_id) : null) !== tripId || (m.driver_id ? Number(m.driver_id) : null) !== driverId ||
        Number(m.total) !== paid || Math.abs(Number(m.litres) - litres) > 0.005 || !!m.litres_estimated !== estimated || String(m.ts) !== String(d.ts) || String(m.payment_type) !== payment || !!m.is_deleted;
      if (changed) {
        await db.execute(sql`update fuel_transactions set vehicle_id = ${vid}, trip_id = ${tripId}, driver_id = ${driverId}, transaction_date = ${d.ts}::timestamp,
            litres = ${String(litres)}, rate = ${String(rate)}, subtotal = ${paid}, total = ${paid}, payment_type = ${payment}, litres_estimated = ${estimated},
            is_deleted = false, deleted_at = null, updated_at = now() where id = ${Number(m.id)}`);
        out.updated++;
      }
      continue;
    }
    // the same diesel already entered another way: just link it
    const twinAt = pool.findIndex((c) => Number(c.vehicle_id) === vid && Number(c.total) === paid && Math.abs(Number(c.t) - t) < 2 * DAY);
    if (twinAt >= 0) {
      const twin = pool.splice(twinAt, 1)[0];
      await db.execute(sql`update fuel_transactions set ledger_entry_id = ${Number(d.id)}, updated_at = now() where id = ${Number(twin.id)}`);
      out.adopted++;
      continue;
    }
    fresh.push({ num: `LF-${d.id}`, vid, driverId, tripId, ts: String(d.ts), litres, rate, paid, payment, entryId: Number(d.id), estimated });
  }

  // the first pick-up can be thousands of rows: insert them in batches (one round trip per batch, not per row)
  for (let i = 0; i < fresh.length; i += 150) {
    const chunk = fresh.slice(i, i + 150);
    const values = sql.join(
      chunk.map((r) => sql`(${r.num}, ${r.vid}, ${r.driverId}, ${r.tripId}, ${r.ts}::timestamp, ${String(r.litres)}, ${String(r.rate)}, ${r.paid}, 0, ${r.paid}, 0, ${r.payment}, ${r.entryId}, ${r.estimated})`),
      sql`, `,
    );
    const ins = await rowsOf(sql`insert into fuel_transactions (transaction_number, vehicle_id, driver_id, trip_id, transaction_date, litres, rate, subtotal, gst, total, odometer, payment_type, ledger_entry_id, litres_estimated)
      values ${values} on conflict (ledger_entry_id) where ledger_entry_id is not null do nothing returning id`);
    out.created += ins.length;
  }
  return out;
}

/** One ledger changed (called from the ledger's recompute): keep its fuel entries in step, ask for the audit if anything moved. */
export async function syncFuelOfLedger(ledgerId: number) {
  const r = await syncFuelFromLedgers({ ledgerId });
  if (r.created || r.updated || r.removed || r.adopted) scheduleFuelAudit();
  return r;
}
