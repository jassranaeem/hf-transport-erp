import { Router, Response, NextFunction } from "express";
import { requireAuth, requirePermission, AuthRequest } from "../src/middleware/auth.ts";
import { db, schema } from "../src/db/index.ts";
import { eq, desc, asc, and, isNull, sql, lt, gte, or, lte, inArray } from "drizzle-orm";
import { logAudit } from "../src/db/audit.ts";
import { SocketServer } from "../src/sockets/socket.ts";
import { createBalancedJournalEntry } from "./finance_engine.ts";
import { Resource, Action } from "../src/lib/rbac.ts";
import { gpsDistanceKm } from "./gps_distance.ts";
import { loadPrices, priceAt, currentDieselRate } from "./fuel_price.ts";

const router = Router();

// Ensure user is authenticated before checking permissions
router.use(requireAuth);

// Router-Level Dynamic Authorization Middleware
router.use((req: AuthRequest, res: Response, next: NextFunction) => {
  const method = req.method;

  let action: Action = "read";
  if (method === "POST") action = "create";
  else if (method === "PUT" || method === "PATCH") action = "update";
  else if (method === "DELETE") action = "delete";

  // Delegate authorization dynamically to our core requirePermission middleware for 'fuel' resource
  return requirePermission("fuel", action)(req, res, next);
});

// Reusable Audit Helper
async function auditFuel(
  req: AuthRequest,
  action: "CREATE" | "UPDATE" | "DELETE",
  tableName: string,
  recordId: number,
  oldValues: any,
  newValues: any
) {
  await logAudit({
    action,
    tableName,
    recordId,
    oldValues,
    newValues,
    performedBy: req.user?.id,
    ipAddress: req.ip || req.socket.remoteAddress || undefined,
    userAgent: req.headers["user-agent"] || undefined,
  });
}

// Reusable Account Finder/Initializer
async function getAccountByCode(code: string, name: string, category: string, type: string) {
  const [acc] = await db.select().from(schema.accounts).where(eq(schema.accounts.code, code)).limit(1);
  if (acc) return acc;
  
  const [created] = await db
    .insert(schema.accounts)
    .values({
      code,
      name,
      category,
      type,
      isActive: true,
    })
    .returning();
  return created;
}

// ---------------------------------------------------------
// MODULE 1: FUEL STATIONS
// ---------------------------------------------------------
router.get("/stations", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select()
      .from(schema.fuelStations)
      .where(eq(schema.fuelStations.isDeleted, false))
      .orderBy(desc(schema.fuelStations.createdAt));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/stations", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const [created] = await db
      .insert(schema.fuelStations)
      .values({
        ...data,
        createdBy: req.user?.id,
      })
      .returning();

    await auditFuel(req, "CREATE", "fuel_stations", created.id, null, created);
    SocketServer.emit("fuel:stations:updated", { id: created.id, action: "create" });
    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/stations/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = req.body;
    const [old] = await db.select().from(schema.fuelStations).where(eq(schema.fuelStations.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel station not found" });

    const [updated] = await db
      .update(schema.fuelStations)
      .set({
        ...data,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
      })
      .where(eq(schema.fuelStations.id, id))
      .returning();

    await auditFuel(req, "UPDATE", "fuel_stations", id, old, updated);
    SocketServer.emit("fuel:stations:updated", { id, action: "update" });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/stations/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelStations).where(eq(schema.fuelStations.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel station not found" });

    const [updated] = await db
      .update(schema.fuelStations)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: req.user?.id,
      })
      .where(eq(schema.fuelStations.id, id))
      .returning();

    await auditFuel(req, "DELETE", "fuel_stations", id, old, updated);
    SocketServer.emit("fuel:stations:updated", { id, action: "delete" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 2: FUEL VENDORS
// ---------------------------------------------------------
router.get("/vendors", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select()
      .from(schema.fuelVendors)
      .where(eq(schema.fuelVendors.isDeleted, false))
      .orderBy(desc(schema.fuelVendors.createdAt));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/vendors", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const [created] = await db
      .insert(schema.fuelVendors)
      .values({
        ...data,
        createdBy: req.user?.id,
      })
      .returning();

    await auditFuel(req, "CREATE", "fuel_vendors", created.id, null, created);
    SocketServer.emit("fuel:vendors:updated", { id: created.id, action: "create" });
    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/vendors/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = req.body;
    const [old] = await db.select().from(schema.fuelVendors).where(eq(schema.fuelVendors.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel vendor not found" });

    const [updated] = await db
      .update(schema.fuelVendors)
      .set({
        ...data,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
      })
      .where(eq(schema.fuelVendors.id, id))
      .returning();

    await auditFuel(req, "UPDATE", "fuel_vendors", id, old, updated);
    SocketServer.emit("fuel:vendors:updated", { id, action: "update" });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/vendors/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelVendors).where(eq(schema.fuelVendors.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel vendor not found" });

    const [updated] = await db
      .update(schema.fuelVendors)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: req.user?.id,
      })
      .where(eq(schema.fuelVendors.id, id))
      .returning();

    await auditFuel(req, "DELETE", "fuel_vendors", id, old, updated);
    SocketServer.emit("fuel:vendors:updated", { id, action: "delete" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 3: FUEL CARDS
// ---------------------------------------------------------
router.get("/cards", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select({
        card: schema.fuelCards,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
        vendorName: schema.fuelVendors.vendorName,
      })
      .from(schema.fuelCards)
      .leftJoin(schema.vehicles, eq(schema.fuelCards.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelCards.driverId, schema.drivers.id))
      .leftJoin(schema.fuelVendors, eq(schema.fuelCards.vendorId, schema.fuelVendors.id))
      .where(eq(schema.fuelCards.isDeleted, false))
      .orderBy(desc(schema.fuelCards.createdAt));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/cards", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const [created] = await db
      .insert(schema.fuelCards)
      .values({
        ...data,
        createdBy: req.user?.id,
      })
      .returning();

    await auditFuel(req, "CREATE", "fuel_cards", created.id, null, created);
    SocketServer.emit("fuel:cards:updated", { id: created.id, action: "create" });
    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/cards/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = req.body;
    const [old] = await db.select().from(schema.fuelCards).where(eq(schema.fuelCards.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel card not found" });

    const [updated] = await db
      .update(schema.fuelCards)
      .set({
        ...data,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
      })
      .where(eq(schema.fuelCards.id, id))
      .returning();

    await auditFuel(req, "UPDATE", "fuel_cards", id, old, updated);
    SocketServer.emit("fuel:cards:updated", { id, action: "update" });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/cards/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelCards).where(eq(schema.fuelCards.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel card not found" });

    const [updated] = await db
      .update(schema.fuelCards)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: req.user?.id,
      })
      .where(eq(schema.fuelCards.id, id))
      .returning();

    await auditFuel(req, "DELETE", "fuel_cards", id, old, updated);
    SocketServer.emit("fuel:cards:updated", { id, action: "delete" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 4: FUEL TRANSACTIONS & FINANCE INTEGRATION
// ---------------------------------------------------------
/**
 * What the fuel form can fill by itself once a truck is chosen — from the trips already made, the fuel already
 * entered and the GPS trail:
 *   trip      the trip it is on (a running one first), with its driver
 *   odometer  there is no odometer reading on the GPS tracker, so it is worked out: the odometer of the last fuel
 *             entry + the distance the GPS trail shows since that fill (the "trip meter", km since the last fill)
 *   position  where the truck is now (last GPS fix)
 * Everything is only a suggestion: the form keeps whatever the clerk types.
 */
router.get("/auto-fill", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const vehicleId = parseInt(String(req.query.vehicleId || ""));
    if (!vehicleId) return res.status(400).json({ error: "Choose the truck first · پہلے ٹرک منتخب کریں" });
    const atQ = req.query.at ? new Date(String(req.query.at)) : new Date();
    const at = Number.isNaN(atQ.getTime()) ? new Date() : atQ;
    const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);

    const [veh] = await rowsOf(sql`select id, vehicle_number, current_odometer from vehicles where id = ${vehicleId} and not is_deleted`);
    if (!veh) return res.status(404).json({ error: "Truck not found" });

    // the trip: a running one first (if it started within a month), else the latest that has started
    const [trip] = await rowsOf(sql`select t.id, t.trip_number, t.status, t.driver_id, to_char(t.departure_time, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as dep_ts, r.origin, r.destination, d.driver_name
      from trips t left join routes r on r.id = t.route_id left join drivers d on d.id = t.driver_id
      where t.vehicle_id = ${vehicleId} and not t.is_deleted and t.departure_time <= (${at.toISOString()}::timestamp + interval '1 day')
      order by (t.status not in ('Completed', 'Cancelled') and t.departure_time > (${at.toISOString()}::timestamp - interval '30 days')) desc, t.departure_time desc limit 1`);
    let driver: { id: number; name: string; from: string } | null = trip?.driver_id ? { id: Number(trip.driver_id), name: String(trip.driver_name || ""), from: "trip" } : null;
    if (!driver) {
      const [d] = await rowsOf(sql`select id, driver_name from drivers where assigned_vehicle_id = ${vehicleId} and not is_deleted and status <> 'Terminated' order by id desc limit 1`);
      if (d) driver = { id: Number(d.id), name: String(d.driver_name), from: "assigned to the truck" };
    }

    // the last fuel entry (and the last one that has an odometer on it)
    const [lastFill] = await rowsOf(sql`select id, to_char(transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, odometer, litres from fuel_transactions
      where vehicle_id = ${vehicleId} and not is_deleted and transaction_date < ${at.toISOString()}::timestamp order by transaction_date desc, id desc limit 1`);
    const [odoFill] = await rowsOf(sql`select id, to_char(transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, odometer from fuel_transactions
      where vehicle_id = ${vehicleId} and not is_deleted and odometer > 0 and transaction_date < ${at.toISOString()}::timestamp order by transaction_date desc, id desc limit 1`);
    const basis = odoFill
      ? { odometer: Number(odoFill.odometer), at: new Date(odoFill.ts), from: "the last fuel entry" }
      : Number(veh.current_odometer) > 0
        ? { odometer: Number(veh.current_odometer), at: null as Date | null, from: "the truck's saved odometer" }
        : null;

    // GPS: the distance since that fill, and where the truck is now
    let gpsKm: number | null = null;
    let fixes = 0;
    if (basis?.at && basis.at < at) {
      gpsKm = await gpsDistanceKm(vehicleId, basis.at, at).catch(() => null);
      const [c] = await rowsOf(sql`select count(*)::int n from vehicle_positions where vehicle_id = ${vehicleId} and recorded_at >= ${basis.at.toISOString()}::timestamptz and recorded_at <= ${at.toISOString()}::timestamptz`);
      fixes = Number(c?.n || 0);
    }
    const [fix] = await rowsOf(sql`select lat, lng, to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts from vehicle_positions where vehicle_id = ${vehicleId} and recorded_at <= ${at.toISOString()}::timestamptz order by recorded_at desc limit 1`);
    const [dev] = await rowsOf(sql`select last_address from tracker_devices where vehicle_id = ${vehicleId} and not is_deleted order by last_seen_at desc nulls last limit 1`);

    const sinceKm = gpsKm != null ? Math.round(gpsKm) : null;

    // the diesel price of the day of this fill (the list of prices in the Fuel Log) — the form starts from it
    const price = priceAt(await loadPrices(), at);
    // fuel on this trip so far
    const [tf] = trip
      ? await rowsOf(sql`select count(*)::int fills, coalesce(sum(litres), 0)::float litres, coalesce(sum(total), 0)::bigint cost from fuel_transactions where trip_id = ${Number(trip.id)} and not is_deleted`)
      : [null as any];
    // this truck's usual km per litre: its last fills that carry an odometer (km between the first and the last, litres of the later ones)
    const recent = await rowsOf(sql`select odometer, litres::float litres from (select odometer, litres, transaction_date, id from fuel_transactions
        where vehicle_id = ${vehicleId} and not is_deleted and odometer > 0 and transaction_date < ${at.toISOString()}::timestamp order by transaction_date desc, id desc limit 6) x order by transaction_date asc, id asc`);
    let avgKmpl: number | null = null;
    if (recent.length >= 2) {
      const km = Number(recent[recent.length - 1].odometer) - Number(recent[0].odometer);
      const lt = recent.slice(1).reduce((a, r) => a + Number(r.litres), 0);
      if (km > 0 && lt > 0) avgKmpl = Math.round((km / lt) * 10) / 10;
    }

    res.json({
      vehicle: { id: Number(veh.id), number: String(veh.vehicle_number) },
      trip: trip
        ? {
            id: Number(trip.id),
            tripNumber: String(trip.trip_number),
            status: String(trip.status),
            // still open AND started within the last month (an old trip nobody closed is not "running")
            running: !["Completed", "Cancelled"].includes(String(trip.status)) && new Date(trip.dep_ts).getTime() > at.getTime() - 30 * 86400_000,
            origin: trip.origin || null,
            destination: trip.destination || null,
            departure: trip.dep_ts,
          }
        : null,
      driver,
      lastFill: lastFill ? { id: Number(lastFill.id), date: lastFill.ts, odometer: Number(lastFill.odometer), litres: Number(lastFill.litres) } : null,
      basis: basis ? { odometer: basis.odometer, at: basis.at ? basis.at.toISOString() : null, from: basis.from } : null,
      gps: {
        km: gpsKm,
        fixes,
        lastFix: fix ? { at: fix.ts, lat: Number(fix.lat), lng: Number(fix.lng), address: dev?.last_address || null } : null,
      },
      // only when the GPS really has points since that fill — otherwise the clerk reads it off the dashboard
      suggestedOdometer: basis && sinceKm != null ? basis.odometer + sinceKm : null,
      sinceLastFillKm: sinceKm,
      dieselRate: price ? price.rate : null,
      dieselRateFrom: price ? price.date : null,
      tripFuel: tf ? { fills: Number(tf.fills), litres: Math.round(Number(tf.litres) * 10) / 10, cost: Number(tf.cost) } : null,
      avgKmpl,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get("/transactions", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select({
        txn: schema.fuelTransactions,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
        tripNumber: schema.trips.tripNumber,
        vendorName: schema.fuelVendors.vendorName,
        stationName: schema.fuelStations.stationName,
        cardNumber: schema.fuelCards.cardNumber,
      })
      .from(schema.fuelTransactions)
      .leftJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelTransactions.driverId, schema.drivers.id))
      .leftJoin(schema.trips, eq(schema.fuelTransactions.tripId, schema.trips.id))
      .leftJoin(schema.fuelVendors, eq(schema.fuelTransactions.vendorId, schema.fuelVendors.id))
      .leftJoin(schema.fuelStations, eq(schema.fuelTransactions.fuelStationId, schema.fuelStations.id))
      .leftJoin(schema.fuelCards, eq(schema.fuelTransactions.fuelCardId, schema.fuelCards.id))
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .orderBy(desc(schema.fuelTransactions.transactionDate));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/transactions", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { amount: amountIn, when, ...data } = req.body || {};
    // litres, or the amount paid, with the rate: either one gives the other
    const rate = parseFloat(data.rate);
    const paid = parseFloat(amountIn);
    let litres = parseFloat(data.litres);
    if (!(litres > 0) && paid > 0 && rate > 0) litres = Math.round((paid / rate) * 100) / 100;
    if (!(litres > 0) || !(rate > 0)) return res.status(400).json({ error: "Write the litres (or the amount paid) and the rate · لٹر (یا رقم) اور ریٹ لکھیں" });
    data.litres = String(litres);
    // the pump's price already includes its tax: nothing is added on top (a GST figure is kept only when one is given)
    const totalCost = paid > 0 ? Math.round(paid) : Math.round(litres * rate);
    const gstAmount = Math.max(0, Math.round(Number(data.gst) || 0));
    const grandTotal = totalCost + gstAmount;
    // the odometer is a help, not a block: unknown is stored as 0 (every report treats 0 as "not entered")
    data.odometer = Math.max(0, parseInt(data.odometer) || 0);
    // a fill entered later keeps the day and time it really happened
    if (when && !Number.isNaN(new Date(when).getTime())) data.transactionDate = new Date(when);
    else delete data.transactionDate;

    const txnNumber = `TXN-FUEL-${Date.now()}`;

    // 1. Create Transaction
    const [created] = await db
      .insert(schema.fuelTransactions)
      .values({
        ...data,
        transactionNumber: txnNumber,
        subtotal: totalCost,
        gst: gstAmount,
        total: grandTotal,
        createdBy: req.user?.id,
      })
      .returning();

    // 2. Reduce Card Balance if Payment type is Card
    if (data.paymentType === "Card" && data.fuelCardId) {
      const [card] = await db.select().from(schema.fuelCards).where(eq(schema.fuelCards.id, data.fuelCardId)).limit(1);
      if (card) {
        await db
          .update(schema.fuelCards)
          .set({
            currentBalance: (card.currentBalance || 0) - grandTotal,
          })
          .where(eq(schema.fuelCards.id, data.fuelCardId));
      }
    }

    // 3. Increase Vendor Outstanding if payment is Credit
    if (data.paymentType === "Credit" && data.vendorId) {
      const [vendor] = await db.select().from(schema.fuelVendors).where(eq(schema.fuelVendors.id, data.vendorId)).limit(1);
      if (vendor) {
        await db
          .update(schema.fuelVendors)
          .set({
            outstandingBalance: (vendor.outstandingBalance || 0) + grandTotal,
          })
          .where(eq(schema.fuelVendors.id, data.vendorId));
      }
    }

    // 4. Update Vehicle current odometer
    if (data.vehicleId && data.odometer) {
      await db
        .update(schema.vehicles)
        .set({
          currentOdometer: parseInt(data.odometer),
        })
        .where(eq(schema.vehicles.id, data.vehicleId));
    }

    // 5. FINANCE INTEGRATION: Post Journal entries
    // Debit: Fuel Expense ("5001") -> grandTotal
    // Credit: according to payment type
    //  - Cash: "1001"
    //  - Card/Bank: "1002"
    //  - Credit: Accounts Payable ("2000")
    //  - Inventory: Fuel Inventory ("1301")
    let creditCode = "1002"; // default Bank
    let creditName = "Bank General Ledger";
    if (data.paymentType === "Cash") {
      creditCode = "1001";
      creditName = "Cash on Hand";
    } else if (data.paymentType === "Credit") {
      creditCode = "2000";
      creditName = "Accounts Payable";
    } else if (data.paymentType === "Inventory") {
      creditCode = "1301";
      creditName = "Fuel Inventory Asset";
    }

    const expenseGL = await getAccountByCode("5001", "Fuel Expense", "Fuel", "Expense");
    const creditGL = await getAccountByCode(creditCode, creditName, data.paymentType === "Credit" ? "Accounts Payable" : "Cash", data.paymentType === "Credit" ? "Liability" : "Asset");

    await createBalancedJournalEntry(
      `JE-FUEL-${created.id}`,
      `Fuel Purchase for Vehicle Odometer ${data.odometer} - ${created.litres} Litres`,
      "Expense",
      created.id,
      [
        {
          accountId: expenseGL.id,
          description: `Debit Fuel Expense - invoice ${data.invoiceNumber || "N/A"}`,
          debit: grandTotal,
          credit: 0,
        },
        {
          accountId: creditGL.id,
          description: `Credit ${creditName} for fuel transaction ${txnNumber}`,
          debit: 0,
          credit: grandTotal,
        }
      ],
      {
        userId: req.user?.id,
        ipAddress: req.ip || req.socket.remoteAddress || undefined,
        userAgent: req.headers["user-agent"] || undefined,
      }
    );

    // 6. Raise Realtime and Audit Logs
    await auditFuel(req, "CREATE", "fuel_transactions", created.id, null, created);
    SocketServer.emit("fuel:transactions:updated", { id: created.id, action: "create" });
    SocketServer.emit("notification", {
      type: "Fuel Purchased",
      title: "Fuel Purchased",
      message: `Vehicle Refuelled with ${created.litres} Litres. Total Cost: PKR ${grandTotal}`,
    });

    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/** Move the journal entry of a hand-typed fuel entry along with a correction (amount / how it was paid). */
async function fixFuelJournal(id: number, total: number, paymentType: string) {
  const [je] = (((await db.execute(sql`select id from journal_entries where entry_number = ${`JE-FUEL-${id}`} and not is_deleted limit 1`)) as any).rows as any[]);
  if (!je) return;
  let creditCode = "1002", creditName = "Bank General Ledger";
  if (paymentType === "Cash") { creditCode = "1001"; creditName = "Cash on Hand"; }
  else if (paymentType === "Credit") { creditCode = "2000"; creditName = "Accounts Payable"; }
  const creditGL = await getAccountByCode(creditCode, creditName, paymentType === "Credit" ? "Accounts Payable" : "Cash", paymentType === "Credit" ? "Liability" : "Asset");
  await db.execute(sql`update journal_lines set debit = ${total}, updated_at = now() where journal_entry_id = ${Number(je.id)} and debit > 0`);
  await db.execute(sql`update journal_lines set credit = ${total}, account_id = ${creditGL.id}, updated_at = now() where journal_entry_id = ${Number(je.id)} and credit > 0`);
}

/**
 * Correct a fuel entry. Who changed what and when is written to the audit log (Fuel → Transactions shows it).
 * An entry picked up from a truck ledger keeps its truck, date and amount (those belong to the ledger row): its litres,
 * driver, trip, slip number, odometer and notes can be corrected, and the pick-up then leaves them alone.
 */
router.put("/transactions/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelTransactions).where(eq(schema.fuelTransactions.id, id)).limit(1);
    if (!old || old.isDeleted) return res.status(404).json({ error: "This fuel entry was not found (it may have been removed) · یہ اندراج نہیں ملا" });
    const b = req.body || {};
    const fromLedger = old.ledgerEntryId != null;
    const set: Record<string, any> = { updatedBy: req.user?.id, updatedAt: new Date() };

    const idOrNull = (v: any) => (v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    if ("driverId" in b) set.driverId = idOrNull(b.driverId);
    if ("tripId" in b) set.tripId = idOrNull(b.tripId);
    if ("invoiceNumber" in b) set.invoiceNumber = String(b.invoiceNumber || "").trim().slice(0, 60) || null;
    if ("notes" in b) set.notes = String(b.notes || "").trim().slice(0, 500) || null;
    if ("odometer" in b) set.odometer = Math.max(0, parseInt(b.odometer) || 0);

    // litres / rate / amount
    let litres = parseFloat(b.litres);
    let rate = parseFloat(b.rate);
    let paid = parseFloat(b.amount);
    let total = old.total;
    if (fromLedger) {
      // the amount is the ledger's; only the litres can be corrected
      if (litres > 0) {
        set.litres = String(litres);
        set.rate = String(Math.round((old.total / litres) * 100) / 100);
        set.litresEstimated = false;
      }
    } else {
      if (!(litres > 0)) litres = parseFloat(String(old.litres));
      if (paid > 0) {
        total = Math.round(paid);
        if (b.litres == null || b.litres === "") { if (rate > 0) litres = Math.round((paid / rate) * 100) / 100; }
        rate = Math.round((paid / litres) * 100) / 100;
      } else if (rate > 0 && "rate" in b) {
        total = Math.round(litres * rate);
      } else {
        rate = parseFloat(String(old.rate));
        if (b.litres != null && b.litres !== "" && litres !== parseFloat(String(old.litres))) total = Math.round(litres * rate);
      }
      if (!(litres > 0) || !(rate > 0) || !(total > 0)) return res.status(400).json({ error: "Litres, rate and amount must be more than zero · لٹر، ریٹ اور رقم صفر سے زیادہ ہوں" });
      set.litres = String(litres);
      set.rate = String(rate);
      set.subtotal = total;
      set.total = total + (old.gst || 0);
      set.litresEstimated = false;
      if (b.when && !Number.isNaN(new Date(b.when).getTime())) set.transactionDate = new Date(b.when);
      if (b.vehicleId) set.vehicleId = Number(b.vehicleId);
      if (b.paymentType && ["Cash", "Bank", "Credit"].includes(String(b.paymentType))) set.paymentType = String(b.paymentType);
    }
    if (fromLedger) set.handEdited = true;

    const [updated] = await db.update(schema.fuelTransactions).set(set).where(eq(schema.fuelTransactions.id, id)).returning();
    if (!fromLedger && (updated.total !== old.total || updated.paymentType !== old.paymentType)) await fixFuelJournal(id, updated.total, updated.paymentType);

    const reason = String(b.reason || "").trim().slice(0, 300);
    await auditFuel(req, "UPDATE", "fuel_transactions", id, old, reason ? { ...updated, _reason: reason } : updated);
    // the alerts about this fill are re-judged by the next audit
    await db.execute(sql`update fuel_alerts set resolved = true, resolved_at = now() where transaction_id = ${id} and not resolved`);
    import("./fuel_sync.ts").then((m) => m.scheduleFuelAudit(5_000)).catch(() => {});
    SocketServer.emit("fuel:transactions:updated", { id, action: "update" });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/transactions/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelTransactions).where(eq(schema.fuelTransactions.id, id)).limit(1);
    if (!old || old.isDeleted) return res.status(404).json({ error: "Transaction not found" });
    const reason = String(req.query.reason || req.body?.reason || "").trim().slice(0, 300);

    const [updated] = await db
      .update(schema.fuelTransactions)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: req.user?.id,
        // one picked up from a truck ledger must not come back the next time the ledger is read
        handRemoved: old.ledgerEntryId != null,
      })
      .where(eq(schema.fuelTransactions.id, id))
      .returning();
    // a hand-typed entry posted an expense to the books: take that back too
    if (old.ledgerEntryId == null) await db.execute(sql`update journal_entries set is_deleted = true, deleted_at = now() where entry_number = ${`JE-FUEL-${id}`} and not is_deleted`);
    await db.execute(sql`update fuel_alerts set resolved = true, resolved_at = now() where transaction_id = ${id} and not resolved`);

    await auditFuel(req, "DELETE", "fuel_transactions", id, old, reason ? { ...updated, _reason: reason } : updated);
    SocketServer.emit("fuel:transactions:updated", { id, action: "delete" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 5: TANK MANAGEMENT (INTERNAL FUEL TANKS)
// ---------------------------------------------------------
router.get("/tanks", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select({
        tank: schema.fuelTanks,
        branchName: schema.branches.name,
      })
      .from(schema.fuelTanks)
      .leftJoin(schema.branches, eq(schema.fuelTanks.branchId, schema.branches.id))
      .where(eq(schema.fuelTanks.isDeleted, false))
      .orderBy(desc(schema.fuelTanks.createdAt));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/tanks", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const capacity = parseInt(data.capacity || 0);
    const opening = parseInt(data.openingBalance || 0);
    const level = capacity > 0 ? Math.floor((opening / capacity) * 100) : 0;

    const [created] = await db
      .insert(schema.fuelTanks)
      .values({
        ...data,
        capacity,
        openingBalance: opening,
        currentStock: opening,
        tankLevelPercent: level,
        createdBy: req.user?.id,
      })
      .returning();

    await auditFuel(req, "CREATE", "fuel_tanks", created.id, null, created);
    SocketServer.emit("fuel:tanks:updated", { id: created.id, action: "create" });
    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.put("/tanks/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const data = req.body;
    const [old] = await db.select().from(schema.fuelTanks).where(eq(schema.fuelTanks.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel tank not found" });

    const capacity = data.capacity ? parseInt(data.capacity) : old.capacity;
    const currentStock = data.currentStock !== undefined ? parseInt(data.currentStock) : old.currentStock;
    const level = capacity > 0 ? Math.floor((currentStock / capacity) * 100) : 0;

    const [updated] = await db
      .update(schema.fuelTanks)
      .set({
        ...data,
        capacity,
        currentStock,
        tankLevelPercent: level,
        updatedAt: new Date(),
        updatedBy: req.user?.id,
      })
      .where(eq(schema.fuelTanks.id, id))
      .returning();

    // Check low tank level alert
    if (level < 15) {
      SocketServer.emit("notification", {
        type: "Tank Low",
        title: "Internal Tank Level Low",
        message: `Tank ${updated.tankName} has dropped to ${level}% capacity. Stock: ${currentStock} L.`,
      });
    }

    await auditFuel(req, "UPDATE", "fuel_tanks", id, old, updated);
    SocketServer.emit("fuel:tanks:updated", { id, action: "update" });
    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.delete("/tanks/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [old] = await db.select().from(schema.fuelTanks).where(eq(schema.fuelTanks.id, id)).limit(1);
    if (!old) return res.status(404).json({ error: "Fuel tank not found" });

    const [updated] = await db
      .update(schema.fuelTanks)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: req.user?.id,
      })
      .where(eq(schema.fuelTanks.id, id))
      .returning();

    await auditFuel(req, "DELETE", "fuel_tanks", id, old, updated);
    SocketServer.emit("fuel:tanks:updated", { id, action: "delete" });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 6: FUEL ISSUE SLIPS (INTERNAL FUEL ISSUE) & INVENTORY REDUCTION
// ---------------------------------------------------------
router.get("/issue-slips", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select({
        slip: schema.fuelIssueSlips,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
        tripNumber: schema.trips.tripNumber,
        tankName: schema.fuelTanks.tankName,
        issuedByName: schema.users.name,
      })
      .from(schema.fuelIssueSlips)
      .leftJoin(schema.vehicles, eq(schema.fuelIssueSlips.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelIssueSlips.driverId, schema.drivers.id))
      .leftJoin(schema.trips, eq(schema.fuelIssueSlips.tripId, schema.trips.id))
      .leftJoin(schema.fuelTanks, eq(schema.fuelIssueSlips.fuelTankId, schema.fuelTanks.id))
      .leftJoin(schema.users, eq(schema.fuelIssueSlips.issuedBy, schema.users.id))
      .where(eq(schema.fuelIssueSlips.isDeleted, false))
      .orderBy(desc(schema.fuelIssueSlips.issueDate));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/issue-slips", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const slipNumber = `SLIP-FUEL-${Date.now()}`;
    const issueLitres = parseFloat(data.litres || 0);

    // 1. Verify and Reduce Tank Stock
    const [tank] = await db.select().from(schema.fuelTanks).where(eq(schema.fuelTanks.id, data.fuelTankId)).limit(1);
    if (!tank) return res.status(404).json({ error: "Internal fuel tank not found" });
    if (tank.currentStock < issueLitres) {
      return res.status(400).json({ error: `Insufficient stock in tank ${tank.tankName}. Remaining: ${tank.currentStock} L.` });
    }

    const newStock = Math.max(0, tank.currentStock - issueLitres);
    const newLevel = tank.capacity > 0 ? Math.floor((newStock / tank.capacity) * 100) : 0;

    await db
      .update(schema.fuelTanks)
      .set({
        currentStock: newStock,
        tankLevelPercent: newLevel,
      })
      .where(eq(schema.fuelTanks.id, data.fuelTankId));

    // 2. Create Slip Record
    const [created] = await db
      .insert(schema.fuelIssueSlips)
      .values({
        ...data,
        slipNumber,
        issuedBy: req.user?.id,
        createdBy: req.user?.id,
      })
      .returning();

    // 3. FINANCE INTEGRATION: Balanced GL Posting
    // Debit: Fuel Expense ("5001")
    // Credit: Fuel Inventory/Asset ("1301")
    const estimatedValue = Math.floor(issueLitres * 270); // Assume benchmark PKR 270/L
    const expenseGL = await getAccountByCode("5001", "Fuel Expense", "Fuel", "Expense");
    const inventoryGL = await getAccountByCode("1301", "Fuel Inventory Asset", "Inventory", "Asset");

    await createBalancedJournalEntry(
      `JE-SLIP-${created.id}`,
      `Internal Fuel Issue ${slipNumber} - ${created.litres} Litres`,
      "Expense",
      created.id,
      [
        {
          accountId: expenseGL.id,
          description: `Debit Fuel Expense - Slip ${slipNumber}`,
          debit: estimatedValue,
          credit: 0,
        },
        {
          accountId: inventoryGL.id,
          description: `Credit Fuel Inventory for Internal Stock Issue`,
          debit: 0,
          credit: estimatedValue,
        }
      ],
      {
        userId: req.user?.id,
        ipAddress: req.ip || req.socket.remoteAddress || undefined,
        userAgent: req.headers["user-agent"] || undefined,
      }
    );

    // 4. Alerts and Sockets
    await auditFuel(req, "CREATE", "fuel_issue_slips", created.id, null, created);
    SocketServer.emit("fuel:issue-slips:updated", { id: created.id, action: "create" });
    SocketServer.emit("fuel:tanks:updated", { id: tank.id, action: "update" });

    if (newLevel < 15) {
      SocketServer.emit("notification", {
        type: "Tank Low",
        title: "Internal Tank Level Low",
        message: `Tank ${tank.tankName} has dropped to ${newLevel}% capacity. Stock: ${newStock} L.`,
      });
    }

    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// FUEL HISTORY PER TRIP  — "har trip ka fuel: kitna liya, kitna cost, average"
//   GET /api/fuel/trip-history?from=&to=&vehicleId=&limit=
// For every trip: fuel litres drawn (linked fuel_transactions), cost, fills,
// route benchmark, km/L, cost/km, and the litres vs benchmark variance.
// ---------------------------------------------------------
router.get("/trip-history", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const q = req.query as Record<string, string>;
    const limit = Math.min(500, parseInt(q.limit || "200"));
    const cond = [eq(schema.trips.isDeleted, false)];
    if (q.vehicleId) cond.push(eq(schema.trips.vehicleId, Number(q.vehicleId)));
    if (q.from) cond.push(gte(schema.trips.departureTime, new Date(q.from)));
    if (q.to) cond.push(lte(schema.trips.departureTime, new Date(q.to)));

    const trips = await db
      .select({
        id: schema.trips.id,
        vehicleId: schema.trips.vehicleId,
        tripNumber: schema.trips.tripNumber,
        status: schema.trips.status,
        distance: schema.trips.distance,
        fuelBenchmark: schema.trips.fuelBenchmark,
        expectedFuel: schema.trips.expectedFuel,
        revenue: schema.trips.revenue,
        departure: schema.trips.departureTime,
        arrival: schema.trips.actualArrivalTime,
        expectedArrival: schema.trips.expectedArrival,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
        origin: schema.routes.origin,
        destination: schema.routes.destination,
        routeBenchmarkFuel: schema.routes.benchmarkFuel,
        routeDistance: schema.routes.distance,
      })
      .from(schema.trips)
      .leftJoin(schema.vehicles, eq(schema.trips.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.trips.driverId, schema.drivers.id))
      .leftJoin(schema.routes, eq(schema.trips.routeId, schema.routes.id))
      .where(and(...cond))
      .orderBy(desc(schema.trips.departureTime))
      .limit(limit);

    const ids = trips.map((t) => t.id);
    const fuelByTrip = new Map<number, { litres: number; cost: number; fills: number; byDates: boolean }>();
    if (ids.length) {
      const fx = await db
        .select({
          tripId: schema.fuelTransactions.tripId,
          litres: sql<number>`coalesce(sum(${schema.fuelTransactions.litres}),0)::float`,
          cost: sql<number>`coalesce(sum(${schema.fuelTransactions.total}),0)::bigint`,
          fills: sql<number>`count(*)::int`,
        })
        .from(schema.fuelTransactions)
        .where(and(eq(schema.fuelTransactions.isDeleted, false), inArray(schema.fuelTransactions.tripId, ids)))
        .groupBy(schema.fuelTransactions.tripId);
      for (const r of fx) if (r.tripId != null) fuelByTrip.set(r.tripId, { litres: Number(r.litres), cost: Number(r.cost), fills: r.fills, byDates: false });

      // a trip with no fuel linked to it: the diesel this truck took on the days of the trip (not tied to another trip) is its fuel
      const empty = trips.filter((t) => !fuelByTrip.has(t.id) && t.vehicleId != null);
      if (empty.length) {
        const vids = [...new Set(empty.map((t) => Number(t.vehicleId)))];
        const loose = (((await db.execute(sql`select vehicle_id, litres::float as litres, total, (extract(epoch from transaction_date) * 1000)::float8 as t
          from fuel_transactions where not is_deleted and trip_id is null and vehicle_id = any(${`{${vids.join(",")}}`}::int[])`)) as any).rows as any[]);
        const DAYMS = 86400_000;
        for (const t of empty) {
          const startMs = new Date(t.departure).getTime() - DAYMS;
          const endMs = (t.arrival ? new Date(t.arrival).getTime() : new Date(t.expectedArrival || t.departure).getTime()) + DAYMS;
          const mine = loose.filter((l) => Number(l.vehicle_id) === t.vehicleId && Number(l.t) >= startMs && Number(l.t) <= endMs);
          if (mine.length) fuelByTrip.set(t.id, { litres: mine.reduce((a, l) => a + Number(l.litres), 0), cost: mine.reduce((a, l) => a + Number(l.total), 0), fills: mine.length, byDates: true });
        }
      }
    }

    const KMPL = 3.5; // the benchmark km per litre used when a trip or route states no fuel benchmark
    const rows = [];
    for (const t of trips) {
      const f = fuelByTrip.get(t.id) || { litres: 0, cost: 0, fills: 0, byDates: false };
      // distance: the trip's own figure, else the route's, else what the GPS measured while the trip ran
      let distance = t.distance > 0 ? t.distance : 0;
      let distanceFrom = distance > 0 ? "trip" : "";
      if (!distance && t.routeDistance > 0) { distance = t.routeDistance; distanceFrom = "route"; }
      if (!distance && t.vehicleId != null && f.litres > 0) {
        const end = t.arrival ? new Date(t.arrival) : new Date(Math.min(Date.now(), new Date(t.expectedArrival || Date.now()).getTime()));
        const g = await gpsDistanceKm(Number(t.vehicleId), new Date(t.departure), end).catch(() => null);
        if (g && g > 0) { distance = Math.round(g); distanceFrom = "gps"; }
      }
      // benchmark litres: the trip's, else the route's, else worked out from the distance
      let benchmark = t.fuelBenchmark || t.routeBenchmarkFuel || t.expectedFuel || 0;
      let benchmarkFrom = t.fuelBenchmark ? "trip · ٹرپ" : t.routeBenchmarkFuel ? "route · روٹ" : t.expectedFuel ? "trip (expected) · ٹرپ (متوقع)" : "";
      if (!benchmark && distance > 0) { benchmark = Math.round(distance / KMPL); benchmarkFrom = `calculated: ${distance} km ÷ ${KMPL} km per litre · حساب: ${distance} کلومیٹر ÷ ${KMPL} کلومیٹر فی لیٹر`; }
      const kmpl = f.litres > 0 && distance > 0 ? +(distance / f.litres).toFixed(2) : null;
      const costPerKm = distance > 0 && f.cost > 0 ? Math.round(f.cost / distance) : null;
      const avgRate = f.litres > 0 ? Math.round(f.cost / f.litres) : null;
      const varianceL = benchmark && f.litres > 0 ? +(f.litres - benchmark).toFixed(1) : null;
      const variancePct = benchmark && f.litres > 0 ? Math.round(((f.litres - benchmark) / benchmark) * 100) : null;
      rows.push({
        tripId: t.id,
        tripNumber: t.tripNumber,
        route: [t.origin, t.destination].filter(Boolean).join(" → "),
        vehicle: t.vehicleNumber,
        driver: t.driverName,
        status: t.status,
        departure: t.departure,
        arrival: t.arrival,
        distanceKm: distance,
        distanceFrom,
        revenue: t.revenue,
        litres: +f.litres.toFixed(1),
        fills: f.fills,
        fuelByDates: f.byDates,
        fuelCost: f.cost,
        benchmarkLitres: benchmark || null,
        benchmarkFrom,
        varianceLitres: varianceL,
        variancePercent: variancePct,
        kmPerLitre: kmpl,
        costPerKm,
        avgRatePerLitre: avgRate,
        fuelShareOfRevenue: t.revenue > 0 && f.cost > 0 ? Math.round((f.cost / t.revenue) * 100) : null,
        note: f.litres > 0 ? (distance > 0 ? "" : "No distance is known for this trip (not on the trip, not on the route, and the GPS has no trail for these days). · اس ٹرپ کا فاصلہ معلوم نہیں (نہ ٹرپ میں، نہ روٹ میں، اور ان دنوں کی جی پی ایس ٹریل بھی نہیں).") : "No diesel entry of this truck falls on the days of this trip. · اس ٹرپ کے دنوں میں اس ٹرک کا کوئی ڈیزل اندراج نہیں۔",
      });
    }

    const withFuel = rows.filter((r) => r.litres > 0);
    const totLitres = withFuel.reduce((s, r) => s + r.litres, 0);
    const totCost = withFuel.reduce((s, r) => s + r.fuelCost, 0);
    // km per litre only from trips that know both their distance and their litres
    const measured = withFuel.filter((r) => r.distanceKm > 0);
    const totKm = measured.reduce((s, r) => s + r.distanceKm, 0);
    const measuredLitres = measured.reduce((s, r) => s + r.litres, 0);
    const measuredCost = measured.reduce((s, r) => s + r.fuelCost, 0);
    res.json({
      summary: {
        trips: rows.length,
        tripsWithFuel: withFuel.length,
        totalLitres: +totLitres.toFixed(1),
        totalFuelCost: totCost,
        totalDistanceKm: totKm,
        measuredTrips: measured.length,
        avgKmPerLitre: measuredLitres > 0 ? +(totKm / measuredLitres).toFixed(2) : null,
        avgCostPerKm: totKm > 0 ? Math.round(measuredCost / totKm) : null,
        overBenchmarkTrips: rows.filter((r) => (r.variancePercent ?? 0) > 10).length,
      },
      trips: rows,
    });
  } catch (e: any) {
    console.error("[fuel] trip-history failed:", e);
    res.status(500).json({ error: e.message });
  }
});

// ---------------------------------------------------------
// MODULE 7: MILEAGE INTELLIGENCE & TELEMETRY
// ---------------------------------------------------------
router.get("/mileage-intelligence", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const txns = await db
      .select({
        txnId: schema.fuelTransactions.id,
        vehicleId: schema.fuelTransactions.vehicleId,
        vehicleNumber: schema.vehicles.vehicleNumber,
        litres: schema.fuelTransactions.litres,
        odometer: schema.fuelTransactions.odometer,
        total: schema.fuelTransactions.total,
        date: schema.fuelTransactions.transactionDate,
      })
      .from(schema.fuelTransactions)
      .innerJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .orderBy(desc(schema.fuelTransactions.transactionDate));

    // Group by vehicle and sort by date ascending to calc mileage difference
    const vehicleGroups: { [key: number]: typeof txns } = {};
    txns.forEach((t) => {
      if (t.vehicleId) {
        if (!vehicleGroups[t.vehicleId]) vehicleGroups[t.vehicleId] = [];
        vehicleGroups[t.vehicleId].push(t);
      }
    });

    const intelligence: Array<{
      vehicleId: number;
      vehicleNumber: string;
      totalLitres: number;
      totalSpent: number;
      averageKmPerL: number;
      fuelCostPerKm: number;
      fuelEfficiencyRating: string;
      expectedKmPerL: number;
      variancePercent: number;
    }> = [];

    Object.keys(vehicleGroups).forEach((vIdStr) => {
      const vId = parseInt(vIdStr);
      const group = vehicleGroups[vId];
      // Sort oldest first
      group.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      let totalLitres = 0;
      let totalSpent = 0;
      let totalDistance = 0;

      for (let i = 0; i < group.length; i++) {
        totalLitres += parseFloat(group[i].litres as string || "0");
        totalSpent += group[i].total;
        if (i > 0) {
          const diff = group[i].odometer - group[i - 1].odometer;
          if (diff > 0) totalDistance += diff;
        }
      }

      // With only one fuel record (or no odometer progression between records)
      // there is no real distance to measure — this used to fabricate one
      // (litres * an assumed 4.2 km/L) which then recomputed back to ~4.2
      // km/L, always reporting a plausible "near-normal" efficiency and
      // silently hiding real theft for exactly the vehicles with the least
      // fuel history to cross-check against. Report it honestly instead.
      const hasRealDistance = totalDistance > 0;

      const avgKmL = hasRealDistance && totalLitres > 0 ? parseFloat((totalDistance / totalLitres).toFixed(2)) : null;
      const costPerKm = hasRealDistance ? parseFloat((totalSpent / totalDistance).toFixed(2)) : null;
      const expectedKmL = 4.5; // Benchmarked baseline for long-haul haulage
      const variance = avgKmL !== null ? parseFloat((((avgKmL - expectedKmL) / expectedKmL) * 100).toFixed(1)) : null;

      let rating = "Insufficient Data";
      if (avgKmL !== null) {
        rating = "Optimal";
        if (avgKmL < 3.2) rating = "Critical Fuel Wastage";
        else if (avgKmL < 4.0) rating = "Sub-Optimal Performance";
      }

      if (group.length > 0) {
        intelligence.push({
          vehicleId: vId,
          vehicleNumber: group[0].vehicleNumber || `Vehicle #${vId}`,
          totalLitres,
          totalSpent,
          averageKmPerL: avgKmL,
          fuelCostPerKm: costPerKm,
          fuelEfficiencyRating: rating,
          expectedKmPerL: expectedKmL,
          variancePercent: variance,
        });
      }
    });

    res.json(intelligence);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 8: FUEL THEFT DETECTION & ALERTS
// ---------------------------------------------------------
router.get("/theft-detection", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const txns = await db
      .select({
        txn: schema.fuelTransactions,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
      })
      .from(schema.fuelTransactions)
      .leftJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelTransactions.driverId, schema.drivers.id))
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .orderBy(desc(schema.fuelTransactions.transactionDate));

    // Simple anomaly models
    const alertsList = await db
      .select()
      .from(schema.fuelAlerts)
      .where(eq(schema.fuelAlerts.resolved, false))
      .orderBy(desc(schema.fuelAlerts.createdAt));

    // Dynamic processing of recent transactions to raise new automated alerts
    for (let i = 0; i < txns.length; i++) {
      const t = txns[i];
      const litres = parseFloat(t.txn.litres as string || "0");
      const rate = parseFloat(t.txn.rate as string || "0");

      // Anomaly 1: Abnormal volume
      if (litres > 600) {
        const desc = `Abnormal high fuel intake of ${litres} Litres on vehicle ${t.vehicleNumber}. Standard tank limit is 500 Litres.`;
        const [existing] = await db
          .select()
          .from(schema.fuelAlerts)
          .where(and(eq(schema.fuelAlerts.transactionId, t.txn.id), eq(schema.fuelAlerts.alertType, "Abnormal Consumption")))
          .limit(1);

        if (!existing) {
          await db.insert(schema.fuelAlerts).values({
            alertType: "Abnormal Consumption",
            vehicleId: t.txn.vehicleId,
            driverId: t.txn.driverId,
            tripId: t.txn.tripId,
            transactionId: t.txn.id,
            severity: "High",
            description: desc,
          });
          SocketServer.emit("notification", {
            type: "Fuel Theft",
            title: "Fuel Anomaly Detected",
            message: desc,
          });
        }
      }

      // Anomaly 2: Repeated refills
      if (i > 0) {
        const prev = txns[i - 1];
        if (prev.txn.vehicleId === t.txn.vehicleId && prev.txn.id !== t.txn.id) {
          const hoursDiff = Math.abs(new Date(prev.txn.transactionDate).getTime() - new Date(t.txn.transactionDate).getTime()) / 36e5;
          if (hoursDiff < 1) {
            const desc = `Repeated refill alert: Vehicle ${t.vehicleNumber} refuelled twice within ${hoursDiff.toFixed(1)} hours. Potential card cloning or siphoning.`;
            const [existing] = await db
              .select()
              .from(schema.fuelAlerts)
              .where(and(eq(schema.fuelAlerts.transactionId, t.txn.id), eq(schema.fuelAlerts.alertType, "Repeated Refills")))
              .limit(1);

            if (!existing) {
              await db.insert(schema.fuelAlerts).values({
                alertType: "Repeated Refills",
                vehicleId: t.txn.vehicleId,
                driverId: t.txn.driverId,
                tripId: t.txn.tripId,
                transactionId: t.txn.id,
                severity: "Critical",
                description: desc,
              });
              SocketServer.emit("notification", {
                type: "Fuel Theft",
                title: "Repeated Refills Alarm",
                message: desc,
              });
            }
          }
        }
      }

      // Anomaly 3: Night Refill (10 PM to 5 AM)
      const txnHour = new Date(t.txn.transactionDate).getHours();
      if (txnHour >= 22 || txnHour < 5) {
        const desc = `Night refill warning: Vehicle ${t.vehicleNumber} refuelled at ${txnHour}:00. Unauthorized night route activity.`;
        const [existing] = await db
          .select()
          .from(schema.fuelAlerts)
          .where(and(eq(schema.fuelAlerts.transactionId, t.txn.id), eq(schema.fuelAlerts.alertType, "Night Refills")))
          .limit(1);

        if (!existing) {
          await db.insert(schema.fuelAlerts).values({
            alertType: "Night Refills",
            vehicleId: t.txn.vehicleId,
            driverId: t.txn.driverId,
            tripId: t.txn.tripId,
            transactionId: t.txn.id,
            severity: "Medium",
            description: desc,
          });
        }
      }
    }

    const currentAlerts = await db
      .select({
        alert: schema.fuelAlerts,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
        tripNumber: schema.trips.tripNumber,
      })
      .from(schema.fuelAlerts)
      .leftJoin(schema.vehicles, eq(schema.fuelAlerts.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelAlerts.driverId, schema.drivers.id))
      .leftJoin(schema.trips, eq(schema.fuelAlerts.tripId, schema.trips.id))
      .where(eq(schema.fuelAlerts.isDeleted, false))
      .orderBy(desc(schema.fuelAlerts.createdAt));

    res.json(currentAlerts);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/theft-detection/resolve/:id", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    const [updated] = await db
      .update(schema.fuelAlerts)
      .set({
        resolved: true,
        resolvedAt: new Date(),
        resolvedBy: req.user?.id,
      })
      .where(eq(schema.fuelAlerts.id, id))
      .returning();

    res.json(updated);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 8b: FUEL INTEGRITY AUDIT
// "Did a driver siphon fuel?" — compares fuel DRAWN against fuel that the
// distance actually travelled can justify, per driver / per vehicle / per
// fill, and ranks the drivers by the rupee value of the over-draw.
//
// Query params (all optional):
//   from, to        ISO dates to bound the audit window
//   kmpl            expected loaded km per litre  (default 3.5)
//   tank            tank capacity in litres for the over-fill check (default 500)
//   tolerance       % over expected that is still "ok"  (default 12)
//   raise           "1" => also write fuel_alerts rows for HIGH/CRITICAL items
// ---------------------------------------------------------
/** The audit as a function: the route below, the truck-ledger pick-up and the schedule all use it. */
export async function runIntegrityAudit(q: Record<string, string>, userId?: number | null) {
  {
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const EXPECTED_KMPL = Math.max(0.5, parseFloat(q.kmpl || "3.5"));
    const TANK = Math.max(50, parseFloat(q.tank || "500"));
    const TOLERANCE = Math.max(0, parseFloat(q.tolerance || "12")) / 100;
    const RAISE = q.raise === "1" || q.raise === "true";
    const priceNow = await currentDieselRate();

    const cond = [eq(schema.fuelTransactions.isDeleted, false)];
    if (from) cond.push(gte(schema.fuelTransactions.transactionDate, from));
    if (to) cond.push(lte(schema.fuelTransactions.transactionDate, to));

    const rows = await db
      .select({
        id: schema.fuelTransactions.id,
        transactionNumber: schema.fuelTransactions.transactionNumber,
        vehicleId: schema.fuelTransactions.vehicleId,
        driverId: schema.fuelTransactions.driverId,
        tripId: schema.fuelTransactions.tripId,
        litres: schema.fuelTransactions.litres,
        rate: schema.fuelTransactions.rate,
        total: schema.fuelTransactions.total,
        odometer: schema.fuelTransactions.odometer,
        paymentType: schema.fuelTransactions.paymentType,
        date: schema.fuelTransactions.transactionDate,
        ledgerEntryId: schema.fuelTransactions.ledgerEntryId,
        estimated: schema.fuelTransactions.litresEstimated,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
      })
      .from(schema.fuelTransactions)
      .leftJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.fuelTransactions.driverId, schema.drivers.id))
      .where(and(...cond))
      .orderBy(asc(schema.fuelTransactions.transactionDate));

    // active trips per vehicle (for the "fuel without a trip" check)
    const tripRows = await db
      .select({
        id: schema.trips.id,
        vehicleId: schema.trips.vehicleId,
        driverId: schema.trips.driverId,
        distance: schema.trips.distance,
        fuelBenchmark: schema.trips.fuelBenchmark,
        revenue: schema.trips.revenue,
        status: schema.trips.status,
        start: schema.trips.departureTime,
        end: schema.trips.expectedArrival,
      })
      .from(schema.trips)
      .where(eq(schema.trips.isDeleted, false));
    const tripsByVehicle = new Map<number, typeof tripRows>();
    for (const t of tripRows) {
      if (t.vehicleId == null) continue;
      if (!tripsByVehicle.has(t.vehicleId)) tripsByVehicle.set(t.vehicleId, []);
      tripsByVehicle.get(t.vehicleId)!.push(t);
    }

    const num = (v: any) => (v == null ? 0 : parseFloat(String(v)) || 0);
    const HOUR = 36e5;

    // group fills by vehicle, ordered by time, to reconstruct legs
    const byVehicle = new Map<number, typeof rows>();
    for (const r of rows) {
      if (r.vehicleId == null) continue;
      if (!byVehicle.has(r.vehicleId)) byVehicle.set(r.vehicleId, []);
      byVehicle.get(r.vehicleId)!.push(r);
    }

    type Flag = { code: string; severity: "Low" | "Medium" | "High" | "Critical"; detail: string; detailUr?: string };
    const txnFindings: Array<{
      transactionId: number;
      transactionNumber: string;
      date: Date;
      vehicleId: number | null;
      vehicleNumber: string | null;
      driverId: number | null;
      driverName: string | null;
      litres: number;
      legKm: number | null;
      legKmpl: number | null;
      expectedLitresForLeg: number | null;
      overdrawLitresForLeg: number | null;
      flags: Flag[];
    }> = [];

    const fillDetails: Array<{ transactionId: number; legKm: number | null; legKmpl: number | null; expectedLitresForLeg: number | null; overdrawLitresForLeg: number | null; flags: Flag[] }> = [];
    const driverAgg = new Map<
      number,
      { driverId: number; driverName: string; fills: number; litres: number; litresInTank: number; spend: number; distanceKm: number; expectedLitres: number; flagged: number; critical: number }
    >();
    const vehicleAgg = new Map<
      number,
      { vehicleId: number; vehicleNumber: string; fills: number; litres: number; spend: number; distanceKm: number; expectedLitres: number; flagged: number }
    >();

    for (const [vehicleId, fills] of byVehicle) {
      for (let i = 0; i < fills.length; i++) {
        const f = fills[i];
        const prev = i > 0 ? fills[i - 1] : null;
        const litres = num(f.litres);
        const rate = num(f.rate) || (f.total && litres ? f.total / litres : 0);
        const flags: Flag[] = [];

        // leg = distance from this fill's odometer to the NEXT fill's odometer.
        // odometer is a required field on every fuel row, so a truck no one has entered a real
        // reading for stores 0 there — that's "unknown", not "hasn't moved". Treating it as real
        // made every such fill look like "0 km since the last one, so all of it is over-draw".
        const next = i + 1 < fills.length ? fills[i + 1] : null;
        let legKm: number | null = null;
        if (next && next.odometer && f.odometer) {
          legKm = next.odometer - f.odometer;
        } else if (next) {
          // no usable odometer — fall back to the truck's own GPS trail between the two fills
          legKm = await gpsDistanceKm(vehicleId, new Date(f.date), new Date(next.date));
        }
        let legKmpl: number | null = null;
        let expectedLitresForLeg: number | null = null;
        let overdrawLitresForLeg: number | null = null;
        if (legKm != null && legKm >= 0 && litres > 0) {
          legKmpl = +(legKm / litres).toFixed(2);
          expectedLitresForLeg = +(legKm / EXPECTED_KMPL).toFixed(1);
          overdrawLitresForLeg = +(litres - expectedLitresForLeg).toFixed(1);
          if (litres > expectedLitresForLeg * (1 + TOLERANCE) && overdrawLitresForLeg > 15) {
            const pct = Math.round((overdrawLitresForLeg / expectedLitresForLeg) * 100);
            flags.push({
              code: "FUEL_OVER_BENCHMARK",
              severity: pct > 60 ? "Critical" : pct > 30 ? "High" : "Medium",
              detail: `${f.estimated ? `Paid PKR ${Number(f.total || 0).toLocaleString()} (≈${litres} L at the going rate — the entry does not say the litres)` : `Drew ${litres} L`} but the ${legKm} km driven before the next fill only justifies ~${expectedLitresForLeg} L (+${pct}% / ${overdrawLitresForLeg} L over).`,
              detailUr: `${f.estimated ? `${Number(f.total || 0).toLocaleString()} روپے ادا ہوئے (تقریباً ${litres} لیٹر — اندراج میں لیٹر نہیں لکھے)` : `${litres} لیٹر ڈلوائے گئے`} مگر اگلی فل سے پہلے کے ${legKm} کلومیٹر کے لیے صرف تقریباً ${expectedLitresForLeg} لیٹر بنتے ہیں (${pct}٪ یعنی ${overdrawLitresForLeg} لیٹر زائد)۔`,
            });
          }
          if (legKmpl < 2.0) {
            flags.push({ code: "IMPLAUSIBLE_LOW_KMPL", severity: "High", detail: `Only ${legKmpl} km per litre on this leg${f.estimated ? " (litres worked out from the amount)" : ""} — well below what a loaded truck can burn; likely siphoning.`, detailUr: `اس سفر میں صرف ${legKmpl} کلومیٹر فی لیٹر${f.estimated ? " (لیٹر رقم سے نکالے گئے)" : ""} — لوڈڈ ٹرک کے لیے بہت کم؛ ڈیزل نکالے جانے کا امکان۔` });
          }
          if (legKmpl > 7.0) {
            flags.push({ code: "IMPLAUSIBLE_HIGH_KMPL", severity: "Medium", detail: `${legKmpl} km per litre on this leg — fill may be logged against the wrong vehicle, or the odometer was over-stated.`, detailUr: `اس سفر میں ${legKmpl} کلومیٹر فی لیٹر — فل غلط گاڑی کے نام لگی ہو سکتی ہے یا اوڈو میٹر بڑھا کر لکھا گیا۔` });
          }
        }

        // tank over-capacity
        if (litres > TANK && !f.estimated) {
          flags.push({ code: "TANK_OVER_CAPACITY", severity: "High", detail: `Single fill of ${litres} L exceeds the ${TANK} L tank capacity.`, detailUr: `ایک فل ${litres} لیٹر کی ہے جو ٹینک کی گنجائش ${TANK} لیٹر سے زیادہ ہے۔` });
        }

        // odometer rollback / implausible jump vs previous fill (same "0 = unknown" guard as above)
        if (prev && prev.odometer && f.odometer) {
          const d = f.odometer - prev.odometer;
          const hrs = Math.abs(new Date(f.date).getTime() - new Date(prev.date).getTime()) / HOUR;
          if (d < 0) {
            flags.push({ code: "ODOMETER_ROLLBACK", severity: "Critical", detail: `Odometer went backwards ${prev.odometer} → ${f.odometer} since the previous fill.`, detailUr: `پچھلی فل کے بعد اوڈو میٹر پیچھے چلا گیا: ${prev.odometer} ← ${f.odometer}۔` });
          } else if (d > 3000 && hrs < 24) {
            flags.push({ code: "ODOMETER_JUMP", severity: "High", detail: `Odometer jumped ${d} km in ${hrs.toFixed(1)} h — physically implausible.`, detailUr: `اوڈو میٹر ${hrs.toFixed(1)} گھنٹے میں ${d} کلومیٹر آگے بڑھا — ناممکن بات۔` });
          }
          if (hrs < 3 && prev.vehicleId === f.vehicleId && !f.ledgerEntryId && !prev.ledgerEntryId) {
            flags.push({ code: "RAPID_REFILL", severity: "High", detail: `Refuelled again only ${hrs.toFixed(1)} h after the previous fill — possible card abuse or siphoning.`, detailUr: `پچھلی فل کے صرف ${hrs.toFixed(1)} گھنٹے بعد دوبارہ ڈیزل لیا — کارڈ کا غلط استعمال یا ڈیزل نکالنے کا امکان۔` });
          }
        }

        // night refill
        const hr = new Date(f.date).getHours();
        if (!f.ledgerEntryId && (hr >= 22 || hr < 5)) {
          flags.push({ code: "NIGHT_REFILL", severity: "Low", detail: `Fill booked at ${String(hr).padStart(2, "0")}:00 — outside normal fuelling hours.`, detailUr: `فل رات ${String(hr).padStart(2, "0")}:00 بجے درج ہوئی — عام فل کے اوقات سے باہر۔` });
        }

        // fuel without a trip
        if (f.tripId == null) {
          const vt = tripsByVehicle.get(vehicleId) || [];
          const covering = vt.find((t) => {
            if (!t.start) return false;
            const s = new Date(t.start).getTime() - 12 * HOUR;
            const e = (t.end ? new Date(t.end).getTime() : new Date(t.start).getTime()) + 12 * HOUR;
            const x = new Date(f.date).getTime();
            return x >= s && x <= e;
          });
          if (!covering && vt.length > 0) {
            flags.push({ code: "FUEL_WITHOUT_TRIP", severity: "Medium", detail: `Fuel drawn with no linked trip and no active trip for ${f.vehicleNumber} around this date.`, detailUr: `ڈیزل لیا گیا مگر کوئی ٹرپ منسلک نہیں، اور ${f.vehicleNumber} کی اس تاریخ کے آس پاس کوئی چلتی ٹرپ بھی نہیں۔` });
          }
        }

        // roll-ups. Only fills that power a measurable leg (i.e. not the final
        // fill, whose fuel is still in the tank) count toward the litres-vs-
        // distance comparison — otherwise every driver looks over-drawn by
        // roughly one tank.
        const scoreable = legKm != null && legKm >= 0 && litres > 0;
        if (f.driverId != null) {
          const a =
            driverAgg.get(f.driverId) ||
            { driverId: f.driverId, driverName: f.driverName || `Driver #${f.driverId}`, fills: 0, litres: 0, litresInTank: 0, spend: 0, distanceKm: 0, expectedLitres: 0, flagged: 0, critical: 0 };
          a.fills++;
          if (scoreable) {
            a.litres += litres;
            a.spend += f.total || Math.round(litres * rate);
            a.distanceKm += legKm as number;
            a.expectedLitres += (legKm as number) / EXPECTED_KMPL;
          } else {
            a.litresInTank += litres;
          }
          if (flags.length) a.flagged++;
          if (flags.some((x) => x.severity === "Critical")) a.critical++;
          driverAgg.set(f.driverId, a);
        }
        {
          const a =
            vehicleAgg.get(vehicleId) ||
            { vehicleId, vehicleNumber: f.vehicleNumber || `Vehicle #${vehicleId}`, fills: 0, litres: 0, spend: 0, distanceKm: 0, expectedLitres: 0, flagged: 0 };
          a.fills++;
          if (scoreable) {
            a.litres += litres;
            a.spend += f.total || Math.round(litres * rate);
            a.distanceKm += legKm as number;
            a.expectedLitres += (legKm as number) / EXPECTED_KMPL;
          }
          if (flags.length) a.flagged++;
          vehicleAgg.set(vehicleId, a);
        }

        fillDetails.push({ transactionId: f.id, legKm, legKmpl, expectedLitresForLeg, overdrawLitresForLeg, flags });
        if (flags.length) {
          txnFindings.push({
            transactionId: f.id,
            transactionNumber: f.transactionNumber,
            date: f.date,
            vehicleId: f.vehicleId,
            vehicleNumber: f.vehicleNumber,
            driverId: f.driverId,
            driverName: f.driverName,
            litres,
            legKm,
            legKmpl,
            expectedLitresForLeg,
            overdrawLitresForLeg,
            flags,
          });
        }
      }
    }

    const avgRate =
      rows.length > 0
        ? rows.reduce((s, r) => s + (num(r.rate) || (r.total && num(r.litres) ? r.total / num(r.litres) : 0)), 0) / rows.length
        : 0;

    const drivers = [...driverAgg.values()]
      .map((a) => {
        const overdrawLitres = +(a.litres - a.expectedLitres).toFixed(1);
        const overdrawPct = a.expectedLitres > 0 ? Math.round((overdrawLitres / a.expectedLitres) * 100) : null;
        return {
          driverId: a.driverId,
          driverName: a.driverName,
          fills: a.fills,
          litresDrawn: +a.litres.toFixed(1), // litres that powered a measured leg
          litresInTank: +a.litresInTank.toFixed(1), // last fill(s), not yet burned — excluded from the ratio
          fuelSpend: Math.round(a.spend),
          distanceKm: Math.round(a.distanceKm),
          expectedLitres: Math.round(a.expectedLitres),
          overdrawLitres,
          overdrawPercent: overdrawPct,
          impliedKmPerLitre: a.litres > 0 ? +(a.distanceKm / a.litres).toFixed(2) : null,
          estimatedLossValue: overdrawLitres > 0 ? Math.round(overdrawLitres * (avgRate || priceNow)) : 0,
          flaggedFills: a.flagged,
          criticalFills: a.critical,
          riskLevel:
            (overdrawPct ?? 0) > 40 || a.critical > 0
              ? "High"
              : (overdrawPct ?? 0) > 15 || a.flagged > 0
              ? "Medium"
              : "Low",
        };
      })
      .sort((x, y) => y.estimatedLossValue - x.estimatedLossValue);

    const vehicles = [...vehicleAgg.values()]
      .map((a) => {
        const overdrawLitres = +(a.litres - a.expectedLitres).toFixed(1);
        return {
          vehicleId: a.vehicleId,
          vehicleNumber: a.vehicleNumber,
          fills: a.fills,
          litresDrawn: +a.litres.toFixed(1),
          fuelSpend: Math.round(a.spend),
          distanceKm: Math.round(a.distanceKm),
          expectedLitres: Math.round(a.expectedLitres),
          overdrawLitres,
          impliedKmPerLitre: a.litres > 0 ? +(a.distanceKm / a.litres).toFixed(2) : null,
          flaggedFills: a.flagged,
        };
      })
      .sort((x, y) => y.overdrawLitres - x.overdrawLitres);

    // optionally persist HIGH/CRITICAL findings as fuel alerts
    let raised = 0;
    if (RAISE) {
      for (const tf of txnFindings) {
        const worst = tf.flags.reduce((m, x) => (sevRank(x.severity) > sevRank(m.severity) ? x : m), tf.flags[0]);
        if (sevRank(worst.severity) < sevRank("High")) continue;
        if (new Date(tf.date).getTime() < Date.now() - 60 * 86400_000) continue; // older than 60 days: in the Fuel Log, not in the alerts
        const [exists] = await db
          .select({ id: schema.fuelAlerts.id })
          .from(schema.fuelAlerts)
          .where(and(eq(schema.fuelAlerts.transactionId, tf.transactionId), eq(schema.fuelAlerts.alertType, worst.code)))
          .limit(1);
        if (exists) continue;
        await db.insert(schema.fuelAlerts).values({
          alertType: worst.code,
          vehicleId: tf.vehicleId,
          driverId: tf.driverId,
          transactionId: tf.transactionId,
          severity: worst.severity,
          description: `[${tf.transactionNumber}] ${worst.detail}${worst.detailUr ? ` — ${worst.detailUr}` : ""}`,
          createdBy: userId,
        });
        raised++;
      }
      if (raised > 0) {
        SocketServer.emit("notification", {
          type: "Fuel Theft",
          title: "Fuel integrity audit",
          message: `${raised} new high-severity fuel finding(s) raised.`,
        });
      }
    }

    const totalOverdrawLitres = drivers.reduce((s, d) => s + Math.max(0, d.overdrawLitres), 0);
    return {
      params: {
        from: from?.toISOString() || null,
        to: to?.toISOString() || null,
        expectedKmPerLitre: EXPECTED_KMPL,
        tankCapacityLitres: TANK,
        tolerancePercent: TOLERANCE * 100,
        avgFuelRate: +avgRate.toFixed(2),
        alertsRaised: raised,
      },
      summary: {
        transactionsAudited: rows.length,
        flaggedTransactions: txnFindings.length,
        driversReviewed: drivers.length,
        driversHighRisk: drivers.filter((d) => d.riskLevel === "High").length,
        estimatedFuelLossLitres: +totalOverdrawLitres.toFixed(1),
        estimatedFuelLossValue: Math.round(totalOverdrawLitres * (avgRate || priceNow)),
      },
      drivers,
      vehicles,
      flaggedTransactions: txnFindings.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
      fills: fillDetails,
    };
  }
}

router.get("/integrity-audit", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await runIntegrityAudit(req.query as Record<string, string>, req.user?.id));
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

function sevRank(s: string): number {
  return { Low: 1, Medium: 2, High: 3, Critical: 4 }[s as "Low"] || 0;
}

// ---------------------------------------------------------
// MODULE 9: TRIP FUEL BUDGETS
// ---------------------------------------------------------
router.get("/budgets", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await db
      .select({
        budget: schema.fuelBudgets,
        tripNumber: schema.trips.tripNumber,
        vehicleNumber: schema.vehicles.vehicleNumber,
        driverName: schema.drivers.driverName,
      })
      .from(schema.fuelBudgets)
      .leftJoin(schema.trips, eq(schema.fuelBudgets.tripId, schema.trips.id))
      .leftJoin(schema.vehicles, eq(schema.trips.vehicleId, schema.vehicles.id))
      .leftJoin(schema.drivers, eq(schema.trips.driverId, schema.drivers.id))
      .where(eq(schema.fuelBudgets.isDeleted, false))
      .orderBy(desc(schema.fuelBudgets.createdAt));
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post("/budgets", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const data = req.body;
    const expFuel = parseFloat(data.expectedFuel || 0);
    const expCost = parseInt(data.expectedCost || 0);
    const allowance = parseInt(data.fuelAllowance || 0);
    const totalBudget = allowance + expCost;
    const variance = allowance - expCost;

    const [created] = await db
      .insert(schema.fuelBudgets)
      .values({
        tripId: parseInt(data.tripId),
        expectedFuel: String(expFuel),
        expectedCost: expCost,
        fuelAllowance: allowance,
        tripBudget: totalBudget,
        budgetVariance: variance,
        createdBy: req.user?.id,
      })
      .returning();

    await auditFuel(req, "CREATE", "fuel_budgets", created.id, null, created);
    res.status(201).json(created);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 10: FUEL FORECASTING
// ---------------------------------------------------------
router.get("/forecasting", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const predictions = await db
      .select()
      .from(schema.fuelForecasts)
      .where(eq(schema.fuelForecasts.isDeleted, false));

    if (predictions.length === 0) {
      // Dynamic forecasting calculation over PostgreSQL tables if predictions don't exist
      const overallCons = await db
        .select({
          litres: sql<number>`sum(${schema.fuelTransactions.litres})`,
        })
        .from(schema.fuelTransactions)
        .where(eq(schema.fuelTransactions.isDeleted, false));

      const litresSum = overallCons[0]?.litres || 12000;

      // Seed / populate predictions
      const seeded = [
        {
          targetType: "Overall",
          targetId: null,
          nextRefillDate: new Date(Date.now() + 5 * 24 * 36e5),
          predictedRequirementLitres: String(Math.floor(litresSum * 1.1)),
          monthlyConsumptionLitres: String(litresSum),
          accuracyScore: "0.88",
        },
        {
          targetType: "Branch",
          targetId: 1,
          nextRefillDate: new Date(Date.now() + 3 * 24 * 36e5),
          predictedRequirementLitres: "4500",
          monthlyConsumptionLitres: "4000",
          accuracyScore: "0.91",
        }
      ];

      for (const s of seeded) {
        await db.insert(schema.fuelForecasts).values(s);
      }

      const freshlySeeded = await db
        .select()
        .from(schema.fuelForecasts)
        .where(eq(schema.fuelForecasts.isDeleted, false));
      return res.json(freshlySeeded);
    }

    res.json(predictions);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 11: EXECUTIVE ANALYTICS DASHBOARD
// ---------------------------------------------------------
router.get("/analytics", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const [txnsSum] = await db
      .select({
        totalLitres: sql<number>`sum(${schema.fuelTransactions.litres})`,
        totalCost: sql<number>`sum(${schema.fuelTransactions.total})`,
        avgRate: sql<number>`avg(${schema.fuelTransactions.rate})`,
        count: sql<number>`count(${schema.fuelTransactions.id})`,
      })
      .from(schema.fuelTransactions)
      .where(eq(schema.fuelTransactions.isDeleted, false));

    const totalLitres = txnsSum?.totalLitres || 0;
    const totalCost = txnsSum?.totalCost || 0;
    const avgRate = txnsSum?.avgRate || 270;
    const count = txnsSum?.count || 0;

    // Fuel Trends (Group by Month or Day)
    const trends = await db
      .select({
        day: sql<string>`to_char(${schema.fuelTransactions.transactionDate}, 'YYYY-MM-DD')`,
        totalLitres: sql<number>`sum(${schema.fuelTransactions.litres})`,
        totalSpent: sql<number>`sum(${schema.fuelTransactions.total})`,
      })
      .from(schema.fuelTransactions)
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .groupBy(sql`to_char(${schema.fuelTransactions.transactionDate}, 'YYYY-MM-DD')`)
      .orderBy(sql`to_char(${schema.fuelTransactions.transactionDate}, 'YYYY-MM-DD')`);

    // Top Fuel Consuming Vehicles
    const topVehicles = await db
      .select({
        vehicleNumber: schema.vehicles.vehicleNumber,
        totalLitres: sql<number>`sum(${schema.fuelTransactions.litres})`,
        totalSpent: sql<number>`sum(${schema.fuelTransactions.total})`,
      })
      .from(schema.fuelTransactions)
      .innerJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .groupBy(schema.vehicles.vehicleNumber)
      .orderBy(desc(sql`sum(${schema.fuelTransactions.litres})`))
      .limit(5);

    // Theft alerts count
    const [alertsSum] = await db
      .select({
        criticalAlerts: sql<number>`count(${schema.fuelAlerts.id})`,
      })
      .from(schema.fuelAlerts)
      .where(and(eq(schema.fuelAlerts.resolved, false), eq(schema.fuelAlerts.isDeleted, false)));

    const activeTheftCount = alertsSum?.criticalAlerts || 0;

    res.json({
      summary: {
        totalLitres,
        totalCost,
        avgRate,
        txnTransactionsCount: count,
        activeTheftCount,
      },
      trends,
      topVehicles,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ---------------------------------------------------------
// MODULE 16: EXECUTIVE REPORTS ENGINE
// ---------------------------------------------------------
router.get("/reports", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const type = req.query.type as string;
    
    if (type === "register") {
      const list = await db
        .select({
          date: schema.fuelTransactions.transactionDate,
          txnNumber: schema.fuelTransactions.transactionNumber,
          vehicle: schema.vehicles.vehicleNumber,
          driver: schema.drivers.driverName,
          litres: schema.fuelTransactions.litres,
          rate: schema.fuelTransactions.rate,
          total: schema.fuelTransactions.total,
          payment: schema.fuelTransactions.paymentType,
        })
        .from(schema.fuelTransactions)
        .leftJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
        .leftJoin(schema.drivers, eq(schema.fuelTransactions.driverId, schema.drivers.id))
        .where(eq(schema.fuelTransactions.isDeleted, false))
        .orderBy(desc(schema.fuelTransactions.transactionDate));
      return res.json(list);
    }

    if (type === "theft") {
      const list = await db
        .select({
          alertType: schema.fuelAlerts.alertType,
          description: schema.fuelAlerts.description,
          severity: schema.fuelAlerts.severity,
          created: schema.fuelAlerts.createdAt,
          resolved: schema.fuelAlerts.resolved,
          vehicle: schema.vehicles.vehicleNumber,
        })
        .from(schema.fuelAlerts)
        .leftJoin(schema.vehicles, eq(schema.fuelAlerts.vehicleId, schema.vehicles.id))
        .where(eq(schema.fuelAlerts.isDeleted, false))
        .orderBy(desc(schema.fuelAlerts.createdAt));
      return res.json(list);
    }

    if (type === "tanks") {
      const list = await db
        .select({
          tankName: schema.fuelTanks.tankName,
          capacity: schema.fuelTanks.capacity,
          currentStock: schema.fuelTanks.currentStock,
          levelPercent: schema.fuelTanks.tankLevelPercent,
          leakStatus: schema.fuelTanks.leakStatus,
        })
        .from(schema.fuelTanks)
        .where(eq(schema.fuelTanks.isDeleted, false))
        .orderBy(schema.fuelTanks.tankName);
      return res.json(list);
    }

    // Default generic summary report
    const summary = await db
      .select({
        vehicle: schema.vehicles.vehicleNumber,
        litres: sql<number>`sum(${schema.fuelTransactions.litres})`,
        cost: sql<number>`sum(${schema.fuelTransactions.total})`,
      })
      .from(schema.fuelTransactions)
      .innerJoin(schema.vehicles, eq(schema.fuelTransactions.vehicleId, schema.vehicles.id))
      .where(eq(schema.fuelTransactions.isDeleted, false))
      .groupBy(schema.vehicles.vehicleNumber);

    res.json(summary);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
