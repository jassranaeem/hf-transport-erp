/**
 * Workshop by truck · ٹرک وار — what each truck cost in the workshop, split by kind, against the km it drove (from the GPS),
 * and when its mobil oil, tyres and battery were last paid for.
 */
import React, { useState } from "react";
import { Wrench, Loader2, TrendingUp } from "lucide-react";
import { Card, Empty, PageHeader } from "../ui/kit.tsx";
import { CAT_COLOR, RANGES, RangeKey, dmy, n0, useWorkshop } from "./workshopShared.tsx";

type Feedback = (type: "success" | "error", message: string) => void;
const KINDS = [["Tyre", "Tyres"], ["PartsBill", "Parts"], ["Garage", "Garage"], ["MobilOil", "Oil"], ["Battery", "Battery"]] as const;
const ago = (iso: string) => {
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 86400_000);
  return d < 1 ? "today" : d < 60 ? `${d} d ago` : `${Math.round(d / 30)} mo ago`;
};

export default function WorkshopTrucks({ showFeedback }: { showFeedback: Feedback }) {
  const [range, setRange] = useState<RangeKey>("fy");
  const { data, err, loading, reload } = useWorkshop("/trucks", range, showFeedback);
  const trucks: any[] = data?.trucks || [];

  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Workshop by Truck"
        urdu="ٹرک وار ورکشاپ خرچہ"
        icon={<Wrench />}
        subtitle={<span dir="auto">What each truck cost in the workshop, against the km it drove (GPS), and when its oil, tyres and battery were last paid for. · ہر ٹرک کا خرچہ، جی پی ایس کلومیٹر کے مقابلے میں۔</span>}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {RANGES.map((r) => (
            <button key={r.k} onClick={() => setRange(r.k)} className={`rounded-md px-2.5 py-1 ${range === r.k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{r.l}</button>
          ))}
        </div>
        {loading && <Loader2 className="w-4 h-4 animate-spin text-[#6B7280]" />}
      </div>

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div>{err}</div>
          <button type="button" onClick={reload} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Reading the GPS trails… · جی پی ایس دیکھ رہے ہیں…</div>
      ) : trucks.length === 0 ? (
        <Card><Empty icon={<Wrench />} title="No workshop expense in these dates" /></Card>
      ) : (
        <Card bodyClassName="">
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr>
                  <th className="text-left px-3 py-2">Truck · ٹرک</th>
                  {KINDS.map(([k, l]) => <th key={k} className="text-right px-2"><span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: CAT_COLOR[k] }} />{l}</span></th>)}
                  <th className="text-right px-2">Total PKR</th>
                  <th className="text-right px-2" title="GPS distance in these dates (at most the last year)">km (GPS)</th>
                  <th className="text-right px-2" title="Workshop cost for every 1,000 km driven">PKR / 1,000 km</th>
                  <th className="text-left px-2">Mobil oil last paid</th>
                  <th className="text-left px-2">Tyres last</th>
                  <th className="text-left px-3">Battery last</th>
                </tr>
              </thead>
              <tbody>
                {trucks.map((t) => (
                  <tr key={t.key} className={`border-t border-[#F1F4F9] ${t.highVsFleet || t.flagged ? "bg-[#FFFBEB]" : ""}`}>
                    <td className="px-3 py-2 font-semibold whitespace-nowrap">{t.truck}{t.flagged > 0 && <span className="ml-1.5 rounded-full bg-[#FEF3C7] text-[#92400E] px-1.5 py-0.5 text-[10px] font-semibold" title="entries worth a look — see Expenses">{t.flagged} to check</span>}</td>
                    {KINDS.map(([k]) => <td key={k} className="px-2 text-right tabular-nums">{t.byCat[k] ? n0(t.byCat[k]) : <span className="text-[#D1D5DB]">—</span>}</td>)}
                    <td className="px-2 text-right tabular-nums font-semibold">{n0(t.total)}</td>
                    <td className="px-2 text-right tabular-nums">{t.km != null ? n0(t.km) : <span className="text-[#9CA3AF]">no GPS</span>}</td>
                    <td className={`px-2 text-right tabular-nums ${t.highVsFleet ? "font-bold text-[#B45309]" : ""}`}>{t.costPer1000km != null ? <>{n0(t.costPer1000km)}{t.highVsFleet && <TrendingUp className="inline w-3.5 h-3.5 ml-1" />}</> : <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-2 whitespace-nowrap">{t.lastOil ? <>{dmy(t.lastOil.date)} <span className="text-[#9CA3AF]">· {ago(t.lastOil.date)}</span>{t.kmSinceOil != null && <div className={`text-[11px] ${t.kmSinceOil > 15000 ? "text-[#B45309] font-semibold" : "text-[#6B7280]"}`}>{t.kmSinceOilPartial ? "at least " : ""}{n0(t.kmSinceOil)} km since (GPS{t.kmSinceOilPartial ? ` from ${dmy(t.gpsSince)}` : ""})</div>}</> : <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-2 whitespace-nowrap">{t.lastTyre ? <>{dmy(t.lastTyre.date)} <span className="text-[#9CA3AF]">· {ago(t.lastTyre.date)}</span></> : <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-3 whitespace-nowrap">{t.lastBattery ? <>{dmy(t.lastBattery.date)} <span className="text-[#9CA3AF]">· {ago(t.lastBattery.date)}</span></> : <span className="text-[#9CA3AF]">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 text-[11px] text-[#6B7280] border-t border-[#F1F4F9]" dir="auto">
            km = the truck's GPS distance in these dates (at most the last year). PKR per 1,000 km = workshop cost ÷ km × 1,000; <b className="text-[#B45309]">amber</b> = more than twice the middle truck{data.fleetCostPer1000km ? ` (PKR ${n0(data.fleetCostPer1000km)})` : ""}. “km since” counts from the day mobil oil was last paid for; amber after 15,000 km. Trucks with under 500 km of GPS are not compared.
          </div>
        </Card>
      )}
    </div>
  );
}
