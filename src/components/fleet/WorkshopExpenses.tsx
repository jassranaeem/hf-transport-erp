/**
 * Workshop Expenses · ورکشاپ کے خرچے — every tyre / parts / garage / mobil oil / battery expense of every truck, from the
 * truck ledgers, with what each one is and the checks. To change or remove one, open it in the truck ledger (the ledger
 * is where it is written and where its history is kept).
 */
import React, { useMemo, useState } from "react";
import { Wrench, Loader2, Search, BookOpen, Download, AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { Btn, Card, Empty, KpiStrip, PageHeader, inputCls } from "../ui/kit.tsx";
import { CAT_COLOR, RANGES, RangeKey, dmy, n0, useWorkshop } from "./workshopShared.tsx";

type Feedback = (type: "success" | "error", message: string) => void;
const CATS = [["all", "All · سب"], ["Tyre", "Tyres · ٹائر"], ["PartsBill", "Parts · پرزے"], ["Garage", "Garage · گیراج"], ["MobilOil", "Mobil oil · موبل آئل"], ["Battery", "Batteries · بیٹری"]] as const;

export default function WorkshopExpenses({ showFeedback, onNavigate }: { showFeedback: Feedback; onNavigate?: (wb: string, sheet: string, focus?: any) => void }) {
  const [range, setRange] = useState<RangeKey>("fy");
  const [cat, setCat] = useState<(typeof CATS)[number][0]>("all");
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const { data, err, loading, reload } = useWorkshop("", range, showFeedback);

  const rows: any[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.rows || []).filter((r: any) => {
      if (cat !== "all" && r.category !== cat) return false;
      if (onlyFlagged && !r.flags.some((f: any) => f.level === "amber")) return false;
      if (!t) return true;
      return [r.truck, r.description, r.label].join(" ").toLowerCase().includes(t);
    });
  }, [data, cat, q, onlyFlagged]);
  const total = rows.reduce((s, r) => s + r.paid, 0);

  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [dmy(r.date), r.truck, r.label, r.paid, r.method, r.description, r.flags.map((f: any) => f.text).join("; ")].map(esc).join(","));
    const blob = new Blob(["﻿" + [["Date", "Truck", "Kind", "Amount", "Paid by", "Description", "Checks"].map(esc).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `workshop-expenses-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const detail = (r: any) => (
    <div className="space-y-2 text-[12.5px]">
      <div className="text-[#374151]" dir="auto">{r.description || "—"}</div>
      <div className="text-[#6B7280]" dir="auto">Paid {r.method ? `by ${r.method}` : ""} · written in the ledger of <b>{r.truck}</b> · {r.method ? `ادائیگی: ${r.method}، ` : ""}<b>{r.truck}</b> کے کھاتے میں لکھا گیا</div>
      {r.flags.length > 0 && (
        <ul className="space-y-1">
          {r.flags.map((f: any) => (
            <li key={f.code} className={`flex items-start gap-1.5 ${f.level === "amber" ? "text-[#92400E]" : "text-[#6B7280]"}`} dir="auto"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> <span>{f.text}{f.textUr ? <span className="block mt-0.5" dir="rtl">{f.textUr}</span> : null}</span></li>
          ))}
        </ul>
      )}
      {onNavigate && <button type="button" onClick={(e) => { e.stopPropagation(); onNavigate("khata", "truck_ledgers", { ledgerId: r.ledgerId, entryId: r.id }); }} className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-[12px] hover:bg-[#F4F6FA]"><BookOpen className="w-3.5 h-3.5" /> Open in the truck ledger to change or remove · بدلنے یا ہٹانے کے لیے ٹرک کھاتے میں کھولیں</button>}
    </div>
  );

  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Workshop Expenses"
        urdu="ورکشاپ کے خرچے"
        icon={<Wrench />}
        subtitle={<span dir="auto">Every tyre, parts, garage, mobil oil and battery expense of every truck — picked up from the truck ledgers. · ہر ٹرک کے ٹائر، پرزے، گیراج، موبل آئل اور بیٹری کے تمام خرچے — ٹرک کھاتوں سے خود آتے ہیں۔</span>}
        actions={<Btn onClick={exportCsv} icon={<Download />} disabled={!rows.length}>Export · ایکسپورٹ</Btn>}
      />

      <KpiStrip
        items={[
          { label: "Entries · اندراجات", value: n0(rows.length) },
          { label: "Amount PKR · رقم", value: n0(total) },
          { label: "Needs a look · دیکھیں", value: n0(rows.filter((r) => r.flags.some((f: any) => f.level === "amber")).length), tone: "warn", onClick: () => setOnlyFlagged(!onlyFlagged), sub: onlyFlagged ? "showing only these · صرف یہی ✕" : "tap to show only these · صرف یہی دکھائیں" },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {RANGES.map((r) => (
            <button key={r.k} onClick={() => setRange(r.k)} className={`rounded-md px-2.5 py-1 ${range === r.k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{r.l}</button>
          ))}
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {CATS.map(([k, l]) => (
            <button key={k} onClick={() => setCat(k)} className={`rounded-md px-2.5 py-1 ${cat === k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{l}</button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2 top-1/2 -translate-y-1/2" />
          <input id="we-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Truck, garage, words… · ٹرک، گیراج، الفاظ… تلاش" className={`${inputCls} !pl-7 !py-1.5 !text-xs w-56`} />
        </div>
        {loading && <Loader2 className="w-4 h-4 animate-spin text-[#6B7280]" />}
      </div>

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div>{err}</div>
          <button type="button" onClick={reload} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading… · کھل رہا ہے…</div>
      ) : rows.length === 0 ? (
        <Card><Empty icon={<Wrench />} title="Nothing matches · کچھ نہیں ملا" hint="Write a truck expense of the kind Tyre, Parts bill, Garage, Mobil oil or Battery in the truck's ledger — it appears here by itself. · ٹرک کے کھاتے میں ٹائر، پرزے، گیراج، موبل آئل یا بیٹری کا خرچہ لکھیں — یہاں خود آ جائے گا۔" /></Card>
      ) : (
        <Card bodyClassName="">
          {data.truncated && <div className="px-3 py-2 text-[12px] text-[#92400E] border-b border-[#F1F4F9]">Only the latest 3,000 are listed — choose fewer dates. · صرف تازہ ترین ۳۰۰۰ دکھائے گئے ہیں — کم تاریخیں چنیں۔</div>}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr><th className="w-6" /><th className="text-left px-2 py-2">Date · تاریخ</th><th className="text-left px-2">Truck · ٹرک</th><th className="text-left px-2">Kind · قسم</th><th className="text-left px-2">What it was for · تفصیل</th><th className="text-right px-2">Amount · رقم</th><th className="text-left px-2">Paid by · ادائیگی</th><th className="text-left px-2">Check · جانچ</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isOpen = open === r.id;
                  const warn = r.flags.some((f: any) => f.level === "amber");
                  return (
                    <React.Fragment key={r.id}>
                      <tr onClick={() => setOpen(isOpen ? null : r.id)} className={`border-t border-[#F1F4F9] cursor-pointer hover:brightness-95 ${warn ? "bg-[#FFFBEB]" : ""}`}>
                        <td className="pl-2 text-[#9CA3AF]">{isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap tabular-nums">{dmy(r.date)}</td>
                        <td className="px-2 font-semibold whitespace-nowrap">{r.truck}</td>
                        <td className="px-2 whitespace-nowrap"><span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: CAT_COLOR[r.category] }} />{r.label}</span></td>
                        <td className="px-2 max-w-[420px] truncate text-[#4B5563]" dir="auto" title={r.description}>{r.description}</td>
                        <td className="px-2 text-right tabular-nums font-semibold">{n0(r.paid)}</td>
                        <td className="px-2">{r.method || "—"}</td>
                        <td className="px-2">{warn ? <span className="rounded-full bg-[#FEF3C7] text-[#92400E] px-2 py-0.5 text-[10.5px] font-semibold">Check · دیکھیں</span> : <span className="text-[#166534]">✓</span>}</td>
                      </tr>
                      {isOpen && <tr className={`border-t border-[#F1F4F9] ${warn ? "bg-[#FFFBEB]" : "bg-[#FBFCFE]"}`}><td /><td colSpan={7} className="px-2 py-3">{detail(r)}</td></tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="sm:hidden divide-y divide-[#F1F4F9]">
            {rows.map((r) => {
              const warn = r.flags.some((f: any) => f.level === "amber");
              return (
                <div key={r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className={`p-3 ${warn ? "bg-[#FFFBEB]" : ""}`}>
                  <div className="flex items-baseline justify-between gap-2"><b className="text-[14px]">{r.truck}</b><span className="text-[12px] text-[#6B7280] tabular-nums">{dmy(r.date)}</span></div>
                  <div className="flex items-center justify-between text-[13px] tabular-nums"><span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: CAT_COLOR[r.category] }} />{r.label}</span><b>PKR {n0(r.paid)}</b></div>
                  <div className="text-[12px] text-[#6B7280] line-clamp-2" dir="auto">{r.description}</div>
                  {open === r.id && <div className="mt-2 border-t border-[#E5E7EB] pt-2">{detail(r)}</div>}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
