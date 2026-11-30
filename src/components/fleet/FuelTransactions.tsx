/**
 * Fuel Transactions · فیول ٹرانزیکشنز — every fuel entry as a proper register that can be corrected.
 *
 * Add, edit and remove an entry; every change is written down — who did it, when, and what it was before — and is
 * shown under the entry's History. Diesel that was written in a truck ledger comes by itself: its truck, date and
 * amount belong to the ledger row (correct them there), while its litres, driver, trip, slip number and notes can be
 * corrected here (the system then leaves those alone).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Droplet, Plus, Search, Loader2, Pencil, Trash2, History, Download, BookOpen, AlertTriangle, Lock } from "lucide-react";
import { enterpriseFetch } from "../../../client/api.ts";
import { Btn, Card, Empty, Field, KpiStrip, PageHeader, SidePanel, inputCls } from "../ui/kit.tsx";

type Feedback = (type: "success" | "error", message: string) => void;
const n0 = (v: number) => Math.round(v || 0).toLocaleString("en-US");
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
// the database keeps UTC: a moment (when somebody did something, when a fill was typed) is shown in the viewer's own time.
// A truck-ledger row has a day only (stored as that day at 00:00), so it is shown as that day, not shifted.
const p2 = (n: number) => String(n).padStart(2, "0");
const ldmy = (iso: string) => { const d = new Date(iso); return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`; };
const lhm = (iso: string) => { const d = new Date(iso); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const rowDay = (r: any) => (r.source === "truck_ledger" ? dmy(r.date) : ldmy(r.date));
const rowTime = (r: any) => (r.source === "truck_ledger" ? "" : lhm(r.date));
const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const nowLocalInput = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
// "2026-11-02T00:00:00Z" (the database's clock, shown as is) → the value of a datetime-local input
const toInput = (iso: string) => { if (!iso) return nowLocalInput(); const d = new Date(iso); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const stamp = (iso: string) => (iso ? `${ldmy(iso)} ${lhm(iso)}` : "");
const rowStamp = (r: any) => (r.source === "truck_ledger" ? dmy(r.date) : stamp(r.date));
const SRC: Record<string, string> = { truck_ledger: "Truck ledger · ٹرک کھاتہ", trip_desk: "Trip Desk · ٹرپ ڈیسک", typed: "Typed here · ہاتھ سے" };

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
    return { from: `${y}-07-01`, to: isoDay(now) };
  }
  return { from: isoDay(new Date(now.getTime() - parseInt(k) * 86400_000)), to: isoDay(now) };
}

const levelChip = (level: string) =>
  level === "red" ? <span className="rounded-full bg-[#FEE2E2] text-[#991B1B] px-2 py-0.5 text-[10.5px] font-semibold">Suspicious · مشکوک</span>
  : level === "amber" ? <span className="rounded-full bg-[#FEF3C7] text-[#92400E] px-2 py-0.5 text-[10.5px] font-semibold">Check · دیکھیں</span>
  : <span className="rounded-full bg-[#DCFCE7] text-[#166534] px-2 py-0.5 text-[10.5px] font-semibold">OK · ٹھیک</span>;

export default function FuelTransactions({ showFeedback, onNavigate }: { showFeedback: Feedback; onNavigate?: (wb: string, sheet: string, focus?: any) => void }) {
  const feedback = useRef(showFeedback);
  feedback.current = showFeedback;
  const [range, setRange] = useState<(typeof RANGES)[number]["k"]>("90");
  const [q, setQ] = useState("");
  const [src, setSrc] = useState<"all" | "truck_ledger" | "typed" | "edited">("all");
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [panel, setPanel] = useState<{ mode: "view" | "edit" | "add"; row?: any } | null>(null);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);

  const load = useCallback(() => {
    setLoading(true);
    setErr(null);
    const r = rangeOf(range) as { from?: string; to?: string };
    const qs = new URLSearchParams({ ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}) });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120_000);
    enterpriseFetch(`/api/fuel-log?${qs}`, { signal: ac.signal })
      .then(setData)
      .catch((e) => {
        const m = e?.name === "AbortError" ? "This is taking too long — the server may be busy. Try again in a minute. · بہت دیر لگ رہی ہے — ایک منٹ بعد دوبارہ کوشش کریں۔" : e.message;
        setErr(m);
        feedback.current("error", m);
      })
      .finally(() => {
        clearTimeout(timer);
        setLoading(false);
      });
  }, [range]);
  useEffect(load, [load]);
  useEffect(() => {
    // every truck and driver (the server gives 10 rows unless asked for more)
    enterpriseFetch("/api/operations/vehicles?limit=3000").then((v) => setVehicles(v?.data || (Array.isArray(v) ? v : []))).catch(() => {});
    enterpriseFetch("/api/operations/drivers?limit=3000").then((d) => setDrivers(d?.data || (Array.isArray(d) ? d : []))).catch(() => {});
  }, []);

  const rows: any[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.rows || []).filter((r: any) => {
      if (src === "truck_ledger" && r.source !== "truck_ledger") return false;
      if (src === "typed" && r.source === "truck_ledger") return false;
      if (src === "edited" && !r.updatedBy) return false;
      if (!t) return true;
      return [r.vehicle, r.driver, r.trip, r.number, r.slip, r.notes].filter(Boolean).join(" ").toLowerCase().includes(t);
    });
  }, [data, q, src]);
  const totals = useMemo(() => ({ litres: rows.reduce((s, r) => s + r.litres, 0), spent: rows.reduce((s, r) => s + r.total, 0) }), [rows]);

  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Date", "Time", "Truck", "Driver", "Trip", "Litres", "Rate", "Amount", "Paid by", "Slip", "Source", "Notes", "Last changed by", "Last changed at"];
    const lines = rows.map((r) => [rowDay(r), rowTime(r), r.vehicle, r.driver, r.trip, r.litres, r.rate, r.total, r.payment, r.slip, SRC[r.source], r.notes, r.updatedBy, r.updatedAt ? stamp(r.updatedAt) : ""].map(esc).join(","));
    const blob = new Blob(["﻿" + [head.map(esc).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fuel-transactions-${isoDay(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="p-3 space-y-3">
      <PageHeader
        title="Fuel Transactions"
        urdu="فیول ٹرانزیکشنز"
        icon={<Droplet />}
        subtitle={<span dir="auto">Every diesel entry. Add, correct or remove one — each change is recorded with who did it and when. · ہر ڈیزل اندراج۔ نیا لکھیں، درست کریں یا ہٹائیں — ہر تبدیلی کے ساتھ لکھا جاتا ہے کہ کس نے اور کب کی۔</span>}
        actions={
          <>
            <Btn onClick={exportCsv} icon={<Download />} disabled={!rows.length}>Export · ایکسپورٹ</Btn>
            <Btn kind="primary" onClick={() => setPanel({ mode: "add" })} icon={<Plus />}>Add fuel · نیا اندراج</Btn>
          </>
        }
      />

      <KpiStrip
        items={[
          { label: "Entries · اندراجات", value: n0(rows.length) },
          { label: "Litres · لیٹر", value: n0(totals.litres), sub: "some worked out from the amount · کچھ رقم سے نکالے گئے" },
          { label: "Amount PKR · رقم", value: n0(totals.spent) },
          { label: "Corrected by hand · درست کیے", value: n0((data?.rows || []).filter((r: any) => r.updatedBy).length), onClick: () => setSrc(src === "edited" ? "all" : "edited"), sub: "tap to show only these · صرف یہی دکھائیں" },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {RANGES.map((r) => (
            <button key={r.k} onClick={() => setRange(r.k)} className={`rounded-md px-2.5 py-1 ${range === r.k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{r.l}</button>
          ))}
        </div>
        <div className="inline-flex rounded-lg border border-[#CBD5E1] p-0.5 bg-white">
          {([["all", "All · سب"], ["truck_ledger", "From truck ledgers · ٹرک کھاتوں سے"], ["typed", "Typed / Trip Desk · ہاتھ سے / ٹرپ ڈیسک"], ["edited", "Corrected · درست کیے"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setSrc(k)} className={`rounded-md px-2.5 py-1 ${src === k ? "bg-[#24539B] text-white font-semibold" : "text-[#4B5563]"}`}>{l}</button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2 top-1/2 -translate-y-1/2" />
          <input id="ft-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Truck, driver, trip, slip… · ٹرک، ڈرائیور، ٹرپ، سلپ… تلاش" className={`${inputCls} !pl-7 !py-1.5 !text-xs w-56`} />
        </div>
        {loading && <Loader2 className="w-4 h-4 animate-spin text-[#6B7280]" />}
      </div>

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div className="font-semibold">The transactions could not be loaded · ٹرانزیکشنز نہیں کھل سکیں</div>
          <div>{err}</div>
          <button type="button" onClick={load} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading… · کھل رہا ہے…</div>
      ) : rows.length === 0 ? (
        <Card><Empty icon={<Droplet />} title="No fuel entries here · یہاں کوئی فیول اندراج نہیں" hint="Diesel written in a truck ledger appears by itself; use “Add fuel” for fuel that is in no ledger. · ٹرک کھاتے میں لکھا ڈیزل خود آ جاتا ہے؛ جو ڈیزل کسی کھاتے میں نہیں اس کے لیے “Add fuel” استعمال کریں۔" /></Card>
      ) : (
        <Card bodyClassName="">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]">
                <tr>
                  <th className="text-left px-3 py-2">Date &amp; time · تاریخ و وقت</th>
                  <th className="text-left px-2">Truck · ٹرک</th>
                  <th className="text-left px-2">Driver · ڈرائیور</th>
                  <th className="text-left px-2">Trip · ٹرپ</th>
                  <th className="text-right px-2">Litres · لیٹر</th>
                  <th className="text-right px-2">Rate · ریٹ</th>
                  <th className="text-right px-2">Amount · رقم</th>
                  <th className="text-left px-2">Paid by · ادائیگی</th>
                  <th className="text-left px-2">Slip · سلپ</th>
                  <th className="text-left px-2">Source · ماخذ</th>
                  <th className="text-left px-2">Check · جانچ</th>
                  <th className="text-left px-2">Last change · آخری تبدیلی</th>
                  <th className="w-24" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => setPanel({ mode: "view", row: r })} className={`border-t border-[#F1F4F9] cursor-pointer hover:bg-[#F8FAFC] ${r.level === "red" ? "bg-[#FEF2F2]" : ""}`}>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{rowDay(r)} <span className="text-[#9CA3AF]">{rowTime(r)}</span></td>
                    <td className="px-2 font-semibold whitespace-nowrap">{r.vehicle || "—"}</td>
                    <td className="px-2" dir="auto">{r.driver || <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-2 whitespace-nowrap">{r.trip || <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-2 text-right tabular-nums whitespace-nowrap">{r.litresEstimated ? <span title="worked out from the amount">≈ </span> : ""}{n0(r.litres)}</td>
                    <td className="px-2 text-right tabular-nums">{n0(r.rate)}</td>
                    <td className="px-2 text-right tabular-nums font-semibold">{n0(r.total)}</td>
                    <td className="px-2">{r.payment === "Bank" ? "Bank" : r.payment || "Cash"}</td>
                    <td className="px-2 whitespace-nowrap">{r.slip || <span className="text-[#9CA3AF]">—</span>}</td>
                    <td className="px-2 whitespace-nowrap text-[#4B5563]">{SRC[r.source]}</td>
                    <td className="px-2">{levelChip(r.level)}</td>
                    <td className="px-2 text-[11.5px] text-[#4B5563] whitespace-nowrap">{r.updatedBy ? <><b>{r.updatedBy}</b><br />{stamp(r.updatedAt)}</> : <span className="text-[#9CA3AF]">not changed · نہیں بدلا</span>}</td>
                    <td className="px-2 whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                      <button type="button" title="Edit · درست کریں" onClick={() => setPanel({ mode: "edit", row: r })} className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#EAF0F8] hover:text-[#24539B]"><Pencil className="w-4 h-4" /></button>
                      <button type="button" title="History — who changed what · تاریخچہ — کس نے کیا بدلا" onClick={() => setPanel({ mode: "view", row: r })} className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#EAF0F8] hover:text-[#24539B]"><History className="w-4 h-4" /></button>
                      <button type="button" title="Remove · ہٹائیں" onClick={() => setPanel({ mode: "view", row: { ...r, _askRemove: true } })} className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="md:hidden divide-y divide-[#F1F4F9]">
            {rows.map((r) => (
              <div key={r.id} onClick={() => setPanel({ mode: "view", row: r })} className={`p-3 ${r.level === "red" ? "bg-[#FEF2F2]" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <b className="text-[14px]">{r.vehicle || "—"}</b>
                  <span className="text-[12px] text-[#6B7280] tabular-nums">{rowDay(r)}</span>
                </div>
                <div className="text-[12px] text-[#4B5563]" dir="auto">{r.driver || "no driver · ڈرائیور نہیں"} · {r.trip || "no trip · ٹرپ نہیں"}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[13px] tabular-nums">
                  <span><b>{r.litresEstimated ? "≈ " : ""}{n0(r.litres)}</b> L</span>
                  <span>PKR <b>{n0(r.total)}</b></span>
                  {levelChip(r.level)}
                </div>
                {r.updatedBy && <div className="text-[11px] text-[#6B7280] mt-0.5">Changed by · تبدیل کرنے والا: {r.updatedBy} · {stamp(r.updatedAt)}</div>}
              </div>
            ))}
          </div>
          <div className="px-3 py-2 text-[11px] text-[#6B7280] border-t border-[#F1F4F9]" dir="auto">
            Click an entry to see everything about it and its history. A truck-ledger entry keeps its truck, date and amount from the ledger. · کسی اندراج پر کلک کریں تو اس کی پوری تفصیل اور تاریخچہ کھلتا ہے۔ ٹرک کھاتے سے آیا اندراج اپنا ٹرک، تاریخ اور رقم کھاتے سے ہی لیتا ہے۔
          </div>
        </Card>
      )}

      {panel?.mode === "view" && (
        <EntryPanel
          row={panel.row}
          onClose={() => setPanel(null)}
          onEdit={() => setPanel({ mode: "edit", row: panel.row })}
          onRemoved={() => { setPanel(null); load(); }}
          onNavigate={onNavigate}
          askRemove={!!panel.row._askRemove}
        />
      )}
      {(panel?.mode === "edit" || panel?.mode === "add") && (
        <EntryForm
          row={panel.mode === "edit" ? panel.row : null}
          vehicles={vehicles}
          drivers={drivers}
          onClose={() => setPanel(null)}
          onSaved={() => { setPanel(null); load(); }}
        />
      )}
    </div>
  );
}

// ---- one entry: everything about it, its history, and the remove button -------------------------------------
function EntryPanel({ row, onClose, onEdit, onRemoved, onNavigate, askRemove }: { row: any; onClose: () => void; onEdit: () => void; onRemoved: () => void; onNavigate?: (wb: string, sheet: string, focus?: any) => void; askRemove: boolean }) {
  const [hist, setHist] = useState<any>(null);
  const [removing, setRemoving] = useState(askRemove);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setHist(null);
    enterpriseFetch(`/api/fuel-log/transactions/${row.id}/history`).then(setHist).catch((e) => setHist({ error: e.message }));
  }, [row.id]);

  const remove = async () => {
    setBusy(true);
    setErr(null);
    try {
      await enterpriseFetch(`/api/fuel/transactions/${row.id}?reason=${encodeURIComponent(reason)}`, { method: "DELETE" });
      onRemoved();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const L = ({ k, v }: { k: string; v: React.ReactNode }) => (
    <div className="flex justify-between gap-4 border-b border-dashed border-[#E5E7EB] py-1.5 text-[12.5px]"><span className="text-[#6B7280]">{k}</span><span className="text-right font-medium text-[#111827]" dir="auto">{v}</span></div>
  );
  return (
    <SidePanel
      title={`${row.vehicle || "Fuel"} · ${n0(row.litres)} L · PKR ${n0(row.total)}`}
      subtitle={`${rowStamp(row)} · ${row.number}`}
      onClose={onClose}
      actions={
        <div className="flex flex-wrap gap-2">
          <Btn kind="primary" size="sm" onClick={onEdit} icon={<Pencil />}>Edit · درست کریں</Btn>
          <Btn kind="danger" size="sm" onClick={() => setRemoving(true)} icon={<Trash2 />}>Remove · ہٹائیں</Btn>
          {onNavigate && row.ledgerId && <Btn size="sm" onClick={() => onNavigate("khata", "truck_ledgers", { ledgerId: row.ledgerId, entryId: row.ledgerEntryId })} icon={<BookOpen />}>Open in the truck ledger · ٹرک کھاتے میں کھولیں</Btn>}
        </div>
      }
    >
      {removing && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 space-y-2 text-[12.5px]" dir="auto">
          <div className="font-semibold text-[#991B1B]">Remove this entry? · یہ اندراج ہٹائیں؟</div>
          <div className="text-[#7F1D1D]">
            {row.source === "truck_ledger"
              ? "It disappears from the fuel screens and will not come back by itself. The diesel row in the truck ledger stays as it is (the money was spent). · یہ فیول اسکرینوں سے ہٹ جائے گا اور خود واپس نہیں آئے گا۔ ٹرک کھاتے کی ڈیزل والی لائن ویسی ہی رہے گی (پیسے خرچ ہو چکے)۔"
              : "It disappears from the fuel screens and the expense it posted to the books is taken back. · یہ فیول اسکرینوں سے ہٹ جائے گا اور اس کا کھاتوں میں لگا خرچہ واپس ہو جائے گا۔"}{" "}
            Who removed it and when is recorded. · کس نے اور کب ہٹایا، یہ لکھا جاتا ہے۔
          </div>
          <input id="ft-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? (e.g. entered twice) · وجہ؟ (مثلاً دو بار لکھا گیا)" className={inputCls} />
          {err && <div className="text-[#B91C1C]">{err}</div>}
          <div className="flex gap-2">
            <Btn kind="danger" size="sm" onClick={remove} disabled={busy} icon={busy ? <Loader2 className="animate-spin" /> : <Trash2 />}>Yes, remove · ہاں، ہٹائیں</Btn>
            <Btn size="sm" onClick={() => setRemoving(false)}>Keep it · رہنے دیں</Btn>
          </div>
        </div>
      )}

      {row.level !== "ok" && row.flags?.length > 0 && (
        <div className={`rounded-xl border p-3 text-[12.5px] space-y-1 ${row.level === "red" ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]" : "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"}`} dir="auto">
          <div className="font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> What the check found · جانچ میں کیا ملا</div>
          {row.flags.map((f: any) => <div key={f.code}>• {f.detail}{f.detailUr ? <div className="ml-3" dir="rtl">{f.detailUr}</div> : null}</div>)}
          {onNavigate && <button type="button" className="underline font-semibold" onClick={() => onNavigate("fuel", "theft")}>See the proof in Theft &amp; Security Alerts → ثبوت چوری الرٹس میں دیکھیں</button>}
        </div>
      )}

      <Card title="Details · تفصیل">
        <div>
          <L k="Truck · ٹرک" v={row.vehicle || "—"} />
          <L k="Driver · ڈرائیور" v={row.driver || "—"} />
          <L k="Trip · ٹرپ" v={row.trip || "—"} />
          <L k="Date &amp; time · تاریخ و وقت" v={row.source === "truck_ledger" ? `${dmy(row.date)} (the ledger records the day only · کھاتے میں صرف دن لکھا ہوتا ہے)` : stamp(row.date)} />
          <L k="Litres · لیٹر" v={`${row.litresEstimated ? "≈ " : ""}${row.litres} L${row.litresEstimated ? " (worked out from the amount · رقم سے نکالے گئے)" : ""}`} />
          <L k="Rate per litre · فی لیٹر ریٹ" v={`Rs ${n0(row.rate)}`} />
          <L k="Amount · رقم" v={`PKR ${n0(row.total)}`} />
          <L k="Paid by · ادائیگی" v={row.payment === "Bank" ? "Bank / online · بینک / آن لائن" : row.payment === "Cash" || !row.payment ? "Cash · نقد" : row.payment} />
          <L k="Slip no. · سلپ نمبر" v={row.slip || "—"} />
          <L k="Odometer · اوڈو میٹر" v={row.odometer ? `${n0(row.odometer)} km` : "not entered · درج نہیں"} />
          <L k="Source · ماخذ" v={SRC[row.source]} />
          {row.ledgerDescription && <L k="Ledger line · کھاتے کی لائن" v={row.ledgerDescription} />}
          {row.legKm != null && <L k="GPS distance to the next fill · اگلی فل تک جی پی ایس فاصلہ" v={`${n0(row.legKm)} km${row.legKmpl != null ? ` · ${row.legKmpl} km per litre · کلومیٹر فی لیٹر` : ""}`} />}
          {row.notes && <L k="Notes · نوٹ" v={row.notes} />}
        </div>
      </Card>

      <Card title="History · کس نے کیا بدلا">
        {!hist ? (
          <div className="p-4 text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading… · کھل رہا ہے…</div>
        ) : hist.error ? (
          <div className="p-4 text-sm text-[#991B1B]">{hist.error}</div>
        ) : (
          <ol className="p-4 space-y-3">
            {hist.events.map((e: any, i: number) => (
              <li key={i} className="text-[12.5px] border-l-2 border-[#C9D7EC] pl-3">
                <div className="font-semibold text-[#111827]">{({ Entered: "Entered · درج کیا", Changed: "Changed · بدلا", Removed: "Removed · ہٹایا" } as Record<string, string>)[e.action] || e.action} <span className="font-normal text-[#4B5563]">by · از</span> {e.by}</div>
                <div className="text-[11.5px] text-[#6B7280] tabular-nums">{stamp(e.at)}</div>
                {e.changes.map((c: any, j: number) => (
                  <div key={j} className="text-[12px] mt-0.5" dir="auto"><span className="text-[#6B7280]">{c.field}:</span> <span className="line-through text-[#9CA3AF]">{c.from}</span> → <b>{c.to}</b></div>
                ))}
                {e.reason && <div className="text-[12px] mt-0.5 text-[#4B5563]" dir="auto">Reason · وجہ: {e.reason}</div>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </SidePanel>
  );
}

// ---- add / edit form ------------------------------------------------------------------------------------------
function EntryForm({ row, vehicles, drivers, onClose, onSaved }: { row: any | null; vehicles: any[]; drivers: any[]; onClose: () => void; onSaved: () => void }) {
  const editing = !!row;
  const fromLedger = editing && row.source === "truck_ledger";
  const [f, setF] = useState({
    vehicleId: row?.vehicleId ? String(row.vehicleId) : "",
    when: row ? toInput(row.date) : nowLocalInput(),
    driverId: row?.driverId ? String(row.driverId) : "",
    tripId: row?.tripId ? String(row.tripId) : "",
    litres: row ? String(row.litres) : "",
    rate: row ? String(row.rate) : "",
    amount: row ? String(row.total) : "",
    paymentType: row?.payment === "Bank" ? "Bank" : "Cash",
    invoiceNumber: row?.slip || "",
    odometer: row?.odometer ? String(row.odometer) : "",
    notes: row?.notes || "",
    reason: "",
  });
  const [touched, setTouched] = useState({ driver: editing, trip: editing, rate: editing, odometer: editing });
  const [trips, setTrips] = useState<any[]>([]);
  const [auto, setAuto] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const num = (v: string) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);

  // the truck's trips to choose from; in add mode the truck's trip, driver, diesel price of the day and odometer fill themselves
  useEffect(() => {
    if (!f.vehicleId) { setTrips([]); setAuto(null); return; }
    let live = true;
    enterpriseFetch(`/api/fuel-log/trips?vehicleId=${f.vehicleId}`).then((t) => live && setTrips(Array.isArray(t) ? t : [])).catch(() => {});
    if (!fromLedger) {
      const at = f.when && !Number.isNaN(new Date(f.when).getTime()) ? `&at=${encodeURIComponent(new Date(f.when).toISOString())}` : "";
      enterpriseFetch(`/api/fuel/auto-fill?vehicleId=${f.vehicleId}${at}`)
        .then((a) => {
          if (!live) return;
          setAuto(a);
          setF((g) => {
            const rate = !touched.rate && a.dieselRate ? String(a.dieselRate) : g.rate;
            return {
              ...g,
              driverId: !touched.driver && a.driver?.id ? String(a.driver.id) : g.driverId,
              tripId: !touched.trip && a.trip?.id ? String(a.trip.id) : g.tripId,
              odometer: !touched.odometer && a.suggestedOdometer ? String(a.suggestedOdometer) : g.odometer,
              rate,
              litres: !touched.rate && num(rate) > 0 && num(g.amount) > 0 ? String(Math.round((num(g.amount) / num(rate)) * 100) / 100) : g.litres,
            };
          });
        })
        .catch(() => {});
    }
    return () => { live = false; };
  }, [f.vehicleId, f.when]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLRA = (field: "litres" | "rate" | "amount", value: string) => {
    if (field === "rate") setTouched((t) => ({ ...t, rate: true }));
    setF((g) => {
      const h = { ...g, [field]: value };
      const l = num(h.litres), r = num(h.rate), a = num(h.amount);
      if (field === "amount") { if (r > 0 && a > 0) h.litres = String(Math.round((a / r) * 100) / 100); }
      else if (field === "litres") { if (l > 0) { if (r > 0) h.amount = String(Math.round(l * r)); else if (a > 0) h.rate = String(Math.round((a / l) * 100) / 100); } }
      else if (field === "rate") { if (l > 0 && r > 0) h.amount = String(Math.round(l * r)); else if (a > 0 && r > 0) h.litres = String(Math.round((a / r) * 100) / 100); }
      return h;
    });
  };

  const save = async () => {
    setErr(null);
    if (!f.vehicleId) return setErr("Choose the truck · ٹرک منتخب کریں");
    if (fromLedger) {
      if (!(num(f.litres) > 0)) return setErr("Write the litres · لیٹر لکھیں");
    } else if (!(num(f.litres) > 0 || num(f.amount) > 0) || !(num(f.rate) > 0 || (num(f.litres) > 0 && num(f.amount) > 0))) {
      return setErr("Write the litres (or the amount paid) and the rate · لٹر (یا رقم) اور ریٹ لکھیں");
    }
    setBusy(true);
    try {
      const body = {
        vehicleId: parseInt(f.vehicleId),
        driverId: f.driverId ? parseInt(f.driverId) : null,
        tripId: f.tripId ? parseInt(f.tripId) : null,
        litres: f.litres,
        rate: f.rate || String(num(f.amount) / Math.max(num(f.litres), 1)),
        amount: f.amount,
        when: f.when ? new Date(f.when).toISOString() : undefined,
        paymentType: f.paymentType,
        invoiceNumber: f.invoiceNumber,
        odometer: f.odometer,
        notes: f.notes,
      };
      if (editing) await enterpriseFetch(`/api/fuel/transactions/${row.id}`, { method: "PUT", body: JSON.stringify({ ...body, reason: f.reason }) });
      else await enterpriseFetch("/api/fuel/transactions", { method: "POST", body: JSON.stringify(body) });
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const locked = (why: string) => <span className="inline-flex items-center gap-1 text-[10.5px] text-[#9CA3AF]"><Lock className="w-3 h-3" /> {why}</span>;
  return (
    <SidePanel
      title={editing ? `Edit fuel entry · فیول اندراج درست کریں · ${row.vehicle}` : "Add fuel · نیا فیول اندراج"}
      subtitle={editing ? `${row.number} — your name and the time are recorded with the change · تبدیلی کے ساتھ آپ کا نام اور وقت لکھا جاتا ہے` : "For diesel that is in no truck ledger · اس ڈیزل کے لیے جو کسی ٹرک کھاتے میں نہیں"}
      onClose={onClose}
      actions={
        <div className="flex gap-2">
          <Btn kind="primary" size="sm" onClick={save} disabled={busy} icon={busy ? <Loader2 className="animate-spin" /> : undefined}>{editing ? "Save changes · تبدیلی محفوظ کریں" : "Save · محفوظ کریں"}</Btn>
          <Btn size="sm" onClick={onClose}>Cancel · منسوخ</Btn>
        </div>
      }
    >
      {fromLedger && (
        <div className="rounded-xl border border-[#C9D7EC] bg-[#F5F9FF] p-3 text-[12.5px] text-[#1E3A8A]" dir="auto">
          This diesel came from a truck ledger row, so its <b>truck, date, amount and how it was paid</b> belong to that row — correct them in the ledger. You can correct the litres, driver, trip, slip number, odometer and notes here; the system then leaves them as you set them.
          <span className="block mt-1" dir="rtl">یہ ڈیزل ٹرک کھاتے کی ایک لائن سے آیا ہے، اس لیے اس کا <b>ٹرک، تاریخ، رقم اور ادائیگی کا طریقہ</b> اسی لائن کا ہے — انہیں کھاتے میں درست کریں۔ لیٹر، ڈرائیور، ٹرپ، سلپ نمبر، اوڈو میٹر اور نوٹ آپ یہاں درست کر سکتے ہیں؛ پھر سسٹم انہیں ویسا ہی رہنے دیتا ہے جیسا آپ نے رکھا۔</span>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label={<>Truck · ٹرک {fromLedger && locked("from the ledger · کھاتے سے")}</>}>
          <select id="ftf-truck" value={f.vehicleId} disabled={fromLedger} onChange={(e) => setF({ ...f, vehicleId: e.target.value })} className={inputCls}>
            <option value="">Choose the truck… · ٹرک منتخب کریں…</option>
            {vehicles.map((v: any) => <option key={v.id} value={v.id}>{v.vehicleNumber}</option>)}
          </select>
        </Field>
        <Field label={<>Date &amp; time · تاریخ {fromLedger && locked("from the ledger · کھاتے سے")}</>}>
          <input id="ftf-when" type="datetime-local" value={f.when} disabled={fromLedger} onChange={(e) => setF({ ...f, when: e.target.value })} className={inputCls} />
        </Field>
        <Field label="Driver · ڈرائیور" hint={auto?.driver && !touched.driver ? `filled from ${auto.driver.from} · خود بھرا گیا` : undefined}>
          <select id="ftf-driver" value={f.driverId} onChange={(e) => { setTouched((t) => ({ ...t, driver: true })); setF({ ...f, driverId: e.target.value }); }} className={inputCls}>
            <option value="">No driver · ڈرائیور نہیں</option>
            {drivers.map((d: any) => <option key={d.id} value={d.id}>{d.driverName}</option>)}
          </select>
        </Field>
        <Field label="Trip · ٹرپ" hint={auto?.trip && !touched.trip ? "the truck's trip, filled by itself · ٹرک کی ٹرپ، خود بھری گئی" : undefined}>
          <select id="ftf-trip" value={f.tripId} onChange={(e) => { setTouched((t) => ({ ...t, trip: true })); setF({ ...f, tripId: e.target.value }); }} className={inputCls}>
            <option value="">No trip · ٹرپ نہیں</option>
            {f.tripId && !trips.some((t) => String(t.id) === f.tripId) && <option value={f.tripId}>{row?.trip || `Trip #${f.tripId}`}</option>}
            {trips.map((t: any) => <option key={t.id} value={t.id}>{t.number} · {t.date}{t.route ? ` · ${t.route}` : ""}</option>)}
          </select>
        </Field>
        <Field label="Litres · لیٹر"><input id="ftf-litres" inputMode="decimal" value={f.litres} onChange={(e) => setLRA("litres", e.target.value.replace(/[^\d.]/g, ""))} className={`${inputCls} tabular-nums`} /></Field>
        <Field label={<>Rate per litre · ریٹ {fromLedger && locked("amount ÷ litres · رقم ÷ لیٹر")}</>} hint={auto?.dieselRate && !touched.rate ? `diesel price of that day (Rs ${auto.dieselRate}) · اس دن کا ڈیزل ریٹ (${auto.dieselRate} روپے)` : undefined}>
          <input id="ftf-rate" inputMode="decimal" value={f.rate} disabled={fromLedger} onChange={(e) => setLRA("rate", e.target.value.replace(/[^\d.]/g, ""))} className={`${inputCls} tabular-nums`} />
        </Field>
        <Field label={<>Amount paid PKR · رقم {fromLedger && locked("from the ledger · کھاتے سے")}</>}>
          <input id="ftf-amount" inputMode="numeric" value={f.amount} disabled={fromLedger} onChange={(e) => setLRA("amount", e.target.value.replace(/[^\d.]/g, ""))} className={`${inputCls} tabular-nums font-semibold`} />
        </Field>
        <Field label={<>Paid by · ادائیگی {fromLedger && locked("from the ledger · کھاتے سے")}</>}>
          <select id="ftf-pay" value={f.paymentType} disabled={fromLedger} onChange={(e) => setF({ ...f, paymentType: e.target.value })} className={inputCls}>
            <option value="Cash">Cash · نقد</option>
            <option value="Bank">Bank / online · بینک / آن لائن</option>
          </select>
        </Field>
        <Field label="Slip / receipt no. · سلپ / رسید نمبر"><input id="ftf-slip" value={f.invoiceNumber} onChange={(e) => setF({ ...f, invoiceNumber: e.target.value })} className={inputCls} /></Field>
        <Field label="Odometer (km) · اوڈو میٹر" hint={auto?.suggestedOdometer && !touched.odometer ? "worked out from the GPS since the last fill · پچھلی فل کے بعد جی پی ایس سے نکالا گیا" : "optional · لازمی نہیں"}>
          <input id="ftf-odo" inputMode="numeric" value={f.odometer} onChange={(e) => { setTouched((t) => ({ ...t, odometer: true })); setF({ ...f, odometer: e.target.value.replace(/\D/g, "") }); }} className={`${inputCls} tabular-nums`} />
        </Field>
        <Field label="Notes · نوٹ" className="sm:col-span-2"><input id="ftf-notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className={inputCls} dir="auto" /></Field>
        {editing && <Field label="Why are you changing it? · تبدیلی کی وجہ کیا ہے؟" className="sm:col-span-2" hint="Kept in the history with your name and the time · تاریخچے میں آپ کے نام اور وقت کے ساتھ رہے گی"><input id="ftf-reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. litres corrected from the slip · مثلاً سلپ دیکھ کر لیٹر درست کیے" className={inputCls} dir="auto" /></Field>}
      </div>
      {num(f.litres) > 0 && num(f.amount) > 0 && <div className="text-[12px] text-[#4B5563] tabular-nums">{f.litres} L × Rs {f.rate || "?"} = PKR {n0(num(f.amount))}</div>}
      {err && <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12.5px] text-[#991B1B]" dir="auto">{err}</div>}
    </SidePanel>
  );
}
