/**
 * Theft & Security Alerts · چوری اور سیکیورٹی الرٹس — "is diesel being stolen?" with the proof.
 *
 * Every suspicious fill is a case with its evidence laid out in the order a person would check it: the fill, what the
 * GPS saw until the next fill, the sum (km ÷ benchmark = litres needed, litres drawn, litres over, rupees), the other
 * warning signs, and how often the same truck / driver repeats it. A case can be printed as a one-page evidence sheet.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ShieldAlert, RefreshCw, Loader2, ChevronDown, ChevronRight, Printer, BookOpen, Receipt, MapPin, Calculator, AlertTriangle, TrendingUp, CheckCircle2 } from "lucide-react";
import { enterpriseFetch } from "../../../client/api.ts";
import { Btn, Card, Empty, KpiStrip, PageHeader, Tabs } from "../ui/kit.tsx";
import { esc, fetchCompany, openPrint, shellHtml } from "../../lib/printDoc.ts";

type Feedback = (type: "success" | "error", message: string) => void;
const n0 = (v: number) => Math.round(v || 0).toLocaleString("en-US");
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");

const STRENGTH: Record<string, { cls: string; urdu: string; hint: string }> = {
  "Strong evidence": { cls: "bg-[#B91C1C] text-white", urdu: "پکا ثبوت", hint: "Several independent signs agree, backed by GPS. · کئی الگ نشانیاں ایک دوسرے سے ملتی ہیں اور جی پی ایس بھی تصدیق کرتا ہے۔" },
  Probable: { cls: "bg-[#F59E0B] text-white", urdu: "غالب امکان", hint: "The numbers do not add up; one more check would settle it. · حساب نہیں بیٹھتا؛ ایک اور جانچ سے بات صاف ہو جائے گی۔" },
  "Needs checking": { cls: "bg-[#E5E7EB] text-[#374151]", urdu: "جانچ طلب", hint: "A warning sign, not yet proof. · ایک انتباہ ہے، ابھی ثبوت نہیں۔" },
};
const KIND_ICON: Record<string, React.ReactNode> = {
  fill: <Receipt className="w-3.5 h-3.5" />, gps: <MapPin className="w-3.5 h-3.5" />, math: <Calculator className="w-3.5 h-3.5" />,
  flag: <AlertTriangle className="w-3.5 h-3.5" />, pattern: <TrendingUp className="w-3.5 h-3.5" />,
};
const DAYS = [{ k: 30, l: "30 days · ۳۰ دن" }, { k: 90, l: "90 days · ۹۰ دن" }, { k: 180, l: "6 months · ۶ ماہ" }, { k: 365, l: "1 year · ۱ سال" }];

export default function FuelTheftAlerts({ showFeedback, onNavigate }: { showFeedback: Feedback; onNavigate?: (wb: string, sheet: string, focus?: any) => void }) {
  const feedback = useRef(showFeedback);
  feedback.current = showFeedback;
  const [days, setDays] = useState(90);
  const [tab, setTab] = useState<"cases" | "trucks" | "drivers">("cases");
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [level, setLevel] = useState<"all" | "Strong evidence" | "Probable" | "Needs checking">("all");

  const load = useCallback((recheck = false) => {
    setLoading(true);
    setErr(null);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 150_000);
    (recheck ? enterpriseFetch("/api/fuel-log/sync", { method: "POST", signal: ac.signal }).catch(() => null) : Promise.resolve(null))
      .then(() => enterpriseFetch(`/api/fuel-log/theft?days=${days}`, { signal: ac.signal }))
      .then((d) => {
        setData(d);
        if (recheck) feedback.current("success", "Checked again against the truck ledgers and the GPS · ٹرک کھاتوں اور جی پی ایس سے دوبارہ جانچ لیا");
      })
      .catch((e) => {
        const m = e?.name === "AbortError" ? "This is taking too long — the server may be busy. Try again in a minute. · بہت دیر لگ رہی ہے — ایک منٹ بعد دوبارہ کوشش کریں۔" : e.message;
        setErr(m);
        feedback.current("error", m);
      })
      .finally(() => {
        clearTimeout(timer);
        setLoading(false);
      });
  }, [days]);
  useEffect(() => load(false), [load]);

  const s = data?.summary;
  const cases: any[] = (data?.cases || []).filter((c: any) => level === "all" || c.strength === level);

  const caseHtml = (c: any) => `
    <div style="break-inside:avoid;margin:0 0 14px;border:1px solid #cbd5e1;border-radius:6px;padding:10px 12px">
      <div style="display:flex;justify-content:space-between;gap:8px;font-weight:700;font-size:12.5px">
        <span>${esc(c.truck)} · ${esc(dmy(c.date))} · ${esc(c.litres)} L · PKR ${esc(n0(c.amount))}</span>
        <span style="color:${c.strength === "Strong evidence" ? "#B91C1C" : "#92400E"}">${esc(c.strength)}</span>
      </div>
      <div style="font-size:11px;color:#475569;margin:2px 0 6px">${esc(c.driver || "no driver")} · ${esc(c.trip || "no trip")} · ${esc(c.number)}${c.overLitres ? ` · over-drawn ${esc(c.overLitres)} L ≈ PKR ${esc(n0(c.overValue))}` : ""}</div>
      <ol style="margin:0;padding-left:18px;font-size:11px;line-height:1.5">
        ${c.evidence.map((e: any) => `<li><b>${esc(e.title)}${e.titleUr ? ` · ${esc(e.titleUr)}` : ""}.</b> ${esc(e.text)}${e.textUr ? `<div dir="rtl" style="margin-top:1px">${esc(e.textUr)}</div>` : ""}</li>`).join("")}
      </ol>
    </div>`;

  const print = (only?: any) => {
    void openPrint(async () => {
      const company = await fetchCompany();
      const list = only ? [only] : (data?.cases || []).filter((c: any) => c.strength !== "Needs checking");
      const body = `
        <p style="font-size:11px;margin:0 0 10px;line-height:1.5">Period: last ${data.days} days · ${esc(n0(s.fillsChecked))} fuel entries checked against the truck GPS · benchmark ${esc(data.params?.expectedKmPerLitre)} km per litre, margin ${esc(data.params?.tolerancePercent)}%.
        ${only ? "" : `Cases listed: ${list.length} (strong evidence and probable). Diesel drawn beyond what the road needed: ${esc(s.overLitres)} L ≈ PKR ${esc(n0(s.overValue))}.`}</p>
        ${list.map(caseHtml).join("") || "<p>No case.</p>"}
        <p style="font-size:10px;color:#64748b;margin-top:10px">This sheet shows numbers that could not be explained by the distance driven. It is the starting point for asking the driver and checking the slip — not a verdict. Truck-ledger entries record the day only, so their GPS distance is approximate.</p>
        <p dir="rtl" style="font-size:10.5px;color:#64748b;margin-top:2px">یہ شیٹ وہ اعداد دکھاتی ہے جو طے شدہ فاصلے سے سمجھ نہیں آتے۔ یہ ڈرائیور سے پوچھنے اور سلپ دیکھنے کی ابتدا ہے — کوئی فیصلہ نہیں۔ ٹرک کھاتے کی اندراج میں صرف دن لکھا ہوتا ہے، اس لیے ان کا جی پی ایس فاصلہ تقریباً ہے۔</p>`;
      return shellHtml({ title: only ? `Fuel evidence — ${only.truck}` : "Fuel Theft & Security Report", titleUrdu: "فیول چوری کی رپورٹ", company, bodyHtml: body, orientation: "portrait", ref: `FUEL-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}` });
    }, (m) => feedback.current("error", m));
  };

  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Theft & Security Alerts"
        urdu="چوری اور سیکیورٹی الرٹس"
        icon={<ShieldAlert />}
        subtitle={<span dir="auto">Every suspicious diesel entry with its proof: what was bought, what the GPS saw the truck drive, and the sum that does not add up. · ہر مشکوک ڈیزل کا ثبوت: کتنا لیا، جی پی ایس نے کتنا سفر دیکھا، اور حساب۔</span>}
        actions={
          <>
            <Btn onClick={() => load(true)} disabled={loading} icon={loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} title="Pick up new diesel from the truck ledgers and check again · نیا ڈیزل ٹرک کھاتوں سے اٹھائیں اور دوبارہ جانچیں">Check again · دوبارہ جانچیں</Btn>
            <Btn onClick={() => print()} disabled={!data || !s?.cases} icon={<Printer />}>Print report · رپورٹ پرنٹ کریں</Btn>
          </>
        }
      />

      <KpiStrip
        items={[
          { label: "Strong evidence · پکا ثبوت", value: s ? n0(s.strong) : "…", tone: s?.strong ? "bad" : undefined, onClick: () => { setTab("cases"); setLevel(level === "Strong evidence" ? "all" : "Strong evidence"); } },
          { label: "Probable · غالب", value: s ? n0(s.probable) : "…", tone: s?.probable ? "warn" : undefined, onClick: () => { setTab("cases"); setLevel(level === "Probable" ? "all" : "Probable"); } },
          { label: "Needs checking · جانچ", value: s ? n0(s.check) : "…", onClick: () => { setTab("cases"); setLevel(level === "Needs checking" ? "all" : "Needs checking"); } },
          { label: "Diesel over-drawn · زائد ڈیزل", value: s ? `${n0(s.overLitres)} L` : "…", tone: s?.overValue ? "bad" : undefined, sub: s ? `≈ PKR ${n0(s.overValue)}` : undefined },
          { label: "Entries checked · جانچے گئے", value: s ? n0(s.fillsChecked) : "…", sub: `last ${days} days · پچھلے ${days} دن` },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {DAYS.map((d) => (
            <button key={d.k} onClick={() => setDays(d.k)} className={`rounded-md px-2.5 py-1 ${days === d.k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{d.l}</button>
          ))}
        </div>
        {level !== "all" && <button onClick={() => setLevel("all")} className="rounded-full bg-[#F3F4F6] px-2.5 py-1">Showing · دکھا رہے ہیں: {level} ✕</button>}
        {loading && <Loader2 className="w-4 h-4 animate-spin text-[#6B7280]" />}
      </div>

      <div className="rounded-xl border border-[#C9D7EC] bg-[#F5F9FF] px-4 py-3 text-[12.5px] text-[#1E3A8A] space-y-1" dir="auto">
        <div className="font-semibold">How the proof is made · ثبوت کیسے بنتا ہے</div>
        <div>1. Every diesel entry (from the truck ledgers, Cash Book, Trip Desk) is matched to its truck, driver and trip.</div>
        <div>2. The truck's <b>GPS trail</b> between one fill and the next gives the km it really drove. Benchmark: <b>{data?.params?.expectedKmPerLitre ?? 3.5} km per litre</b> → litres the road needed = km ÷ {data?.params?.expectedKmPerLitre ?? 3.5}.</div>
        <div>3. Diesel drawn beyond that (and beyond the {data?.params?.tolerancePercent ?? 12}% margin) is <b>over-drawn</b>; its value is litres × the rate. Rapid refills, a tank-size fill, an odometer that goes backwards and fuel with no trip are separate signs.</div>
        <div>4. Signs that agree, GPS fixes behind the distance, and a truck or driver that repeats it make the case <b>stronger</b>; an amount whose litres were only worked out makes it <b>weaker</b>.</div>
        <div dir="rtl" className="mt-2 pt-2 border-t border-[#C9D7EC] space-y-1.5 text-[13.5px] leading-relaxed">
          <div className="font-semibold">اردو میں — ثبوت کیسے بنتا ہے</div>
          <div>۱۔ ہر ڈیزل اندراج (ٹرک کھاتے، کیش بک یا ٹرپ ڈیسک سے) اس کے ٹرک، ڈرائیور اور ٹرپ سے ملایا جاتا ہے۔</div>
          <div>۲۔ ایک فل سے اگلی فل تک ٹرک کی <b>جی پی ایس ٹریل</b> بتاتی ہے کہ ٹرک نے اصل میں کتنے کلومیٹر سفر کیا۔ معیار: <b>{data?.params?.expectedKmPerLitre ?? 3.5} کلومیٹر فی لیٹر</b> — یعنی سڑک کو درکار لیٹر = کلومیٹر ÷ {data?.params?.expectedKmPerLitre ?? 3.5}۔</div>
          <div>۳۔ جو ڈیزل اس سے زیادہ (اور {data?.params?.tolerancePercent ?? 12}٪ گنجائش سے بھی زیادہ) ڈلوایا گیا وہ <b>زائد ڈیزل</b> ہے؛ اس کی مالیت = زائد لیٹر × ریٹ۔ چند گھنٹوں میں دوبارہ فل، ٹینک جتنی فل، پیچھے جاتا اوڈو میٹر اور بغیر ٹرپ کا ڈیزل الگ نشانیاں ہیں۔</div>
          <div>۴۔ جتنی زیادہ نشانیاں ایک ساتھ ملیں، فاصلے کے پیچھے جتنے زیادہ جی پی ایس پوائنٹس ہوں، اور وہی ٹرک یا ڈرائیور بار بار ایسا کرے تو کیس <b>مضبوط</b> ہوتا ہے؛ اور جس رقم کے لیٹر صرف اندازے سے نکالے گئے ہوں اس سے کیس <b>کمزور</b> ہوتا ہے۔</div>
        </div>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: "cases", label: "Cases · کیسز", count: s?.cases },
          { id: "trucks", label: "By truck · ٹرک", count: data?.trucks?.length },
          { id: "drivers", label: "By driver · ڈرائیور", count: data?.drivers?.length },
        ]}
      />

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div className="font-semibold">The alerts could not be loaded · الرٹس نہیں کھل سکے</div>
          <div>{err}</div>
          <button type="button" onClick={() => load(false)} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Checking every fill against the GPS… · ہر فل کو جی پی ایس سے ملا رہے ہیں…</div>
      ) : tab === "cases" ? (
        cases.length === 0 ? (
          <Card><Empty icon={<CheckCircle2 />} title={data.cases.length ? "No case in this group · اس گروپ میں کوئی کیس نہیں" : "No suspicious fuel found · کوئی مشکوک ڈیزل نہیں ملا"} hint={data.cases.length ? undefined : `${n0(s.fillsChecked)} fuel entries of the last ${days} days were checked against the GPS and nothing stands out. · پچھلے ${days} دن کے ${n0(s.fillsChecked)} فیول اندراج جی پی ایس سے جانچے گئے، کچھ مشکوک نہیں ملا۔`} /></Card>
        ) : (
          <div className="space-y-2">
            {cases.map((c) => {
              const isOpen = open === c.id;
              const st = STRENGTH[c.strength];
              return (
                <div key={c.id} className={`rounded-xl border bg-white shadow-[0_1px_2px_rgba(16,24,40,.04)] ${c.strength === "Strong evidence" ? "border-[#FCA5A5]" : "border-[#E3E8EF]"}`}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : c.id)} className="w-full text-left px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="text-[#9CA3AF]">{isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</span>
                    <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${st.cls}`} title={st.hint}>{c.strength} · {st.urdu}</span>
                    <b className="text-[14px]">{c.truck}</b>
                    <span className="text-[12.5px] text-[#4B5563]" dir="auto">{c.driver || "no driver · ڈرائیور نہیں"} · {c.trip || "no trip · ٹرپ نہیں"}</span>
                    <span className="text-[12.5px] tabular-nums text-[#4B5563]">{dmy(c.date)}</span>
                    <span className="text-[13px] tabular-nums">{c.litresEstimated ? "≈ " : ""}<b>{c.litres}</b> L · PKR {n0(c.amount)}</span>
                    <span className="flex-1" />
                    {c.overLitres > 0 && <span className="text-[13px] font-semibold text-[#B91C1C] tabular-nums">{c.overLitres} L over · لیٹر زائد ≈ PKR {n0(c.overValue)}</span>}
                  </button>
                  <div className="px-4 pb-2 flex flex-wrap gap-1.5">
                    {c.flags.filter((f: any) => f.severity !== "Low").map((f: any) => (
                      <span key={f.code} className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${f.severity === "High" || f.severity === "Critical" ? "bg-[#FEE2E2] text-[#991B1B]" : "bg-[#FEF3C7] text-[#92400E]"}`}>{f.title}{f.titleUr ? ` · ${f.titleUr}` : ""}</span>
                    ))}
                  </div>
                  {isOpen && (
                    <div className="border-t border-[#EEF1F5] px-4 py-3 space-y-3 bg-[#FBFCFE] rounded-b-xl">
                      <ol className="space-y-2">
                        {c.evidence.map((e: any, i: number) => (
                          <li key={i} className={`flex gap-2.5 text-[12.5px] ${e.kind === "math" ? "rounded-lg bg-[#FFF7ED] border border-[#FED7AA] p-2.5" : ""}`}>
                            <span className="mt-0.5 shrink-0 w-6 h-6 rounded-full bg-[#EAF0F8] text-[#24539B] flex items-center justify-center">{KIND_ICON[e.kind]}</span>
                            <div className="min-w-0"><div className="font-semibold text-[#111827]">{e.title}{e.titleUr ? ` · ${e.titleUr}` : ""}</div><div className="text-[#374151]" dir="auto">{e.text}</div>{e.textUr && <div className="text-[#374151] mt-0.5 text-[13px]" dir="rtl">{e.textUr}</div>}</div>
                          </li>
                        ))}
                      </ol>
                      <div className="text-[11.5px] text-[#6B7280]" dir="auto">
                        What to do: ask {c.driver ? `${c.driver}` : "the driver"} for the pump slip{c.slip ? ` (${c.slip})` : ""}, compare the litres on it with the {c.litres} L written, and look at the truck's GPS trail for these days.
                        <span className="block mt-0.5" dir="rtl">کیا کریں: {c.driver ? c.driver : "ڈرائیور"} سے پمپ کی سلپ مانگیں{c.slip ? ` (${c.slip})` : ""}، سلپ پر لکھے لیٹر کو لکھے ہوئے {c.litres} لیٹر سے ملائیں، اور ان دنوں کی ٹرک کی جی پی ایس ٹریل دیکھیں۔</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Btn size="sm" onClick={() => print(c)} icon={<Printer />}>Print this evidence · یہ ثبوت پرنٹ کریں</Btn>
                        {onNavigate && <Btn size="sm" onClick={() => onNavigate("fuel", "fuel_transactions")} icon={<Receipt />}>Open Fuel Transactions · فیول ٹرانزیکشنز کھولیں</Btn>}
                        {onNavigate && c.ledgerId && <Btn size="sm" onClick={() => onNavigate("khata", "truck_ledgers", { ledgerId: c.ledgerId, entryId: c.ledgerEntryId })} icon={<BookOpen />}>Open in the truck ledger · ٹرک کھاتے میں کھولیں</Btn>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : tab === "trucks" ? (
        <Card bodyClassName="">
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr><th className="text-left px-3 py-2">Truck · ٹرک</th><th className="text-right px-2">Fills · فل</th><th className="text-right px-2">Litres drawn · ڈلوائے لیٹر</th><th className="text-right px-2">Km driven (GPS) · سفر کلومیٹر</th><th className="text-right px-2">Litres the road needed · درکار لیٹر</th><th className="text-right px-2">Over-drawn L · زائد لیٹر</th><th className="text-right px-2">km / L · کلومیٹر فی لیٹر</th><th className="text-right px-2">Value PKR · مالیت</th><th className="text-right px-3">Flagged fills · مشکوک فل</th></tr>
              </thead>
              <tbody>
                {data.trucks.map((t: any) => (
                  <tr key={t.vehicleId} className={`border-t border-[#F1F4F9] ${t.flagged >= 3 || (t.overdrawLitres > 0 && t.overdrawLitres > t.expectedLitres * 0.3) ? "bg-[#FEF2F2]" : ""}`}>
                    <td className="px-3 py-2 font-semibold">{t.vehicleNumber}</td>
                    <td className="px-2 text-right tabular-nums">{t.fills}</td>
                    <td className="px-2 text-right tabular-nums">{n0(t.litresDrawn)}</td>
                    <td className="px-2 text-right tabular-nums">{n0(t.distanceKm)}</td>
                    <td className="px-2 text-right tabular-nums">{n0(t.expectedLitres)}</td>
                    <td className={`px-2 text-right tabular-nums font-semibold ${t.overdrawLitres > 0 ? "text-[#B91C1C]" : ""}`}>{n0(t.overdrawLitres)}</td>
                    <td className="px-2 text-right tabular-nums">{t.impliedKmPerLitre ?? "—"}</td>
                    <td className="px-2 text-right tabular-nums text-[#B91C1C]">{t.overValue > 0 ? n0(t.overValue) : "—"}</td>
                    <td className="px-3 text-right tabular-nums">{t.flagged || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 text-[11px] text-[#6B7280] border-t border-[#F1F4F9]" dir="auto">Over-drawn = litres drawn − km driven ÷ {data.params?.expectedKmPerLitre} km per litre. Only fills that have a next fill to measure against are counted (the latest fill is still in the tank). · زائد = ڈلوائے گئے لیٹر − (سفر ÷ {data.params?.expectedKmPerLitre} کلومیٹر فی لیٹر)۔ صرف وہ فل گنی جاتی ہیں جن کی اگلی فل موجود ہو (تازہ ترین فل کا ڈیزل ابھی ٹینک میں ہے)۔</div>
        </Card>
      ) : (
        <Card bodyClassName="">
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr><th className="text-left px-3 py-2">Driver · ڈرائیور</th><th className="text-right px-2">Fills · فل</th><th className="text-right px-2">Litres drawn · ڈلوائے لیٹر</th><th className="text-right px-2">Km driven · سفر کلومیٹر</th><th className="text-right px-2">Litres the road needed · درکار لیٹر</th><th className="text-right px-2">Over-drawn L · زائد لیٹر</th><th className="text-right px-2">km / L · کلومیٹر فی لیٹر</th><th className="text-right px-2">Value PKR · مالیت</th><th className="text-right px-2">Flagged · مشکوک</th><th className="text-left px-3">Risk · خطرہ</th></tr>
              </thead>
              <tbody>
                {data.drivers.map((d: any) => (
                  <tr key={d.driverId} className={`border-t border-[#F1F4F9] ${d.riskLevel === "High" ? "bg-[#FEF2F2]" : ""}`}>
                    <td className="px-3 py-2 font-semibold" dir="auto">{d.driverName}</td>
                    <td className="px-2 text-right tabular-nums">{d.fills}</td>
                    <td className="px-2 text-right tabular-nums">{n0(d.litresDrawn)}</td>
                    <td className="px-2 text-right tabular-nums">{n0(d.distanceKm)}</td>
                    <td className="px-2 text-right tabular-nums">{n0(d.expectedLitres)}</td>
                    <td className={`px-2 text-right tabular-nums font-semibold ${d.overdrawLitres > 0 ? "text-[#B91C1C]" : ""}`}>{n0(d.overdrawLitres)}{d.overdrawPercent != null ? ` (${d.overdrawPercent}%)` : ""}</td>
                    <td className="px-2 text-right tabular-nums">{d.impliedKmPerLitre ?? "—"}</td>
                    <td className="px-2 text-right tabular-nums text-[#B91C1C]">{d.estimatedLossValue ? n0(d.estimatedLossValue) : "—"}</td>
                    <td className="px-2 text-right tabular-nums">{d.flagged || "—"}</td>
                    <td className="px-3"><span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${d.riskLevel === "High" ? "bg-[#FEE2E2] text-[#991B1B]" : d.riskLevel === "Medium" ? "bg-[#FEF3C7] text-[#92400E]" : "bg-[#DCFCE7] text-[#166534]"}`}>{({ High: "High · زیادہ", Medium: "Medium · درمیانہ", Low: "Low · کم" } as Record<string, string>)[d.riskLevel] || d.riskLevel}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
