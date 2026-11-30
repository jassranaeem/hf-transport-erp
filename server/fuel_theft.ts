/**
 * Theft & Security Alerts — "is diesel being stolen?" answered with PROOF.
 *
 * Every suspicious fill becomes a case that carries its evidence, in plain words and with the sum shown:
 *   the fill itself (truck, driver, trip, slip, the ledger line it came from), the GPS distance the truck really
 *   drove until its next fill (and how many GPS fixes that rests on), what that distance needs at the truck's
 *   benchmark, the litres over, their value, the fills before and after, and how often this truck / driver repeats it.
 * Nothing here is a verdict about a person: it is the maths that cannot be explained, laid out so it can be checked.
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { runIntegrityAudit } from "./fuel.ts";

const rowsOf = async (q: any) => (((await db.execute(q)) as any).rows as any[]);
const DAY = 86400_000;
const n1 = (v: number) => Math.round(v * 10) / 10;
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const SEV: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };

const SIGNAL_WEIGHT: Record<string, number> = {
  FUEL_OVER_BENCHMARK: 1.5, IMPLAUSIBLE_LOW_KMPL: 1, RAPID_REFILL: 1.5, ODOMETER_ROLLBACK: 2, ODOMETER_JUMP: 1.5,
  TANK_OVER_CAPACITY: 1.5, IMPLAUSIBLE_HIGH_KMPL: 0.5, FUEL_WITHOUT_TRIP: 0.5, NIGHT_REFILL: 0.25,
};

export const FLAG_TITLE: Record<string, string> = {
  FUEL_OVER_BENCHMARK: "More diesel than the distance needs",
  IMPLAUSIBLE_LOW_KMPL: "Far too few km per litre",
  IMPLAUSIBLE_HIGH_KMPL: "Too many km per litre (wrong truck?)",
  TANK_OVER_CAPACITY: "More than the tank holds",
  RAPID_REFILL: "Filled again within hours",
  ODOMETER_ROLLBACK: "Odometer went backwards",
  ODOMETER_JUMP: "Odometer jumped",
  NIGHT_REFILL: "Filled at night",
  FUEL_WITHOUT_TRIP: "No trip for this fill",
};

export const FLAG_TITLE_UR: Record<string, string> = {
  FUEL_OVER_BENCHMARK: "فاصلے سے زیادہ ڈیزل",
  IMPLAUSIBLE_LOW_KMPL: "فی لیٹر بہت کم کلومیٹر",
  IMPLAUSIBLE_HIGH_KMPL: "فی لیٹر بہت زیادہ کلومیٹر (غلط ٹرک؟)",
  TANK_OVER_CAPACITY: "ٹینک سے زیادہ ڈیزل",
  RAPID_REFILL: "چند گھنٹوں میں دوبارہ فل",
  ODOMETER_ROLLBACK: "اوڈو میٹر پیچھے گیا",
  ODOMETER_JUMP: "اوڈو میٹر کی چھلانگ",
  NIGHT_REFILL: "رات کو فل",
  FUEL_WITHOUT_TRIP: "اس فل کی کوئی ٹرپ نہیں",
};
type Ev = { kind: "fill" | "gps" | "math" | "pattern" | "flag"; title: string; titleUr: string; text: string; textUr: string };

export async function buildTheftCases(days: number) {
  const from = new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  const audit: any = await runIntegrityAudit({ from });
  const byFill = new Map<number, any>((audit.fills || []).map((f: any) => [f.transactionId, f]));

  const list = await rowsOf(sql`select f.id, f.transaction_number as number, to_char(f.transaction_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, f.vehicle_id, v.vehicle_number as truck,
      f.driver_id, d.driver_name as driver, f.trip_id, t.trip_number as trip, f.litres::float as litres, f.rate::float as rate, f.total, f.odometer, f.invoice_number as slip,
      f.litres_estimated as estimated, f.ledger_entry_id, le.ledger_id, le.description as ledger_description, f.payment_type as payment
    from fuel_transactions f
    left join vehicles v on v.id = f.vehicle_id left join drivers d on d.id = f.driver_id left join trips t on t.id = f.trip_id
    left join truck_ledger_entries le on le.id = f.ledger_entry_id
    where not f.is_deleted and f.transaction_date >= ${from}::timestamp and f.vehicle_id is not null
    order by f.vehicle_id, f.transaction_date, f.id`);

  const perTruck = new Map<number, any[]>();
  for (const r of list) {
    const k = Number(r.vehicle_id);
    if (!perTruck.has(k)) perTruck.set(k, []);
    perTruck.get(k)!.push(r);
  }
  const truckAgg = new Map<number, any>((audit.vehicles || []).map((v: any) => [v.vehicleId, v]));
  const driverAgg = new Map<number, any>((audit.drivers || []).map((d: any) => [d.driverId, d]));
  const expKmpl = audit.params?.expectedKmPerLitre ?? 3.5;
  const tol = audit.params?.tolerancePercent ?? 12;
  const rateAvg = audit.params?.avgFuelRate || 0;

  // flagged fills (Medium and worse), with their neighbours
  const flaggedIds = new Set<number>();
  for (const r of list) {
    const a = byFill.get(Number(r.id));
    if (a?.flags?.some((f: any) => (SEV[f.severity] || 0) >= 2)) flaggedIds.add(Number(r.id));
  }
  const flaggedPerTruck = new Map<number, number>();
  const flaggedPerDriver = new Map<number, number>();
  for (const r of list) {
    if (!flaggedIds.has(Number(r.id))) continue;
    flaggedPerTruck.set(Number(r.vehicle_id), (flaggedPerTruck.get(Number(r.vehicle_id)) || 0) + 1);
    if (r.driver_id) flaggedPerDriver.set(Number(r.driver_id), (flaggedPerDriver.get(Number(r.driver_id)) || 0) + 1);
  }

  const cases: any[] = [];
  for (const [vid, fills] of perTruck) {
    for (let i = 0; i < fills.length; i++) {
      const r = fills[i];
      const id = Number(r.id);
      if (!flaggedIds.has(id)) continue;
      const a = byFill.get(id);
      const prev = i > 0 ? fills[i - 1] : null;
      const next = i + 1 < fills.length ? fills[i + 1] : null;
      const flags: Array<{ code: string; severity: string; detail: string }> = a.flags;
      const worst = flags.reduce((m, f) => Math.max(m, SEV[f.severity] || 0), 0);
      const litres = Number(r.litres);
      const rate = Number(r.rate) || rateAvg;

      // how many GPS fixes the distance rests on
      let gpsPoints: number | null = null;
      if (next) {
        const [g] = await rowsOf(sql`select count(*)::int c from vehicle_positions where vehicle_id = ${vid} and recorded_at >= ${r.ts}::timestamptz and recorded_at <= ${next.ts}::timestamptz`);
        gpsPoints = Number(g?.c ?? 0);
      }

      const tAgg = truckAgg.get(vid);
      const dAgg = r.driver_id ? driverAgg.get(Number(r.driver_id)) : null;
      const over = a.overdrawLitresForLeg != null && a.overdrawLitresForLeg > 0 ? a.overdrawLitresForLeg : 0;
      const overValue = Math.round(over * rate);

      // the evidence, in the order a person would check it — every line in English and in Urdu
      const ev: Ev[] = [];
      const dd = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
      ev.push({
        kind: "fill",
        title: "The fill",
        titleUr: "یہ فل",
        text: `${r.truck} took ${r.estimated ? "about " : ""}${n1(litres)} L for PKR ${n0(r.total)} on ${dd(r.ts)}` +
          `${r.slip ? `, slip ${r.slip}` : ""}${r.driver ? `, driver ${r.driver}` : ", no driver recorded"}${r.trip ? `, trip ${r.trip}` : ", no trip"}.` +
          `${r.estimated ? " The entry does not state the litres, so they are worked out from the amount at the diesel price of that day." : ""}` +
          `${r.ledger_description ? ` Written in the truck ledger as: “${String(r.ledger_description).slice(0, 140)}”.` : ""}`,
        textUr: `${r.truck} نے ${dd(r.ts)} کو ${n0(r.total)} روپے میں ${r.estimated ? "تقریباً " : ""}${n1(litres)} لیٹر ڈیزل لیا` +
          `${r.slip ? `، سلپ ${r.slip}` : ""}${r.driver ? `، ڈرائیور ${r.driver}` : "، ڈرائیور درج نہیں"}${r.trip ? `، ٹرپ ${r.trip}` : "، کوئی ٹرپ نہیں"}۔` +
          `${r.estimated ? " اندراج میں لیٹر نہیں لکھے، اس لیے لیٹر اس دن کے ڈیزل ریٹ سے رقم کو تقسیم کر کے نکالے گئے ہیں۔" : ""}` +
          `${r.ledger_description ? ` ٹرک کھاتے میں یوں لکھا ہے: “${String(r.ledger_description).slice(0, 140)}”۔` : ""}`,
      });
      if (a.legKm != null && next) {
        const lowMove = a.legKm < 20 && litres > 100;
        const fewFixes = gpsPoints != null && gpsPoints < 5;
        ev.push({
          kind: "gps",
          title: "What the GPS saw",
          titleUr: "جی پی ایس نے کیا دیکھا",
          text: `Between this fill and the next one (${dd(next.ts)}, ${n1(Number(next.litres))} L) the truck drove ${n1(a.legKm)} km` +
            `${gpsPoints != null ? ` — measured from ${gpsPoints} GPS fix${gpsPoints === 1 ? "" : "es"}` : ""}.` +
            `${lowMove ? " The truck hardly moved, yet a full tank was bought." : ""}` +
            `${fewFixes ? " (Few GPS fixes: the real distance may be longer — check the truck's trail before concluding.)" : ""}`,
          textUr: `اس فل اور اگلی فل (${dd(next.ts)}، ${n1(Number(next.litres))} لیٹر) کے درمیان ٹرک نے ${n1(a.legKm)} کلومیٹر سفر کیا` +
            `${gpsPoints != null ? ` — یہ ${gpsPoints} جی پی ایس پوائنٹس سے ناپا گیا` : ""}۔` +
            `${lowMove ? " ٹرک ہلا تک نہیں، پھر بھی پورا ٹینک خریدا گیا۔" : ""}` +
            `${fewFixes ? " (جی پی ایس پوائنٹس کم ہیں: اصل فاصلہ زیادہ ہو سکتا ہے — نتیجہ نکالنے سے پہلے ٹرک کی ٹریل دیکھ لیں۔)" : ""}`,
        });
      } else if (!next) {
        ev.push({
          kind: "gps",
          title: "What the GPS saw",
          titleUr: "جی پی ایس نے کیا دیکھا",
          text: "This is the truck's latest fill, so there is no next fill yet to measure the distance against.",
          textUr: "یہ ٹرک کی تازہ ترین فل ہے، اس لیے فاصلہ ناپنے کے لیے ابھی اگلی فل موجود نہیں۔",
        });
      }
      if (a.legKm != null && a.expectedLitresForLeg != null) {
        ev.push({
          kind: "math",
          title: "The sum",
          titleUr: "حساب",
          text: `${n1(a.legKm)} km ÷ ${expKmpl} km per litre = ${a.expectedLitresForLeg} L needed. Drawn ${n1(litres)} L. ` +
            `${over > 0 ? `${n1(litres)} − ${a.expectedLitresForLeg} = ${over} L more than the road needed (≈ PKR ${n0(overValue)} at Rs ${n0(rate)}/L). Allowed margin is ${tol}%.` : "Within the allowed margin."} ` +
            `Result on this leg: ${a.legKmpl} km per litre.`,
          textUr: `${n1(a.legKm)} کلومیٹر ÷ ${expKmpl} کلومیٹر فی لیٹر = ${a.expectedLitresForLeg} لیٹر درکار۔ ڈلوائے ${n1(litres)} لیٹر۔ ` +
            `${over > 0 ? `${n1(litres)} − ${a.expectedLitresForLeg} = ${over} لیٹر سڑک کی ضرورت سے زیادہ (تقریباً ${n0(overValue)} روپے، ${n0(rate)} روپے فی لیٹر کے حساب سے)۔ اجازت شدہ گنجائش ${tol}٪ ہے۔` : "اجازت شدہ گنجائش کے اندر ہے۔"} ` +
            `اس سفر کا نتیجہ: ${a.legKmpl} کلومیٹر فی لیٹر۔`,
        });
      }
      for (const f of flags) {
        if ((SEV[f.severity] || 0) < 2) continue;
        ev.push({ kind: "flag", title: FLAG_TITLE[f.code] || f.code, titleUr: FLAG_TITLE_UR[f.code] || "", text: f.detail, textUr: (f as any).detailUr || "" });
      }
      if (prev) {
        const hrs = (new Date(r.ts).getTime() - new Date(prev.ts).getTime()) / 36e5;
        if (hrs < 48) {
          const gapEn = hrs < 1 ? "less than an hour" : `${n1(hrs)} h`;
          const gapUr = hrs < 1 ? "ایک گھنٹے سے بھی کم" : `${n1(hrs)} گھنٹے`;
          ev.push({
            kind: "pattern",
            title: "The fill before",
            titleUr: "اس سے پہلے کی فل",
            text: `${dd(prev.ts)}: ${n1(Number(prev.litres))} L, ${gapEn} earlier.`,
            textUr: `${dd(prev.ts)}: ${n1(Number(prev.litres))} لیٹر، ${gapUr} پہلے۔`,
          });
        }
      }
      const sameTruck = flaggedPerTruck.get(vid) || 0;
      if (tAgg && tAgg.distanceKm > 0) {
        ev.push({
          kind: "pattern",
          title: `${r.truck} over the last ${days} days`,
          titleUr: `${r.truck} — پچھلے ${days} دن`,
          text: `${tAgg.fills} fills, ${n0(tAgg.litresDrawn)} L drawn against ${n0(tAgg.distanceKm)} km driven = ${tAgg.impliedKmPerLitre} km per litre (the road needed ${n0(tAgg.expectedLitres)} L, ${tAgg.overdrawLitres > 0 ? `${n0(tAgg.overdrawLitres)} L more was drawn` : "no more was drawn"}). ${sameTruck} fill${sameTruck === 1 ? "" : "s"} of this truck ${sameTruck === 1 ? "is" : "are"} flagged.`,
          textUr: `${tAgg.fills} فل، ${n0(tAgg.distanceKm)} کلومیٹر کے مقابلے میں ${n0(tAgg.litresDrawn)} لیٹر ڈیزل = ${tAgg.impliedKmPerLitre} کلومیٹر فی لیٹر (سڑک کو ${n0(tAgg.expectedLitres)} لیٹر چاہیے تھے، ${tAgg.overdrawLitres > 0 ? `${n0(tAgg.overdrawLitres)} لیٹر زیادہ لیا گیا` : "زیادہ نہیں لیا گیا"})۔ اس ٹرک کی ${sameTruck} فل مشکوک ہیں۔`,
        });
      }
      if (dAgg && r.driver_id) {
        const sameDriver = flaggedPerDriver.get(Number(r.driver_id)) || 0;
        ev.push({
          kind: "pattern",
          title: `${r.driver} over the last ${days} days`,
          titleUr: `${r.driver} — پچھلے ${days} دن`,
          text: `${dAgg.fills} fills, ${n0(dAgg.litresDrawn)} L drawn for ${n0(dAgg.distanceKm)} km (${dAgg.impliedKmPerLitre ?? "—"} km per litre); ${sameDriver} flagged fill${sameDriver === 1 ? "" : "s"}.`,
          textUr: `${dAgg.fills} فل، ${n0(dAgg.distanceKm)} کلومیٹر کے لیے ${n0(dAgg.litresDrawn)} لیٹر (${dAgg.impliedKmPerLitre ?? "—"} کلومیٹر فی لیٹر)؛ ${sameDriver} فل مشکوک۔`,
        });
      }

      // how strong is it: independent signals add up; GPS backing counts, an estimate counts against
      let score = flags.reduce((s, f) => s + ((SEV[f.severity] || 0) >= 2 ? SIGNAL_WEIGHT[f.code] ?? 0.5 : 0), 0);
      if (a.legKm != null && gpsPoints != null && gpsPoints >= 10 && over > 0) score += 1;
      if (sameTruck >= 3) score += 0.5;
      if (r.estimated) score -= 1;
      const strength = score >= 3 ? "Strong evidence" : score >= 1.5 ? "Probable" : "Needs checking";

      cases.push({
        id,
        number: r.number,
        date: r.ts,
        truck: r.truck,
        vehicleId: vid,
        driver: r.driver || null,
        driverId: r.driver_id ? Number(r.driver_id) : null,
        trip: r.trip || null,
        litres: n1(litres),
        litresEstimated: !!r.estimated,
        amount: Number(r.total),
        rate: Math.round(rate),
        slip: r.slip || null,
        payment: r.payment,
        source: r.ledger_entry_id ? "truck_ledger" : String(r.number || "").startsWith("FT-") ? "trip_desk" : "typed",
        ledgerId: r.ledger_id ? Number(r.ledger_id) : null,
        ledgerEntryId: r.ledger_entry_id ? Number(r.ledger_entry_id) : null,
        severity: worst >= 4 ? "Critical" : worst === 3 ? "High" : "Medium",
        strength,
        score: Math.round(score * 10) / 10,
        legKm: a.legKm != null ? n1(a.legKm) : null,
        legKmpl: a.legKmpl ?? null,
        expectedLitres: a.expectedLitresForLeg ?? null,
        overLitres: over,
        overValue,
        gpsPoints,
        flags: flags.map((f) => ({ ...f, title: FLAG_TITLE[f.code] || f.code, titleUr: FLAG_TITLE_UR[f.code] || "" })),
        evidence: ev,
      });
    }
  }
  cases.sort((a, b) => b.score - a.score || (b.date > a.date ? 1 : -1));

  const trucks = [...truckAgg.values()].map((t: any) => ({
    ...t,
    flagged: flaggedPerTruck.get(t.vehicleId) || 0,
    overValue: Math.round(Math.max(0, t.overdrawLitres) * (rateAvg || 0)),
  })).filter((t) => t.fills > 0).sort((a, b) => b.overValue - a.overValue || b.flagged - a.flagged);
  const drivers = (audit.drivers || []).map((d: any) => ({ ...d, flagged: flaggedPerDriver.get(d.driverId) || 0 })).sort((a: any, b: any) => b.estimatedLossValue - a.estimatedLossValue);

  return {
    days,
    params: audit.params,
    summary: {
      cases: cases.length,
      strong: cases.filter((c) => c.strength === "Strong evidence").length,
      probable: cases.filter((c) => c.strength === "Probable").length,
      check: cases.filter((c) => c.strength === "Needs checking").length,
      overLitres: n1(cases.reduce((s, c) => s + c.overLitres, 0)),
      overValue: cases.reduce((s, c) => s + c.overValue, 0),
      fillsChecked: audit.summary?.transactionsAudited ?? 0,
    },
    cases,
    trucks,
    drivers,
  };
}
