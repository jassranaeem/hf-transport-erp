/**
 * Workshop · گاڑی کا خرچہ — what the trucks cost in the workshop, picked up by itself from the truck ledgers.
 *
 * Nobody types anything here. A truck ledger row of the kind Tyre, Parts bill, Garage, Mobil oil or Battery IS a
 * workshop expense; this lists them all with their truck, adds them up (per kind, per month, per truck, per 1,000 km
 * of GPS distance) and raises the things a person would want to look at: the same bill entered twice, tyres or oil or a
 * battery bought again too soon, an amount far above what that kind usually costs.
 *
 *   GET /api/workshop?from=&to=       the entries with their checks, the kind of work, the jobs and whether each job's cost is usual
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

// ---- what kind of work it was, and where ----------------------------------------------------------------------------
// The ledger line says it in the clerk's words: "Dawood Online TLD 918 Gadi engine Marmat Kharcha Baghwan TO Shah Fahad Autos".
// The words before “TO” say what was done; the name after “TO” is the garage / shop.
export interface WorkType { id: string; en: string; ur: string; re: RegExp | null }
export const WORK_TYPES: WorkType[] = [
  { id: "oil", en: "Mobil oil / filters", ur: "موبل آئل / فلٹر", re: /mobil|engine oil|oil change|filter|grease|\boil\b/i },
  { id: "engine", en: "Engine repair", ur: "انجن کی مرمت", re: /engine|ingine|inginn|injan|piston|liner|crank|gasket|turbo|overhaul|over haul|head\b/i },
  { id: "transmission", en: "Gearbox / clutch / axle", ur: "گیئر باکس / کلچ / ایکسل", re: /gear ?box|clutch|differential|axle|cardan|crown|pinion|transmission|propeller/i },
  { id: "brakes", en: "Brakes", ur: "بریک", re: /brake|break|lining|drum|chamber/i },
  { id: "suspension", en: "Springs / suspension", ur: "اسپرنگ / سسپنشن", re: /spring|patta|shock|leaf|bush|suspension|hanger/i },
  { id: "electrical", en: "Electrical", ur: "بجلی کا کام", re: /starter|selfa|dynamo|alternator|wiring|electric|wire|bulb|light|horn|sensor/i },
  { id: "cooling", en: "Radiator / cooling", ur: "ریڈی ایٹر / کولنگ", re: /radiator|cooling|water pump|fan belt|coolant/i },
  { id: "body", en: "Body / chassis / welding", ur: "باڈی / چیسز / ویلڈنگ", re: /dent|paint|body|weld|chassis|silencer|door|glass|seat|cabin|bumper|tarpal|tarpaulin/i },
  { id: "tyres", en: "Tyres", ur: "ٹائر", re: /tyre|tire|tayar|tyer|puncture|\brim\b|tube|flap/i },
  { id: "battery", en: "Battery", ur: "بیٹری", re: /batter|bettery|battry/i },
  { id: "parts", en: "Spare parts (not said what for)", ur: "پرزے (استعمال نہیں لکھا)", re: null },
  { id: "general", en: "General repair", ur: "عام مرمت", re: null },
];
const WORK_BY_ID = new Map(WORK_TYPES.map((w) => [w.id, w]));
// a repair written under another kind (Other / online transfer) is picked up only when the words are clearly a repair
const REPAIR_WORDS = "marmat|maromat|marammat|repair|engine|ingine|gearbox|gear box|clutch|brake|spring|radiator|denting|painting|welding|chassis|silencer|axle|bearing|starter|dynamo|alternator|turbo|differential|puncture|mistri|garage|workshop";
const NOT_REPAIR = /diesel|petrol|tankhw|salary|freight|kiray|kiraya/i;

/** words before “TO”, and the garage after it */
export function splitDescription(description: string): { narrative: string; vendor: string | null } {
  const m = description.match(/^(.*?)\s+to\s+(.+)$/i);
  const narrative = (m ? m[1] : description).trim();
  const vendor = m ? m[2].replace(/[.,;:\s]+$/g, "").replace(/\s+\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/, "").trim() : null;
  return { narrative, vendor: vendor && vendor.length >= 3 ? vendor : null };
}

export function workOf(category: string, narrative: string): string {
  if (category === "Tyre") return "tyres";
  if (category === "Battery") return "battery";
  if (category === "MobilOil") return "oil";
  for (const w of WORK_TYPES) if (w.re && w.re.test(narrative)) return w.id;
  return category === "PartsBill" ? "parts" : "general";
}

const PLATE = /\b[A-Z]{2,3}[\s-]?\d{3,4}\b/g;
const manyTrucks = (text: string) => new Set((text.toUpperCase().match(PLATE) || []).map((p) => p.replace(/[\s-]/g, ""))).size >= 3;

interface Flag { code: string; level: "amber" | "info"; text: string; textUr: string }
interface Entry {
  id: number; ledgerId: number; date: string; category: string; description: string; paid: number; method: string | null;
  key: string; vehicleId: number | null; truck: string; flags: Flag[];
  work: string; vendor: string | null; byWords: boolean; job?: JobInfo;
}
export interface JobInfo {
  id: string; work: string; workEn: string; workUr: string; vendor: string | null; total: number; payments: number; first: string; last: string;
  verdict: "usual" | "low" | "high" | "very_high" | "undescribed" | "unknown"; ratio: number | null;
  peers: { n: number; p25: number; median: number; p75: number } | null;
  en: string; ur: string;
}

async function loadEntries(): Promise<Entry[]> {
  const list = await rowsOf(sql`select e.id, e.ledger_id, to_char(e.entry_date, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as ts, e.category, e.description, e.paid, e.method, l.registration,
      coalesce(l.vehicle_id, (select v.id from vehicles v where not v.is_deleted
        and regexp_replace(upper(v.vehicle_number), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(l.registration), '[^A-Z0-9]', '', 'g') order by v.id limit 1)) as vehicle_id
    from truck_ledger_entries e join truck_ledgers l on l.id = e.ledger_id
    where e.paid > 0 and not e.is_deleted and not l.is_deleted and e.entry_date is not null
      and (e.category = any(${`{${WORKSHOP_CATS.join(",")}}`}::text[])
        or (e.category in ('Other', 'OnlineTransfer') and regexp_replace(e.description, '\\s+to\\s+.*$', '', 'i') ~* ${REPAIR_WORDS}))
    order by e.entry_date, e.id`);
  const names = new Map<number, string>();
  const vids = [...new Set(list.filter((r) => r.vehicle_id).map((r) => Number(r.vehicle_id)))];
  if (vids.length) for (const v of await rowsOf(sql`select id, vehicle_number from vehicles where id = any(${`{${vids.join(",")}}`}::int[])`)) names.set(Number(v.id), String(v.vehicle_number));
  const out: Entry[] = [];
  for (const r of list) {
    const description = String(r.description || "");
    const inKind = (WORKSHOP_CATS as readonly string[]).includes(String(r.category));
    if (!inKind && NOT_REPAIR.test(description)) continue;
    const { narrative, vendor } = splitDescription(description);
    const vid = r.vehicle_id ? Number(r.vehicle_id) : null;
    const truck = (vid && names.get(vid)) || String(r.registration || "—");
    const category = inKind ? String(r.category) : "Garage";
    out.push({
      id: Number(r.id), ledgerId: Number(r.ledger_id), date: String(r.ts), category, description, paid: Number(r.paid), method: r.method || null,
      key: vid ? `v${vid}` : `r${truck}`, vehicleId: vid, truck, flags: [], work: workOf(category, narrative), vendor, byWords: !inKind,
    });
  }
  return out;
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY);
const dd = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

const JOB_GAP_DAYS = 45; // payments for the same work on the same truck within this many days are one job
const MIN_PEERS = 3;
// work that is repeated only when the first job was not right (or the truck is being drained): flagged when it comes again soon
const REPEAT_DAYS: Record<string, number> = { engine: 180, transmission: 180, brakes: 60, suspension: 90, electrical: 60, cooling: 60 };

/** Group the payments into jobs and judge every job against the earlier jobs of the same kind of work. */
function judgeJobs(all: Entry[]): JobInfo[] {
  const jobs: Array<JobInfo & { entries: Entry[]; key: string }> = [];
  const open = new Map<string, number>(); // truck|work -> index of the latest job
  for (const e of all) {
    const k = `${e.key}|${e.work}`;
    const idx = open.get(k);
    const j = idx != null ? jobs[idx] : null;
    if (j && daysBetween(j.last, e.date) <= JOB_GAP_DAYS && (!j.vendor || !e.vendor || j.vendor.toLowerCase() === e.vendor.toLowerCase())) {
      j.entries.push(e);
      j.total += e.paid;
      j.payments++;
      j.last = e.date;
      j.vendor = j.vendor || e.vendor;
      continue;
    }
    const w = WORK_BY_ID.get(e.work)!;
    jobs.push({ id: `${e.key}|${e.work}|${e.date.slice(0, 10)}|${e.id}`, key: e.key, work: e.work, workEn: w.en, workUr: w.ur, vendor: e.vendor, total: e.paid, payments: 1, first: e.date, last: e.date, verdict: "unknown", ratio: null, peers: null, en: "", ur: "", entries: [e] });
    open.set(k, jobs.length - 1);
  }
  const byWork = new Map<string, Array<(typeof jobs)[number]>>();
  for (const j of jobs) byWork.set(j.work, [...(byWork.get(j.work) || []), j]);

  for (const j of jobs) {
    const text = j.entries.map((e) => e.description).join(" ");
    const pay = j.payments > 1 ? ` (${j.payments} payments)` : "";
    const payUr = j.payments > 1 ? ` (${j.payments} ادائیگیاں)` : "";
    const who = j.vendor ? ` at ${j.vendor}` : "";
    const whoUr = j.vendor ? ` — ${j.vendor} سے` : "";
    if (manyTrucks(text)) {
      j.en = `${j.workEn}${who}: PKR ${n0(j.total)}${pay}. This bill covers several trucks, so it cannot be compared with a single-truck job.`;
      j.ur = `${j.workUr}${whoUr}: ${n0(j.total)} روپے${payUr}۔ یہ بل کئی ٹرکوں کا ہے، اس لیے ایک ٹرک کے کام سے موازنہ نہیں ہو سکتا۔`;
      continue;
    }
    const peerTotals = (byWork.get(j.work) || []).filter((o) => o !== j && !manyTrucks(o.entries.map((e) => e.description).join(" "))).map((o) => o.total).sort((a, b) => a - b);
    // an entry that does not say what the work was ("garage", "parts bill") cannot be judged by what that work usually costs:
    // it is only said when the amount is far above an ordinary small bill, and the clerk is asked to write the work
    if (j.work === "parts" || j.work === "general") {
      const med0 = quantile(peerTotals, 0.5);
      if (peerTotals.length >= MIN_PEERS && j.total >= 100000 && j.total > med0 * 5) {
        j.verdict = "undescribed";
        j.ratio = Math.round((j.total / med0) * 10) / 10;
        j.en = `${j.workEn}${who}: PKR ${n0(j.total)}${pay}. That is ${j.ratio}× an ordinary ${j.work === "parts" ? "parts" : "garage"} bill (the middle is PKR ${n0(med0)}), and the entry does not say what work was done. Write the work in the ledger (for example “engine marmat”, “gearbox”, “springs”) and the system will check whether the cost is right.`;
        j.ur = `${j.workUr}${whoUr}: ${n0(j.total)} روپے${payUr}۔ یہ ایک عام ${j.work === "parts" ? "پرزوں" : "گیراج"} کے بل (درمیانی ${n0(med0)} روپے) سے ${j.ratio} گنا ہے، اور اندراج میں یہ نہیں لکھا کہ کیا کام ہوا۔ کھاتے میں کام لکھ دیں (مثلاً “engine marmat”، “gearbox”، “springs”) تو سسٹم بتا دے گا کہ خرچہ ٹھیک ہے یا نہیں۔`;
      } else {
        j.en = `${j.workEn}${who}: PKR ${n0(j.total)}${pay}. The entry does not say what work was done, so its cost cannot be judged. Write the work in the ledger (for example “engine marmat”) so it can be checked.`;
        j.ur = `${j.workUr}${whoUr}: ${n0(j.total)} روپے${payUr}۔ اندراج میں کام نہیں لکھا، اس لیے خرچے کی جانچ نہیں ہو سکتی۔ کھاتے میں کام لکھ دیں (مثلاً “engine marmat”) تاکہ جانچ ہو سکے۔`;
      }
      continue;
    }
    if (peerTotals.length < MIN_PEERS) {
      j.en = `${j.workEn}${who}: PKR ${n0(j.total)}${pay}. Only ${peerTotals.length} earlier job${peerTotals.length === 1 ? "" : "s"} of this kind — too few to say if the cost is usual. Ask ${j.vendor || "the garage"} for the bill with parts and labour listed.`;
      j.ur = `${j.workUr}${whoUr}: ${n0(j.total)} روپے${payUr}۔ اس قسم کے پہلے صرف ${peerTotals.length} کام ہیں — اتنے کم کہ لاگت کے بارے میں کچھ کہا نہیں جا سکتا۔ ${j.vendor || "گیراج"} سے پرزوں اور مزدوری کی تفصیل والا بل مانگیں۔`;
      continue;
    }
    const p25 = quantile(peerTotals, 0.25);
    const med = quantile(peerTotals, 0.5);
    const p75 = quantile(peerTotals, 0.75);
    const ratio = med > 0 ? j.total / med : null;
    j.peers = { n: peerTotals.length, p25, median: med, p75 };
    j.ratio = ratio == null ? null : Math.round(ratio * 10) / 10;
    const few = peerTotals.length < 6;
    // a job is "high" only when it is well above the earlier ones: over 2× the middle and above most of them; "very high" over 3×
    if (ratio != null && j.total > Math.max(p75, med * 1.5) && ratio > 3) j.verdict = "very_high";
    else if (ratio != null && j.total > Math.max(p75, med * 1.5) && ratio >= 2) j.verdict = "high";
    else if (ratio != null && j.total < Math.min(p25, med * 0.5)) j.verdict = "low";
    else j.verdict = "usual";
    const head = `${j.workEn}${who}: PKR ${n0(j.total)}${pay}.`;
    const headUr = `${j.workUr}${whoUr}: ${n0(j.total)} روپے${payUr}۔`;
    const range = `Earlier ${j.workEn.toLowerCase()} jobs on ${peerTotals.length} occasion${peerTotals.length === 1 ? "" : "s"}: the middle cost PKR ${n0(med)}, most between PKR ${n0(p25)} and ${n0(p75)}.`;
    const rangeUr = `پہلے ${peerTotals.length} بار ${j.workUr} پر درمیانی خرچہ ${n0(med)} روپے رہا، زیادہ تر ${n0(p25)} سے ${n0(p75)} روپے کے بیچ۔`;
    const x = ratio != null ? ratio.toFixed(1) : "—";
    const fewEn = few ? " (few jobs to compare — treat as a guide)" : "";
    const fewUr = few ? " (موازنے کے لیے کام کم ہیں — اندازہ سمجھیں)" : "";
    if (j.verdict === "very_high") {
      j.en = `${head} ${range} This job is ${x}× the middle — VERY HIGH. Get the garage's itemised bill and see the old parts before it is accepted.${fewEn}`;
      j.ur = `${headUr} ${rangeUr} یہ کام درمیانی خرچے سے ${x} گنا ہے — بہت زیادہ۔ قبول کرنے سے پہلے گیراج سے تفصیلی بل لیں اور پرانے پرزے دیکھیں۔${fewUr}`;
    } else if (j.verdict === "high") {
      j.en = `${head} ${range} This job is ${x}× the middle — HIGH. Check the bill.${fewEn}`;
      j.ur = `${headUr} ${rangeUr} یہ کام درمیانی خرچے سے ${x} گنا ہے — زیادہ۔ بل دیکھ لیں۔${fewUr}`;
    } else if (j.verdict === "low") {
      j.en = `${head} ${range} This is less than usual (${x}× the middle) — check it was the whole job.${fewEn}`;
      j.ur = `${headUr} ${rangeUr} یہ معمول سے کم ہے (درمیانی خرچے کا ${x} گنا) — دیکھ لیں کہ پورا کام ہوا یا نہیں۔${fewUr}`;
    } else {
      j.en = `${head} ${range} This job is in the usual range (${x}× the middle).${fewEn}`;
      j.ur = `${headUr} ${rangeUr} یہ کام عام حد کے اندر ہے (درمیانی خرچے کا ${x} گنا)۔${fewUr}`;
    }
  }

  // a garage that charges well above the others for the same kind of work
  const vendorNote = new Map<string, { en: string; ur: string }>();
  for (const [work, list] of byWork) {
    const withV = list.filter((j) => j.vendor && !manyTrucks(j.entries.map((e) => e.description).join(" ")));
    const byV = new Map<string, number[]>();
    for (const j of withV) byV.set(j.vendor!.toLowerCase(), [...(byV.get(j.vendor!.toLowerCase()) || []), j.total]);
    for (const [v, totals] of byV) {
      if (totals.length < 3) continue;
      const others = withV.filter((j) => j.vendor!.toLowerCase() !== v).map((j) => j.total);
      if (others.length < MIN_PEERS) continue;
      const r = median(totals) / (median(others) || 1);
      if (r >= 1.6) {
        const name = withV.find((j) => j.vendor!.toLowerCase() === v)!.vendor!;
        const w = WORK_BY_ID.get(work)!;
        vendorNote.set(`${work}|${v}`, { en: `${name}'s ${w.en.toLowerCase()} jobs cost ${r.toFixed(1)}× what other garages charged (middle PKR ${n0(median(totals))} against ${n0(median(others))}).`, ur: `${name} کے ${w.ur} کے کام دوسرے گیراجوں سے ${r.toFixed(1)} گنا مہنگے ہیں (درمیانی ${n0(median(totals))} روپے، دوسروں کے ${n0(median(others))})۔` });
      }
    }
  }

  // attach to the entries: the verdict on the job's biggest payment, the repeat check on its first
  for (const j of jobs) {
    const { entries, key: _k, ...info } = j as any;
    const vn = j.vendor ? vendorNote.get(`${j.work}|${j.vendor.toLowerCase()}`) : null;
    if (vn) { info.en += ` ${vn.en}`; info.ur += ` ${vn.ur}`; }
    for (const e of entries as Entry[]) e.job = info as JobInfo;
    const big = (entries as Entry[]).reduce((a, b) => (b.paid > a.paid ? b : a));
    if (info.verdict === "high" || info.verdict === "very_high") big.flags.push({ code: "COSTLY_JOB", level: "amber", text: `${info.workEn}: PKR ${n0(info.total)} is ${info.ratio}× the usual (middle PKR ${n0(info.peers!.median)}) — check the bill`, textUr: `${info.workUr}: ${n0(info.total)} روپے معمول سے ${info.ratio} گنا ہیں (درمیانی ${n0(info.peers!.median)} روپے) — بل دیکھیں` });
    else if (info.verdict === "undescribed") big.flags.push({ code: "UNDESCRIBED", level: "amber", text: `PKR ${n0(info.total)} (${info.ratio}× an ordinary bill) and the entry does not say what work was done — write the work in the ledger so the cost can be checked`, textUr: `${n0(info.total)} روپے (عام بل سے ${info.ratio} گنا) اور اندراج میں کام نہیں لکھا — کھاتے میں کام لکھیں تاکہ خرچے کی جانچ ہو سکے` });
    else if (vn && info.verdict !== "unknown") big.flags.push({ code: "DEAR_GARAGE", level: "amber", text: vn.en, textUr: vn.ur });
  }
  // the same work again soon on the same truck
  const lastJob = new Map<string, (typeof jobs)[number]>();
  for (const j of jobs) {
    const days = REPEAT_DAYS[j.work];
    const prev = lastJob.get(`${j.key}|${j.work}`);
    if (prev && days) {
      const gap = daysBetween(prev.last, j.first);
      if (gap < days) {
        const f = j.entries[0];
        f.flags.push({ code: "REPEAT_WORK", level: "amber", text: `${j.workEn} on this truck again only ${gap} days after the last one (${dd(prev.last)}, PKR ${n0(prev.total)}) — was that job done properly?`, textUr: `اس ٹرک پر ${j.workUr} پچھلے کام (${dd(prev.last)}، ${n0(prev.total)} روپے) کے صرف ${gap} دن بعد دوبارہ — کیا وہ کام ٹھیک ہوا تھا؟` });
      }
    }
    lastJob.set(`${j.key}|${j.work}`, j);
  }
  return jobs.map(({ entries: _e, key: _k, ...info }) => info as JobInfo);
}

const KIND_AGAIN: Record<string, { days: number; text: (d: number) => string; ur: (d: number) => string }> = {
  MobilOil: { days: 14, text: (d) => `Mobil oil paid for again only ${d} days after the last oil entry of this truck — oil is not changed that often`, ur: (d) => `موبل آئل اس ٹرک کی پچھلی آئل کی اندراج کے صرف ${d} دن بعد دوبارہ ادا کیا گیا — آئل اتنی جلدی نہیں بدلا جاتا` },
  Battery: { days: 60, text: (d) => `A battery paid for again only ${d} days after the last one — a battery should last much longer`, ur: (d) => `بیٹری پچھلی کے صرف ${d} دن بعد دوبارہ ادا کی گئی — بیٹری اس سے بہت زیادہ چلنی چاہیے` },
};

/** What a person would want to look at, written on each entry. Uses every entry of the truck, not only the ones in view. */
function addChecks(all: Entry[]): JobInfo[] {
  // the same bill twice (any kind of workshop entry on the same truck, same amount, within 3 days)
  const perTruck = new Map<string, Entry[]>();
  for (const e of all) perTruck.set(e.key, [...(perTruck.get(e.key) || []), e]);
  for (const list of perTruck.values()) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const dup = list.find((o, j) => j !== i && o.paid === e.paid && Math.abs(daysBetween(o.date, e.date)) <= 3);
      if (dup) e.flags.push({ code: "DUPLICATE", level: "amber", text: `The same amount (PKR ${n0(e.paid)}) is on this truck twice within 3 days (${CAT_NAME[dup.category].en.toLowerCase()}) — it may have been entered twice`, textUr: `اسی ٹرک پر وہی رقم (${n0(e.paid)} روپے) ۳ دن کے اندر دو بار درج ہے — شاید دو بار لکھ دی گئی ہو` });
    }
  }
  // oil / battery bought again too soon
  const groups = new Map<string, Entry[]>();
  for (const e of all) groups.set(`${e.key}|${e.category}`, [...(groups.get(`${e.key}|${e.category}`) || []), e]);
  for (const list of groups.values()) {
    for (let i = 1; i < list.length; i++) {
      const e = list[i];
      const a = KIND_AGAIN[e.category];
      if (!a || e.flags.some((f) => f.code === "DUPLICATE")) continue;
      const d = daysBetween(list[i - 1].date, e.date);
      if (d >= 3 && d < a.days) e.flags.push({ code: "TOO_SOON", level: "amber", text: a.text(d), textUr: a.ur(d) });
    }
  }
  return judgeJobs(all);
}

router.get("/", requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const from = day(req.query.from);
    const to = day(req.query.to);
    const all = await loadEntries();
    const jobsAll = addChecks(all);
    const inRange = all.filter((e) => (!from || e.date.slice(0, 10) >= from) && (!to || e.date.slice(0, 10) <= to));
    const inRangeIds = new Set(inRange.map((e) => e.id));

    const cats = WORKSHOP_CATS.map((c) => {
      const r = inRange.filter((e) => e.category === c);
      return { category: c, en: CAT_NAME[c].en, ur: CAT_NAME[c].ur, count: r.length, total: r.reduce((s, e) => s + e.paid, 0) };
    });
    const works = WORK_TYPES.map((w) => {
      const r = inRange.filter((e) => e.work === w.id);
      return { work: w.id, en: w.en, ur: w.ur, count: r.length, total: r.reduce((s, e) => s + e.paid, 0) };
    }).filter((w) => w.count > 0).sort((a, b) => b.total - a.total);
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
    // the biggest jobs of the period, each with its verdict
    const truckOf = new Map(all.map((e) => [e.key, e.truck]));
    const rowsOfJob = new Map<string, Entry[]>();
    for (const e of all) if (e.job) rowsOfJob.set(e.job.id, [...(rowsOfJob.get(e.job.id) || []), e]);
    const jobs = jobsAll
      .filter((j) => (rowsOfJob.get(j.id) || []).some((e) => inRangeIds.has(e.id)))
      .map((j) => ({ ...j, truck: truckOf.get(j.id.split("|")[0]) || "—", entryIds: (rowsOfJob.get(j.id) || []).map((e) => e.id), ledgerId: (rowsOfJob.get(j.id) || [])[0]?.ledgerId }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 40);
    res.json({
      summary: {
        entries: inRange.length,
        total,
        trucks: trucks.size,
        avgPerTruck: trucks.size ? Math.round(total / trucks.size) : 0,
        flagged: inRange.filter((e) => e.flags.some((f) => f.level === "amber")).length,
        costlyJobs: jobs.filter((j) => j.verdict === "high" || j.verdict === "very_high" || j.verdict === "undescribed").length,
        firstDate: all[0]?.date.slice(0, 10) || null,
      },
      cats,
      works,
      months,
      jobs,
      topTrucks: [...top.values()].sort((a, b) => b.total - a.total).slice(0, 10),
      rows: inRange.slice().reverse().slice(0, 3000).map((e) => ({ ...e, label: `${CAT_NAME[e.category].en} · ${CAT_NAME[e.category].ur}`, workEn: WORK_BY_ID.get(e.work)!.en, workUr: WORK_BY_ID.get(e.work)!.ur })),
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
