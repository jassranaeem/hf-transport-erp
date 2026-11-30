/**
 * Trip Fuel History — per-trip fuel cost, litres, average and margin.
 * "Truck Lahore se nikla, Quetta aya — kitna fuel liya, kitna cost, km/L?"
 * GET /api/fuel/trip-history
 */
import React, { useCallback, useEffect, useState } from "react";
import { enterpriseFetch } from "../../../client/api.ts";
import { Fuel, RefreshCw, Loader2, ChevronDown, ChevronRight, Info } from "lucide-react";
import ModuleDataIO from "../common/ModuleDataIO.tsx";

const PKR = (n: number | null | undefined) => (n == null ? "—" : "PKR " + Math.round(n).toLocaleString());
const NUM = (n: number | null | undefined) => (n == null ? "—" : Math.round(n).toLocaleString());

export default function TripFuelHistory({
  showFeedback,
}: {
  showFeedback: (t: "success" | "error", m: string) => void;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    enterpriseFetch(`/api/fuel/trip-history?${p.toString()}`)
      .then(setData)
      .catch((e) => showFeedback("error", e.message))
      .finally(() => setLoading(false));
  }, [from, to, showFeedback]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const s = data?.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="text-[19px] font-semibold text-[#111827] flex items-center gap-2 leading-tight">
            <Fuel className="w-5 h-5 text-[#24539B]" /> Trip Fuel History <span className="text-[#9CA3AF] font-normal text-sm">· فی ٹرپ فیول</span>
          </h2>
          <p className="text-[12px] text-[#6B7280]" dir="auto">Per trip: litres drawn, cost, km per litre, and vs the route benchmark · فی ٹرپ فیول، لاگت، اوسط</p>
        </div>
        <div className="flex-1" />
        <label className="flex flex-col text-[11px] text-[#6B7280]">From · سے<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border border-[#E5E7EB] rounded px-2 py-1 text-sm" /></label>
        <label className="flex flex-col text-[11px] text-[#6B7280]">To · تک<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border border-[#E5E7EB] rounded px-2 py-1 text-sm" /></label>
        <button onClick={load} disabled={loading} className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-sm flex items-center gap-1.5 disabled:opacity-60">
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Refresh · تازہ کریں
        </button>
        <ModuleDataIO entityKey="fuel_transactions" label="Fuel Transactions" onImported={load} />
      </div>

      {/* how a "trip" is counted + how the numbers are worked out */}
      <div className="rounded-lg border border-[#C9D7EC] bg-[#F2F5FA] px-3 py-2.5 text-[12px] text-[#1E3A8A] space-y-1.5" dir="auto">
        <div className="font-bold flex items-center gap-1.5"><Info className="w-3.5 h-3.5" /> How this is calculated · حساب کیسے لگتا ہے</div>
        <p><b>1 trip = 1 leg.</b> Lahore → Karachi is one trip. The return Karachi → Lahore is a <b>separate</b> trip with its own km, revenue and fuel. They are <b>not</b> merged into one round-trip. · لاہور → کراچی ایک ٹرپ، واپسی الگ ٹرپ۔</p>
        <p><b>Litres &amp; fuel cost</b> = every diesel entry of this truck that belongs to the trip (written in the truck ledger, Cash Book or Trip Desk — it comes by itself). If an entry is not tied to a trip, the diesel this truck took on the days of the trip is counted. <b>Fills</b> = how many entries.</p>
        <p><b>Km</b> = the trip's distance; if the trip has none, the route's; if the route has none, what the truck's GPS measured while the trip ran. &nbsp; <b>km / L</b> = km ÷ litres. &nbsp; <b>Cost / km</b> = fuel cost ÷ km. &nbsp; <b>Avg rate</b> = fuel cost ÷ litres.</p>
        <p><b>Benchmark L</b> = the trip's benchmark, else the route's, else worked out as km ÷ 3.5 km per litre. <b>Variance</b> = litres − benchmark. A row turns <b>red</b> when it is 10%+ over benchmark.</p>
        <p className="text-[#173563]">Click any row to see its full working. · تفصیل کے لیے قطار پر کلک کریں۔</p>
        <div dir="rtl" className="mt-2 pt-2 border-t border-[#C9D7EC] space-y-1.5 text-[13.5px] leading-relaxed">
          <div className="font-bold">اردو میں — حساب کیسے لگتا ہے</div>
          <p><b>ایک ٹرپ = ایک طرف کا سفر۔</b> لاہور → کراچی ایک ٹرپ ہے۔ واپسی کراچی → لاہور <b>الگ</b> ٹرپ ہے، اس کے اپنے کلومیٹر، آمدن اور ڈیزل ہیں۔ دونوں کو ملا کر ایک نہیں گنا جاتا۔</p>
          <p><b>لیٹر اور ڈیزل کی لاگت</b> = اس ٹرک کے وہ تمام ڈیزل اندراج جو اس ٹرپ کے ہیں (ٹرک کھاتے، کیش بک یا ٹرپ ڈیسک میں لکھا ڈیزل خود آ جاتا ہے)۔ اگر کوئی اندراج کسی ٹرپ سے نہ جڑا ہو تو اس ٹرک نے ٹرپ کے دنوں میں جو ڈیزل لیا وہ گنا جاتا ہے۔ <b>فِل</b> = کتنے اندراج۔</p>
          <p><b>کلومیٹر</b> = ٹرپ کا فاصلہ؛ نہ ہو تو روٹ کا؛ وہ بھی نہ ہو تو ٹرپ کے دوران ٹرک کی جی پی ایس سے ناپا ہوا فاصلہ۔ &nbsp; <b>کلومیٹر فی لیٹر</b> = کلومیٹر ÷ لیٹر۔ &nbsp; <b>لاگت فی کلومیٹر</b> = ڈیزل کی لاگت ÷ کلومیٹر۔ &nbsp; <b>اوسط ریٹ</b> = ڈیزل کی لاگت ÷ لیٹر۔</p>
          <p><b>معیار (Benchmark) لیٹر</b> = ٹرپ کا معیار؛ نہ ہو تو روٹ کا؛ وہ بھی نہ ہو تو کلومیٹر ÷ ۳٫۵ سے نکالا جاتا ہے۔ <b>فرق (Variance)</b> = ڈلوائے گئے لیٹر − معیار۔ اگر ڈیزل معیار سے ۱۰٪ یا زیادہ ہو تو قطار <b>سرخ</b> ہو جاتی ہے۔</p>
        </div>
      </div>

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Tile label="Trips (with fuel) · ٹرپس (ڈیزل والی)" value={`${s.tripsWithFuel} / ${s.trips}`} />
          <Tile label="Total litres · کل لیٹر" value={`${s.totalLitres.toLocaleString()} L`} />
          <Tile label="Total fuel cost · ڈیزل کی کل لاگت" value={PKR(s.totalFuelCost)} tone="bad" />
          <Tile label={`Avg km / litre · اوسط کلومیٹر فی لیٹر (${s.measuredTrips ?? 0} trips)`} value={s.avgKmPerLitre ?? "—"} tone="good" />
          <Tile label="Over benchmark · معیار سے زیادہ" value={`${s.overBenchmarkTrips} trips · ٹرپس`} tone={s.overBenchmarkTrips ? "bad" : "good"} />
        </div>
      )}

      <div className="rounded-xl border border-[#E3E8EF] bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
              <tr>
                <th className="px-1 py-1.5"></th>
                <th className="text-left px-3 py-2">Trip · ٹرپ</th>
                <th className="text-left px-3 py-2">Route · روٹ</th>
                <th className="text-left px-3 py-2">Truck · ٹرک</th>
                <th className="text-right px-3 py-2">Km · کلومیٹر</th>
                <th className="text-right px-3 py-2">Litres · لیٹر</th>
                <th className="text-right px-3 py-2">Fills · فل</th>
                <th className="text-right px-3 py-2">Fuel cost · لاگت</th>
                <th className="text-right px-3 py-2">Benchmark L · معیار لیٹر</th>
                <th className="text-right px-3 py-2">Variance · فرق</th>
                <th className="text-right px-3 py-2">km/L · کلومیٹر فی لیٹر</th>
                <th className="text-right px-3 py-2">Cost/km · لاگت فی کلومیٹر</th>
                <th className="text-right px-3 py-2">Fuel % rev · آمدن کا ڈیزل ٪</th>
              </tr>
            </thead>
            <tbody>
              {(data?.trips || []).map((t: any) => {
                const isOpen = open === t.tripId;
                return (
                  <React.Fragment key={t.tripId}>
                    <tr
                      onClick={() => setOpen(isOpen ? null : t.tripId)}
                      className={`border-t border-[#F3F4F6] cursor-pointer hover:bg-[#F9FAFB] ${(t.variancePercent ?? 0) > 10 ? "bg-[#FFF1F1]" : ""}`}
                    >
                      <td className="px-1 py-1.5 text-[#9CA3AF]">{isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{t.tripNumber}</td>
                      <td className="px-3 py-2" dir="auto">{t.route || "—"}</td>
                      <td className="px-3 py-2">{t.vehicle || "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums" title={t.distanceFrom === "gps" ? "measured by the GPS" : t.distanceFrom === "route" ? "the route's distance" : ""}>{t.distanceKm > 0 ? <>{t.distanceKm.toLocaleString()}{t.distanceFrom && t.distanceFrom !== "trip" ? <sup className="text-[#9CA3AF]"> {t.distanceFrom}</sup> : null}</> : <span className="text-[#9CA3AF]">—</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.litres || "—"}{t.fuelByDates ? <sup className="text-[#9CA3AF]" title="counted by the days of the trip — the entry is not tied to this trip"> dates</sup> : null}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.fills || ""}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#B00005]">{t.fuelCost ? PKR(t.fuelCost) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-[#6B7280]">{t.benchmarkLitres ?? "—"}</td>
                      <td className={`px-3 py-2 text-right tabular-nums font-semibold ${(t.varianceLitres ?? 0) > 0 ? "text-[#B00005]" : "text-[#1E4480]"}`}>
                        {t.varianceLitres == null ? "—" : `${t.varianceLitres > 0 ? "+" : ""}${t.varianceLitres} L${t.variancePercent != null ? ` (${t.variancePercent}%)` : ""}`}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.kmPerLitre ?? "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.costPerKm ? PKR(t.costPerKm) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{t.fuelShareOfRevenue != null ? `${t.fuelShareOfRevenue}%` : "—"}</td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-[#F9FAFB]">
                        <td colSpan={13} className="px-4 py-3">
                          <div className="text-[11px] font-bold text-slate-600 mb-2" dir="auto">
                            {t.tripNumber} — {t.route || "route not set · روٹ درج نہیں"} · full working · مکمل حساب
                          </div>
                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1 text-[12px]">
                            <Calc k="Distance · فاصلہ" v={t.distanceKm > 0 ? `${NUM(t.distanceKm)} km (${t.distanceFrom === "gps" ? "measured by the GPS · جی پی ایس سے ناپا" : t.distanceFrom === "route" ? "the route's distance · روٹ کا فاصلہ" : "the trip's distance · ٹرپ کا فاصلہ"})` : "not known · معلوم نہیں"} />
                            <Calc k="Diesel entries · ڈیزل اندراج" v={`${t.fills || 0}${t.fuelByDates ? " (counted by the days of the trip · ٹرپ کے دنوں سے گنے)" : " (tied to this trip · اسی ٹرپ کے)"}`} />
                            <Calc k="Litres drawn · ڈلوائے لیٹر" v={`${t.litres || 0} L  (sum of the entries · اندراجات کا جوڑ)`} />
                            <Calc k="Fuel cost · ڈیزل کی لاگت" v={`${PKR(t.fuelCost)}  (sum of the entries · اندراجات کا جوڑ)`} />
                            <Calc k="Avg rate / litre · اوسط ریٹ فی لیٹر" v={`${PKR(t.fuelCost)} ÷ ${t.litres || 0} L = ${PKR(t.avgRatePerLitre)}`} />
                            <Calc k="Mileage (km / L) · ایوریج" v={`${NUM(t.distanceKm)} ÷ ${t.litres || 0} = ${t.kmPerLitre ?? "—"} km/L`} />
                            <Calc k="Cost / km · لاگت فی کلومیٹر" v={`${PKR(t.fuelCost)} ÷ ${NUM(t.distanceKm)} km = ${PKR(t.costPerKm)}`} />
                            <Calc k="Benchmark litres · معیار لیٹر" v={t.benchmarkLitres ? `${t.benchmarkLitres} L (${t.benchmarkFrom})` : "not known (no distance) · معلوم نہیں (فاصلہ نہیں)"} />
                            <Calc
                              k="Variance vs benchmark · معیار سے فرق"
                              v={
                                t.varianceLitres == null
                                  ? "needs the litres and a benchmark · لیٹر اور معیار چاہیے"
                                  : `${t.litres || 0} − ${t.benchmarkLitres} = ${t.varianceLitres > 0 ? "+" : ""}${t.varianceLitres} L (${t.variancePercent}%)`
                              }
                              tone={(t.varianceLitres ?? 0) > 0 ? "bad" : "good"}
                            />
                            <Calc k="Trip revenue · ٹرپ کی آمدن" v={PKR(t.revenue)} />
                            <Calc k="Fuel as % of revenue · آمدن میں ڈیزل کا حصہ" v={t.fuelShareOfRevenue != null ? `${PKR(t.fuelCost)} ÷ ${PKR(t.revenue)} = ${t.fuelShareOfRevenue}%` : "—"} />
                            <Calc k="Departure → arrival · روانگی ← آمد" v={`${t.departure ? new Date(t.departure).toLocaleDateString() : "—"} → ${t.arrival ? new Date(t.arrival).toLocaleDateString() : "—"}`} />
                          </div>
                          {t.varianceLitres != null && t.variancePercent > 10 && (
                            <p className="mt-2 text-[11px] text-[#B00005]" dir="auto">
                              This trip burned {t.varianceLitres} L more than the route benchmark ({t.variancePercent}% over) — worth a check. ·
                              اس ٹرپ میں معیار سے {t.varianceLitres} لیٹر زیادہ فیول لگا۔
                            </p>
                          )}
                          {t.note && (
                            <p className="mt-2 text-[11px] text-[#4B5563]" dir="auto">
                              {t.note}{!t.litres ? " Write the diesel in this truck's ledger (kind Diesel) and it appears here by itself. · اس ٹرک کے کھاتے میں ڈیزل لکھیں، یہاں خود آ جائے گا۔" : ""}
                            </p>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {(!data?.trips || data.trips.length === 0) && (
                <tr><td colSpan={13} className="px-2 py-6 text-center text-[#9CA3AF]">No trips in range. · ان تاریخوں میں کوئی ٹرپ نہیں۔</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-[#9CA3AF]" dir="auto">
        Variance = litres drawn − route benchmark. Red rows = 10%+ over benchmark. · سرخ = معیار سے 10%+ زیادہ فیول۔
      </p>
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: any; tone?: "good" | "bad" }) {
  const c = tone === "bad" ? "border-[#FFC2C3] bg-[#FFF1F1] text-[#B00005]" : tone === "good" ? "border-[#C9D7EC] bg-[#F2F5FA] text-[#1E4480]" : "border-[#E5E7EB] bg-white text-[#1F2937]";
  return (
    <div className={`rounded-xl border p-3 ${c}`}>
      <div className="text-[11.5px] font-medium text-[#6B7280]" dir="auto">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function Calc({ k, v, tone }: { k: string; v: React.ReactNode; tone?: "good" | "bad" }) {
  const c = tone === "bad" ? "text-[#B00005]" : tone === "good" ? "text-[#1E4480]" : "text-slate-800";
  return (
    <div className="flex justify-between gap-3 border-b border-dashed border-slate-200 py-0.5">
      <span className="text-slate-500">{k}</span>
      <span className={`text-right tabular-nums ${c}`} dir="auto">{v}</span>
    </div>
  );
}
