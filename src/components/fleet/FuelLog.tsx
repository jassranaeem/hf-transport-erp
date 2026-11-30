/**
 * Fuel Log · فیول لاگ — fuel that picks itself up.
 *
 * Diesel is written once, in the Truck Ledger (or the Daily Cash Book / Trip Desk). Every such row is listed here by
 * itself with its truck, its trip and driver, the litres and the amount, and the distance the GPS shows until the
 * next fill. Fuel that the distance cannot justify is RED (and is raised in Alerts); needs-a-look is amber.
 * Nothing is typed here — "Add by hand" is only for fuel that is in no ledger.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Droplet, RefreshCw, Loader2, AlertTriangle, ChevronDown, ChevronRight, BookOpen, Plus, Search } from "lucide-react";
import { enterpriseFetch } from "../../../client/api.ts";
import { Btn, Card, Empty, KpiStrip, PageHeader, inputCls } from "../ui/kit.tsx";

type Feedback = (type: "success" | "error", message: string) => void;
const n0 = (v: number) => Math.round(v || 0).toLocaleString("en-US");
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const localDmy = (v: string) => { const d = new Date(v); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`; };
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const CODE_LABEL: Record<string, [string, string]> = {
  FUEL_OVER_BENCHMARK: ["More fuel than the distance needs", "فاصلے سے زیادہ ڈیزل"],
  IMPLAUSIBLE_LOW_KMPL: ["Far too few km per litre", "فی لیٹر بہت کم کلومیٹر"],
  IMPLAUSIBLE_HIGH_KMPL: ["Too many km per litre — wrong truck?", "فی لیٹر بہت زیادہ — غلط ٹرک؟"],
  TANK_OVER_CAPACITY: ["More than the tank holds", "ٹینک سے زیادہ"],
  RAPID_REFILL: ["Filled again within hours", "چند گھنٹوں میں دوبارہ فل"],
  ODOMETER_ROLLBACK: ["Odometer went backwards", "اوڈو میٹر پیچھے گیا"],
  ODOMETER_JUMP: ["Odometer jumped", "اوڈو میٹر کی چھلانگ"],
  NIGHT_REFILL: ["Filled at night", "رات کو فل"],
  FUEL_WITHOUT_TRIP: ["No trip found for this fill", "کوئی ٹرپ نہیں ملی"],
};
const SRC: Record<string, string> = { truck_ledger: "Truck ledger · ٹرک کھاتہ", trip_desk: "Trip Desk · ٹرپ ڈیسک", typed: "Typed here · ہاتھ سے لکھا" };
const both = (code: string) => { const l = CODE_LABEL[code]; return l ? `${l[0]} · ${l[1]}` : code; };

const RANGES = [
  { k: "30", l: "30 days · ۳۰ دن" },
  { k: "90", l: "90 days · ۹۰ دن" },
  { k: "fy", l: "This year · یہ سال" },
  { k: "all", l: "All · سب" },
] as const;

function rangeOf(k: string) {
  const now = new Date();
  if (k === "all") return {};
  if (k === "fy") {
    const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
    return { from: `${y}-07-01`, to: iso(now) };
  }
  const d = new Date(now.getTime() - parseInt(k) * 86400_000);
  return { from: iso(d), to: iso(now) };
}

export default function FuelLog({ showFeedback, onNavigate }: { showFeedback: Feedback; onNavigate?: (wb: string, sheet: string, focus?: any) => void }) {
  const feedback = useRef(showFeedback);
  feedback.current = showFeedback;
  const [range, setRange] = useState<(typeof RANGES)[number]["k"]>("90");
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"all" | "flagged" | "red">("all");
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback((sync = false) => {
    setLoading(true);
    setErr(null);
    const r = rangeOf(range) as { from?: string; to?: string };
    const qs = new URLSearchParams({ ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}), ...(sync ? { sync: "1", raise: "1" } : {}) });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120_000);
    enterpriseFetch(`/api/fuel-log?${qs}`, { signal: ac.signal })
      .then((d) => {
        setData(d);
        if (sync) feedback.current("success", `Picked up from the truck ledgers: ${d.synced?.created ?? 0} new, ${d.synced?.updated ?? 0} updated · ٹرک کھاتوں سے اٹھا لیا`);
      })
      .catch((e) => {
        const m = e?.name === "AbortError" ? "This is taking too long — the server may be busy. Try again in a minute. · دوبارہ کوشش کریں" : e.message;
        setErr(m);
        feedback.current("error", m);
      })
      .finally(() => {
        clearTimeout(timer);
        setLoading(false);
      });
  }, [range]);
  useEffect(() => load(false), [load]);

  const rows: any[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.rows || []).filter((r: any) => {
      if (only === "red" && r.level !== "red") return false;
      if (only === "flagged" && (r.level === "ok" || r.level === "info")) return false;
      if (!t) return true;
      return [r.vehicle, r.driver, r.trip, r.number].filter(Boolean).join(" ").toLowerCase().includes(t);
    });
  }, [data, q, only]);
  const sm = data?.summary;

  // the whole story of one fill (the table row opens it, and so does the phone card)
  const detail = (r: any) => (
    <>
                            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 text-[12px] text-[#374151]">
                              <div dir="auto">From · ماخذ: <b>{SRC[r.source] || r.source}</b>{r.slip ? ` · slip / سلپ ${r.slip}` : ""} · paid {r.payment === "Bank" ? "by bank / online" : "in cash"} · ادائیگی {r.payment === "Bank" ? "بینک / آن لائن" : "نقد"}</div>
                              <div dir="auto">Rate · ریٹ: <b>{n0(r.rate)}</b> per litre / فی لیٹر{r.litresEstimated ? " (litres worked out from the amount · لیٹر رقم سے نکالے گئے)" : ""}</div>
                              {r.expectedLitres != null && <div dir="auto">The {n0(r.legKm)} km to the next fill needs about <b>{r.expectedLitres} L</b> (at {data.params?.expectedKmPerLitre} km per litre) · اگلی فل تک {n0(r.legKm)} کلومیٹر کے لیے تقریباً <b>{r.expectedLitres} لیٹر</b> چاہئیں ({data.params?.expectedKmPerLitre} کلومیٹر فی لیٹر کے حساب سے)</div>}
                              {r.overdrawLitres != null && r.overdrawLitres > 0 && <div className="text-[#B91C1C]" dir="auto">Over by · زائد <b>{r.overdrawLitres} L</b> ≈ PKR {n0(r.overdrawLitres * (r.rate || data.params?.avgFuelRate || 0))}</div>}
                            </div>
                            {r.flags.length > 0 && (
                              <ul className="mt-2 space-y-1">
                                {r.flags.map((f: any) => (
                                  <li key={f.code} className={`flex items-start gap-1.5 text-[12px] ${f.severity === "High" || f.severity === "Critical" ? "text-[#991B1B]" : f.severity === "Medium" ? "text-[#92400E]" : "text-[#6B7280]"}`} dir="auto">
                                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                                    <span><b>{both(f.code)}</b> — {f.detail}{f.detailUr ? <span className="block text-[12.5px] mt-0.5" dir="rtl">{f.detailUr}</span> : null}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            <div className="mt-2 flex flex-wrap gap-2">
                              {onNavigate && r.ledgerId && (
                                <button type="button" onClick={(e) => { e.stopPropagation(); onNavigate("khata", "truck_ledgers", { ledgerId: r.ledgerId, entryId: r.ledgerEntryId }); }} className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-[12px] hover:bg-[#F4F6FA]"><BookOpen className="w-3.5 h-3.5" /> Open in the truck ledger · ٹرک کھاتے میں کھولیں</button>
                              )}
                            </div>
    </>
  );


  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Fuel Overview"
        urdu="فیول کا جائزہ"
        icon={<Droplet />}
        subtitle={<span dir="auto">Every refuelling, with its truck, driver, trip, the GPS distance and the check. Diesel written once in the Truck Ledger, Cash Book or Trip Desk comes here by itself. <b className="text-[#B91C1C]">Red</b> = the fuel does not match the distance driven. · ڈیزل ایک بار لکھیں، یہاں خود آ جاتا ہے؛ <b className="text-[#B91C1C]">سرخ</b> = فاصلے سے زیادہ ڈیزل۔</span>}
        actions={
          <>
            <Btn onClick={() => load(true)} disabled={loading} icon={loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} title="Pick up any new diesel from the truck ledgers and check it against the GPS now · ابھی اٹھائیں اور جانچیں">Pick up &amp; check now · ابھی جانچیں</Btn>
            {onNavigate && <Btn onClick={() => onNavigate("fuel", "fuel_transactions")} icon={<Plus />} title="Add, correct or remove an entry · اندراج شامل کریں، درست کریں یا ہٹائیں">Add / correct entries · اندراج درست کریں</Btn>}
          </>
        }
      />

      <KpiStrip
        items={[
          { label: "Fills · فل", value: sm ? n0(sm.fills) : "…" },
          { label: "Litres · لیٹر", value: sm ? n0(sm.litres) : "…", sub: "some worked out from the amount · کچھ رقم سے نکالے گئے" },
          { label: "Spent PKR · خرچ", value: sm ? (sm.spent >= 1_000_000 ? `${(sm.spent / 1_000_000).toFixed(2)} M` : n0(sm.spent)) : "…", sub: sm ? `PKR ${n0(sm.spent)}` : undefined },
          { label: "Red · مشکوک", value: sm ? n0(sm.red) : "…", tone: sm?.red ? "bad" : undefined, onClick: () => setOnly(only === "red" ? "all" : "red"), sub: sm?.estimatedLossValue ? `≈ PKR ${n0(sm.estimatedLossValue)} over-drawn · زائد` : "tap to show only these · صرف یہی دکھائیں" },
          { label: "Needs a look · دیکھیں", value: sm ? n0(sm.amber) : "…", tone: sm?.amber ? "warn" : undefined, onClick: () => setOnly(only === "flagged" ? "all" : "flagged") },
        ]}
      />

      <details className="rounded-xl border border-[#C9D7EC] bg-[#F5F9FF] px-4 py-2.5 text-[12.5px] text-[#1E3A8A]">
        <summary className="cursor-pointer font-semibold" dir="auto">How this is worked out · حساب کیسے لگتا ہے {data?.price ? <span className="font-normal text-[#4B5563]">— diesel today: Rs {data.price.rate} per litre</span> : null}</summary>
        <div className="mt-2 space-y-1.5" dir="auto">
          <p><b>Diesel price.</b> The system looks up the diesel price (High Speed Diesel, as notified by OGRA) by itself and keeps it with the date it started{data?.price ? <> — now <b>Rs {data.price.rate}</b> per litre{data.price.from && data.price.from > "2020-01-01" ? ` since ${dmy(data.price.from)}` : ""}</> : null}. Nobody types it. Where an entry does not say its litres, they are worked out as <b>amount ÷ the price of that day</b> and shown with “≈”. Litres written in the description (“1000 litres”) are used only when they agree with the money.</p>
          <p><b>Truck, trip, driver.</b> From the ledger's truck; the trip it falls in (or that it was typed through); the driver of that trip, else the one assigned to the truck.</p>
          <p><b>Distance.</b> The truck's GPS trail between this fill and the next fill of the same truck.</p>
          <p><b>The check.</b> Litres the road needed = km ÷ {data?.params?.expectedKmPerLitre ?? 3.5} km per litre. If the diesel drawn is more than that (plus {data?.params?.tolerancePercent ?? 12}%), the fill is <b className="text-[#B91C1C]">red</b> or amber; also a fill of more than the tank holds, a refill within hours, an odometer that goes backwards. The proof for each case is in <b>Theft &amp; Security Alerts</b>.</p>
        </div>
        <div dir="rtl" className="mt-2 pt-2 border-t border-[#C9D7EC] space-y-1.5 text-[13.5px] leading-relaxed">
          <div className="font-semibold">اردو میں — حساب کیسے لگتا ہے</div>
          <p><b>ڈیزل کا ریٹ۔</b> سسٹم خود ڈیزل (ہائی اسپیڈ ڈیزل، اوگرا کا مقرر کردہ) کا ریٹ انٹرنیٹ سے دیکھتا ہے اور شروع ہونے کی تاریخ کے ساتھ محفوظ رکھتا ہے{data?.price ? <> — اب <b>{data.price.rate} روپے</b> فی لیٹر</> : null}۔ یہ ریٹ کسی کو لکھنا نہیں پڑتا۔ جس اندراج میں لیٹر نہ لکھے ہوں، وہاں لیٹر = <b>رقم ÷ اس دن کا ریٹ</b> نکالا جاتا ہے اور ساتھ “≈” لگتا ہے۔ تفصیل میں لکھے لیٹر (مثلاً “1000 لیٹر”) تب ہی مانے جاتے ہیں جب وہ رقم سے مطابقت رکھتے ہوں۔</p>
          <p><b>ٹرک، ٹرپ، ڈرائیور۔</b> ٹرک وہی جو کھاتے کا ہے؛ ٹرپ وہ جس کے دنوں میں یہ اندراج آتا ہے (یا جس کے ذریعے لکھا گیا)؛ ڈرائیور اس ٹرپ کا، ورنہ وہ جو ٹرک پر مقرر ہے۔</p>
          <p><b>فاصلہ۔</b> اسی ٹرک کی اس فل سے اگلی فل تک کی جی پی ایس ٹریل سے ناپا جاتا ہے۔</p>
          <p><b>جانچ۔</b> سڑک کو درکار لیٹر = کلومیٹر ÷ {data?.params?.expectedKmPerLitre ?? 3.5} (کلومیٹر فی لیٹر)۔ اگر ڈلوایا گیا ڈیزل اس سے زیادہ ہو (اور {data?.params?.tolerancePercent ?? 12}٪ گنجائش سے بھی اوپر)، تو وہ فل <b className="text-[#B91C1C]">سرخ</b> یا زرد ہو جاتی ہے۔ اسی طرح ٹینک سے بڑی فل، چند گھنٹوں میں دوبارہ فل، یا پیچھے جاتا اوڈو میٹر بھی نشانیاں ہیں۔ ہر کیس کا ثبوت “Theft &amp; Security Alerts” میں ہے۔</p>
        </div>
      </details>
      {data?.truncated && <div className="text-[12px] text-[#92400E]">Only the latest 3,000 fills are listed — choose fewer dates. · صرف تازہ ترین ۳۰۰۰ فل دکھائی گئی ہیں۔</div>}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {RANGES.map((r) => (
            <button key={r.k} onClick={() => setRange(r.k)} className={`rounded-md px-2.5 py-1 ${range === r.k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{r.l}</button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2 top-1/2 -translate-y-1/2" />
          <input id="fl-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Truck, driver, trip… · ٹرک، ڈرائیور، ٹرپ… تلاش" className={`${inputCls} !pl-7 !py-1.5 !text-xs w-52`} />
        </div>
        {only !== "all" && <button onClick={() => setOnly("all")} className="rounded-full bg-[#F3F4F6] px-2.5 py-1">Showing · دکھا رہے ہیں: {only === "red" ? "red only · صرف سرخ" : "red + amber · سرخ اور زرد"} ✕</button>}
        {loading && <Loader2 className="w-4 h-4 animate-spin text-[#6B7280]" />}
      </div>

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div className="font-semibold">The fuel overview could not be loaded · فیول کا جائزہ نہیں کھل سکا</div>
          <div>{err}</div>
          <button type="button" onClick={() => load(false)} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Picking up the diesel… · ڈیزل اکٹھا ہو رہا ہے…</div>
      ) : rows.length === 0 ? (
        <Card><Empty icon={<Droplet />} title={data.rows.length ? "Nothing matches · کچھ نہیں ملا" : "No fuel entries in these dates · ان تاریخوں میں کوئی فیول اندراج نہیں"} hint="Write diesel in a truck's ledger (kind Diesel) — it appears here by itself. · ٹرک کے کھاتے میں ڈیزل (قسم Diesel) لکھیں — یہاں خود آ جائے گا۔" /></Card>
      ) : (
        <Card bodyClassName="">
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr>
                  <th className="w-6" />
                  <th className="text-left px-2 py-2">Date · تاریخ</th>
                  <th className="text-left px-2">Truck · ٹرک</th>
                  <th className="text-left px-2">Driver · ڈرائیور</th>
                  <th className="text-left px-2">Trip · ٹرپ</th>
                  <th className="text-right px-2">Litres · لیٹر</th>
                  <th className="text-right px-2">Rate · ریٹ</th>
                  <th className="text-right px-2">Amount · رقم</th>
                  <th className="text-left px-2">Paid by · ادائیگی</th>
                  <th className="text-left px-2">Slip · سلپ</th>
                  <th className="text-right px-2" title="GPS distance from this fill until the next fill of this truck · اس فل سے اگلی فل تک جی پی ایس فاصلہ">km to next fill · اگلی فل تک km</th>
                  <th className="text-right px-2">km / L · کلومیٹر فی لیٹر</th>
                  <th className="text-left px-2">Check · جانچ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isOpen = open === r.id;
                  const tone = r.level === "red" ? "bg-[#FEF2F2]" : r.level === "amber" ? "bg-[#FFFBEB]" : "";
                  return (
                    <React.Fragment key={r.id}>
                      <tr onClick={() => setOpen(isOpen ? null : r.id)} className={`border-t border-[#F1F4F9] cursor-pointer hover:brightness-95 ${tone}`}>
                        <td className="pl-2 text-[#9CA3AF]">{isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{r.source === "truck_ledger" ? dmy(r.date) : localDmy(r.date)}</td>
                        <td className="px-2 font-semibold whitespace-nowrap">{r.vehicle || "—"}</td>
                        <td className="px-2" dir="auto">{r.driver || <span className="text-[#9CA3AF]">—</span>}</td>
                        <td className="px-2 whitespace-nowrap">{r.trip || <span className="text-[#9CA3AF]">—</span>}</td>
                        <td className="px-2 text-right tabular-nums">{r.litresEstimated ? <span title="worked out from the amount — the entry does not say the litres">≈ </span> : ""}{n0(r.litres)}</td>
                        <td className="px-2 text-right tabular-nums text-[#4B5563]">{n0(r.rate)}</td>
                        <td className="px-2 text-right tabular-nums font-semibold">{n0(r.total)}</td>
                        <td className="px-2">{r.payment === "Bank" ? "Bank" : "Cash"}</td>
                        <td className="px-2 whitespace-nowrap">{r.slip || <span className="text-[#9CA3AF]">—</span>}</td>
                        <td className="px-2 text-right tabular-nums">{r.legKm != null ? n0(r.legKm) : <span className="text-[#9CA3AF]">—</span>}</td>
                        <td className={`px-2 text-right tabular-nums font-semibold ${r.legKmpl != null && r.legKmpl < 2 ? "text-[#B91C1C]" : ""}`}>{r.legKmpl != null ? r.legKmpl : <span className="text-[#9CA3AF] font-normal">—</span>}</td>
                        <td className="px-2">
                          {r.flags.length === 0 ? (
                            <span className="text-[#166534]">✓</span>
                          ) : (
                            <span className="flex flex-wrap gap-1">
                              {r.flags.filter((f: any) => f.severity !== "Low").slice(0, 2).map((f: any) => (
                                <span key={f.code} className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${f.severity === "High" || f.severity === "Critical" ? "bg-[#FEE2E2] text-[#991B1B]" : "bg-[#FEF3C7] text-[#92400E]"}`}>{both(f.code)}</span>
                              ))}
                            </span>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className={`border-t border-[#F1F4F9] ${tone}`}>
                          <td />
                          <td colSpan={12} className="px-2 py-3">
                            {detail(r)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* phone: one card per fill */}
          <div className="sm:hidden divide-y divide-[#F1F4F9]">
            {rows.map((r) => {
              const isOpen = open === r.id;
              const tone = r.level === "red" ? "bg-[#FEF2F2]" : r.level === "amber" ? "bg-[#FFFBEB]" : "";
              return (
                <div key={r.id} onClick={() => setOpen(isOpen ? null : r.id)} className={`p-3 ${tone}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <b className="text-[14px]">{r.vehicle || "—"}</b>
                    <span className="text-[12px] text-[#6B7280] tabular-nums">{r.source === "truck_ledger" ? dmy(r.date) : localDmy(r.date)}</span>
                  </div>
                  <div className="text-[12px] text-[#4B5563]" dir="auto">{r.driver || "no driver · ڈرائیور نہیں"} · {r.trip || "no trip · ٹرپ نہیں"}</div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-[13px] tabular-nums">
                    <span><b>{r.litresEstimated ? "≈ " : ""}{n0(r.litres)}</b> L</span>
                    <span>PKR <b>{n0(r.total)}</b></span>
                    {r.legKm != null && <span>{n0(r.legKm)} km</span>}
                    {r.legKmpl != null && <span className={r.legKmpl < 2 ? "font-bold text-[#B91C1C]" : ""}>{r.legKmpl} km/L</span>}
                  </div>
                  {r.flags.filter((f: any) => f.severity !== "Low").length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {r.flags.filter((f: any) => f.severity !== "Low").map((f: any) => (
                        <span key={f.code} className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${f.severity === "High" || f.severity === "Critical" ? "bg-[#FEE2E2] text-[#991B1B]" : "bg-[#FEF3C7] text-[#92400E]"}`}>{both(f.code)}</span>
                      ))}
                    </div>
                  )}
                  {isOpen && <div className="mt-2 border-t border-[#E5E7EB] pt-2">{detail(r)}</div>}
                </div>
              );
            })}
          </div>
          <div className="px-3 py-2 text-[11px] text-[#6B7280] border-t border-[#F1F4F9]" dir="auto">
            The distance is measured from the GPS trail between one fill and the next of the same truck (a truck ledger row has the day only, so it is approximate). Checks: the km a truck drove cannot burn more than ~{data.params?.expectedKmPerLitre} km per litre allows (+{data.params?.tolerancePercent}%). Fresh red findings are also raised in Alerts.
            <span className="block mt-1" dir="rtl">فاصلہ ایک ہی ٹرک کی ایک فل سے اگلی فل تک کی جی پی ایس ٹریل سے ناپا جاتا ہے (ٹرک کھاتے کی اندراج میں صرف دن ہوتا ہے، اس لیے فاصلہ تقریباً ہے)۔ جانچ: ٹرک نے جتنے کلومیٹر چلے، اتنا ہی ڈیزل لگ سکتا ہے جتنا ~{data.params?.expectedKmPerLitre} کلومیٹر فی لیٹر (+{data.params?.tolerancePercent}٪) اجازت دے۔ نئی سرخ نشانیاں الرٹس میں بھی آتی ہیں۔</span>
          </div>
        </Card>
      )}
    </div>
  );
}
