/**
 * Workshop Overview · ورکشاپ کا جائزہ — what the trucks cost in the workshop, from the truck ledgers, by itself.
 */
import React, { useState } from "react";
import { Wrench, Loader2, AlertTriangle, BookOpen } from "lucide-react";
import { Card, Empty, KpiStrip, PageHeader } from "../ui/kit.tsx";
import { CAT_COLOR, RANGES, RangeKey, VERDICT, dmy, mon, n0, useWorkshop } from "./workshopShared.tsx";

type Feedback = (type: "success" | "error", message: string) => void;

export default function WorkshopOverview({ showFeedback, onNavigate }: { showFeedback: Feedback; onNavigate?: (wb: string, sheet: string, focus?: any) => void }) {
  const [range, setRange] = useState<RangeKey>("fy");
  const { data, err, loading, reload } = useWorkshop("", range, showFeedback);
  const s = data?.summary;
  const maxMonth = Math.max(1, ...(data?.months || []).map((m: any) => m.total));
  const maxTruck = Math.max(1, ...(data?.topTrucks || []).map((t: any) => t.total));
  const maxWork = Math.max(1, ...(data?.works || []).map((w: any) => w.total));
  const [openJob, setOpenJob] = useState<string | null>(null);
  const flagged = (data?.rows || []).filter((r: any) => r.flags.some((f: any) => f.level === "amber")).slice(0, 8);

  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Workshop Overview"
        urdu="ورکشاپ کا جائزہ"
        icon={<Wrench />}
        subtitle={<span dir="auto">What the trucks cost in the workshop — tyres, parts, garage, mobil oil, batteries. Written once in the truck ledger, it comes here by itself. · ورکشاپ میں ٹرکوں کا خرچہ — ٹائر، پرزے، گیراج، موبل آئل، بیٹری۔ ٹرک کھاتے میں ایک بار لکھیں، یہاں خود آ جاتا ہے۔</span>}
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
          <div className="font-semibold">The workshop figures could not be loaded · ورکشاپ کے اعداد نہیں کھل سکے</div>
          <div>{err}</div>
          <button type="button" onClick={reload} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading… · کھل رہا ہے…</div>
      ) : s.entries === 0 ? (
        <Card><Empty icon={<Wrench />} title="No workshop expense in these dates · ان تاریخوں میں ورکشاپ کا کوئی خرچہ نہیں" hint="Write a truck expense of the kind Tyre, Parts bill, Garage, Mobil oil or Battery in the truck's ledger — it appears here by itself. · ٹرک کے کھاتے میں ٹائر، پرزے (Parts bill)، گیراج، موبل آئل یا بیٹری کا خرچہ لکھیں — یہاں خود آ جائے گا۔" /></Card>
      ) : (
        <>
          <KpiStrip
            items={[
              { label: "Workshop cost PKR · خرچہ", value: n0(s.total), sub: s.total >= 1_000_000 ? `${(s.total / 1_000_000).toFixed(2)} M` : undefined },
              { label: "Entries · اندراجات", value: n0(s.entries) },
              { label: "Trucks · ٹرک", value: n0(s.trucks), sub: `PKR ${n0(s.avgPerTruck)} per truck · فی ٹرک` },
              { label: "Needs a look · دیکھیں", value: n0(s.flagged), tone: s.flagged ? "warn" : undefined, onClick: s.flagged ? () => onNavigate?.("workshop", "expenses") : undefined, sub: s.flagged ? "tap to see them · دیکھنے کے لیے دبائیں" : "nothing odd · سب ٹھیک" },
            ]}
          />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {data.cats.map((c: any) => (
              <div key={c.category} className="rounded-xl border border-[#E3E8EF] bg-white p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#4B5563]"><span className="w-2.5 h-2.5 rounded-full" style={{ background: CAT_COLOR[c.category] }} />{c.en} <span className="text-[#9CA3AF]" dir="rtl">{c.ur}</span></div>
                <div className="text-[18px] font-semibold tabular-nums mt-1">{n0(c.total)}</div>
                <div className="text-[11.5px] text-[#6B7280]">{c.count} entr{c.count === 1 ? "y" : "ies"} · اندراج{s.total ? ` · ${Math.round((c.total / s.total) * 100)}%` : ""}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card title="Month by month · مہینہ وار">
              <div className="space-y-1.5">
                {data.months.map((m: any) => (
                  <div key={m.month} className="flex items-center gap-2 text-[12px]">
                    <span className="w-14 text-[#6B7280] tabular-nums">{mon(m.month)}</span>
                    <div className="flex-1 h-4 rounded bg-[#F1F4F9] overflow-hidden"><div className="h-full bg-[#24539B]" style={{ width: `${Math.max(2, (m.total / maxMonth) * 100)}%` }} /></div>
                    <span className="w-24 text-right tabular-nums">{n0(m.total)}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Trucks that cost the most · سب سے زیادہ خرچہ" actions={onNavigate && <button type="button" onClick={() => onNavigate("workshop", "by_truck")} className="text-[12px] font-semibold text-[#24539B] hover:underline">All trucks · تمام ٹرک →</button>}>
              <div className="space-y-1.5">
                {data.topTrucks.map((t: any) => (
                  <div key={t.truck} className="flex items-center gap-2 text-[12px]">
                    <span className="w-24 font-semibold truncate">{t.truck}</span>
                    <div className="flex-1 h-4 rounded bg-[#F1F4F9] overflow-hidden"><div className="h-full bg-[#B45309]" style={{ width: `${Math.max(2, (t.total / maxTruck) * 100)}%` }} /></div>
                    <span className="w-24 text-right tabular-nums">{n0(t.total)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card title="By kind of work · کام کی قسم کے مطابق">
              <div className="space-y-1.5">
                {data.works.map((w: any) => (
                  <div key={w.work} className="flex items-center gap-2 text-[12px]">
                    <span className="w-44 truncate" title={`${w.en} · ${w.ur}`}>{w.en} <span className="text-[#9CA3AF]" dir="rtl">{w.ur}</span></span>
                    <div className="flex-1 h-4 rounded bg-[#F1F4F9] overflow-hidden"><div className="h-full bg-[#0F766E]" style={{ width: `${Math.max(2, (w.total / maxWork) * 100)}%` }} /></div>
                    <span className="w-24 text-right tabular-nums">{n0(w.total)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[11.5px] text-[#6B7280]" dir="auto">The kind of work is read from the words of the ledger line (engine, gearbox, brakes, springs…). If it does not say, it is “General repair” or “Spare parts”. · کام کی قسم کھاتے کی لائن کے الفاظ سے پڑھی جاتی ہے۔ نہ لکھا ہو تو “عام مرمت” یا “پرزے” شمار ہوتا ہے۔</div>
            </Card>
            <Card title="Biggest jobs — is the cost right? · سب سے بڑے کام — کیا خرچہ ٹھیک ہے؟" bodyClassName="">
              <ul className="divide-y divide-[#F1F4F9]">
                {data.jobs.slice(0, 8).map((j: any) => (
                  <li key={j.id} className="px-4 py-2.5 text-[12.5px]">
                    <button type="button" className="w-full text-left flex flex-wrap items-center gap-x-3 gap-y-1" onClick={() => setOpenJob(openJob === j.id ? null : j.id)}>
                      <b className="w-20 shrink-0">{j.truck}</b>
                      <span className="flex-1 min-w-[140px]">{j.workEn} <span className="text-[#9CA3AF]" dir="rtl">{j.workUr}</span>{j.vendor ? <span className="text-[#6B7280]"> · {j.vendor}</span> : null}</span>
                      <span className="tabular-nums font-semibold">{n0(j.total)}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${VERDICT[j.verdict].cls}`}>{VERDICT[j.verdict].en} · {VERDICT[j.verdict].ur}</span>
                    </button>
                    {openJob === j.id && (
                      <div className="mt-1.5 space-y-1 rounded-lg bg-[#F8FAFC] p-2.5 text-[#374151]">
                        <div dir="auto">{j.en}</div>
                        <div dir="rtl">{j.ur}</div>
                        {onNavigate && j.ledgerId && <button type="button" onClick={() => onNavigate("khata", "truck_ledgers", { ledgerId: j.ledgerId, entryId: j.entryIds?.[0] })} className="inline-flex items-center gap-1 text-[#24539B] hover:underline"><BookOpen className="w-3.5 h-3.5" /> ledger · کھاتہ</button>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          {flagged.length > 0 && (
            <Card title={<span className="flex items-center gap-1.5 text-[#92400E]"><AlertTriangle className="w-4 h-4" /> Worth a look · دیکھنے کی چیزیں</span>} bodyClassName="">
              <ul className="divide-y divide-[#F1F4F9]">
                {flagged.map((r: any) => (
                  <li key={r.id} className="px-4 py-2.5 text-[12.5px] flex flex-wrap items-start gap-x-3 gap-y-0.5">
                    <b className="w-20">{r.truck}</b>
                    <span className="tabular-nums text-[#6B7280] w-20">{dmy(r.date)}</span>
                    <span className="tabular-nums w-24">{r.label} · {n0(r.paid)}</span>
                    <span className="flex-1 min-w-[220px] text-[#92400E]" dir="auto">{r.flags.filter((f: any) => f.level === "amber").map((f: any) => <span key={f.code} className="block">{f.text}{f.textUr ? <span className="block mt-0.5" dir="rtl">{f.textUr}</span> : null}</span>)}</span>
                    {onNavigate && <button type="button" onClick={() => onNavigate("khata", "truck_ledgers", { ledgerId: r.ledgerId, entryId: r.id })} className="inline-flex items-center gap-1 text-[#24539B] hover:underline"><BookOpen className="w-3.5 h-3.5" /> ledger · کھاتہ</button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="rounded-xl border border-[#C9D7EC] bg-[#F5F9FF] px-4 py-3 text-[12.5px] text-[#1E3A8A] space-y-1" dir="auto">
            <div className="font-semibold">How this is worked out · حساب کیسے لگتا ہے</div>
            <div>Every truck-ledger expense of the kind <b>Tyre, Parts bill, Garage, Mobil oil or Battery</b> is a workshop expense; its truck is the ledger's truck. Nothing is typed here. If a repair was written under “Other”, change its kind in the ledger and it joins.</div>
            <div><b>What work, and is the cost right?</b> The words of the ledger line say what was done (“engine marmat”, “gearbox”, “springs”…) and the name after “TO” is the garage. Payments for the same work on the same truck within 45 days (and the same garage) are one <b>job</b>. Each job's total is compared with the earlier jobs of that kind of work on all trucks: usual, high (2× the middle or more, and above most earlier jobs) or very high (3× the middle). It needs at least 3 earlier jobs of that kind to judge.</div>
            <div>Other checks: the same amount twice within 3 days, the same engine / gearbox / brake work on a truck again soon, mobil oil again within 14 days, a battery again within 60 days, a garage charging far above the others, and a large amount that does not say what the work was.</div>
            <div dir="rtl" className="mt-2 pt-2 border-t border-[#C9D7EC] space-y-1.5 text-[13.5px] leading-relaxed">
              <div className="font-semibold">اردو میں — حساب کیسے لگتا ہے</div>
              <div>ٹرک کھاتے کا ہر وہ خرچہ جس کی قسم <b>ٹائر، پرزے (Parts bill)، گیراج، موبل آئل یا بیٹری</b> ہو، ورکشاپ کا خرچہ شمار ہوتا ہے؛ اس کا ٹرک وہی ہے جو کھاتے کا ہے۔ یہاں کچھ لکھنا نہیں پڑتا۔ اگر کوئی مرمت “Other” میں لکھی گئی ہو تو کھاتے میں اس کی قسم بدل دیں، وہ یہاں آ جائے گی۔</div>
              <div><b>کیا کام ہوا اور خرچہ ٹھیک ہے؟</b> کھاتے کی لائن کے الفاظ بتاتے ہیں کہ کیا کام ہوا (“engine marmat”، “gearbox”، “springs”…) اور “TO” کے بعد کا نام گیراج کا ہے۔ ایک ٹرک پر ایک ہی کام کی ۴۵ دن کے اندر (اسی گیراج کو) دی گئی ادائیگیاں ایک <b>کام (job)</b> شمار ہوتی ہیں۔ ہر کام کی کل رقم کا موازنہ تمام ٹرکوں پر اسی قسم کے پہلے کاموں سے کیا جاتا ہے: معمول، زیادہ (درمیانی خرچے کا ۲ گنا یا زیادہ، اور زیادہ تر پچھلے کاموں سے اوپر) یا بہت زیادہ (۳ گنا)۔ جانچ کے لیے اس قسم کے کم از کم ۳ پچھلے کام چاہئیں۔</div>
              <div>دوسری جانچیں: ۳ دن میں وہی رقم دو بار؛ ایک ٹرک پر وہی انجن / گیئر باکس / بریک کا کام جلدی دوبارہ؛ موبل آئل ۱۴ دن میں دوبارہ؛ بیٹری ۶۰ دن میں دوبارہ؛ کوئی گیراج جو دوسروں سے بہت مہنگا ہو؛ اور بڑی رقم جس میں کام نہیں لکھا۔</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
