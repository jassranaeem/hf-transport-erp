/**
 * Diesel Price · ڈیزل ریٹ — the diesel price (Rs per litre) with the date it started.
 * It changes about every fortnight: write the new price here with its date. Wherever a rate is needed and nobody wrote
 * one — litres worked out from a diesel amount in the truck ledger, the starting rate of the fuel form, the value of
 * over-drawn fuel — the price of THAT DAY is used. Diesel only, not petrol.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Droplet, Loader2, Trash2 } from "lucide-react";
import { enterpriseFetch } from "../../../client/api.ts";
import { Btn, Card, Field, PageHeader, inputCls } from "../ui/kit.tsx";

type Feedback = (type: "success" | "error", message: string) => void;
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export default function DieselPrice({ showFeedback }: { showFeedback: Feedback }) {
  const feedback = useRef(showFeedback);
  feedback.current = showFeedback;
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [date, setDate] = useState(today());
  const [rate, setRate] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setErr(null);
    enterpriseFetch("/api/fuel-log/prices")
      .then(setData)
      .catch((e) => {
        setErr(e.message);
        feedback.current("error", e.message);
      });
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await enterpriseFetch("/api/fuel-log/prices", { method: "POST", body: JSON.stringify({ date, rate, notes }) });
      feedback.current("success", `Diesel price saved · ${r.synced?.updated ?? 0} fuel entr${(r.synced?.updated ?? 0) === 1 ? "y" : "ies"} worked out again · ریٹ محفوظ`);
      setRate("");
      setNotes("");
      load();
    } catch (e: any) {
      feedback.current("error", e.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: number) => {
    if (!window.confirm("Remove this price? Fuel worked out from it is worked out again with the price before it. · یہ ریٹ ہٹائیں؟")) return;
    try {
      await enterpriseFetch(`/api/fuel-log/prices/${id}`, { method: "DELETE" });
      load();
    } catch (e: any) {
      feedback.current("error", e.message);
    }
  };

  return (
    <div className="p-3 space-y-3 max-w-3xl">
      <PageHeader
        title="Diesel Price"
        urdu="ڈیزل ریٹ"
        icon={<Droplet />}
        subtitle={<span dir="auto">The diesel price per litre, with the date it started. Change it whenever the price changes (about every fortnight). It is used where a rate is needed and none was written. · ڈیزل کا ریٹ فی لیٹر، تاریخ کے ساتھ۔ ریٹ بدلے تو یہاں نیا لکھ دیں۔</span>}
      />

      {data?.current && (
        <div className="rounded-xl border border-[#C9D7EC] bg-[#F5F9FF] px-4 py-3 text-sm" dir="auto">
          Diesel today: <b className="text-lg tabular-nums">Rs {data.current.rate}</b> per litre{data.current.date > "2020-01-01" && <span className="text-[#6B7280]"> (from {dmy(data.current.date)})</span>}
        </div>
      )}

      <Card title="New price · نیا ریٹ">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <Field label="Starts on · تاریخ"><input id="dp-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} /></Field>
          <Field label="Diesel Rs per litre · ریٹ"><input id="dp-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 346" className={`${inputCls} font-semibold tabular-nums`} /></Field>
          <Field label="Note (optional)"><input id="dp-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. OGRA 16 Dec" className={inputCls} /></Field>
          <Btn kind="primary" onClick={save} disabled={busy || !rate} icon={busy ? <Loader2 className="animate-spin" /> : undefined}>Save price · محفوظ</Btn>
        </div>
      </Card>

      {err ? (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] space-y-2" dir="auto">
          <div>{err}</div>
          <button type="button" onClick={load} className="rounded-lg bg-[#24539B] px-3 py-1.5 text-xs font-semibold text-white">Try again · دوبارہ</button>
        </div>
      ) : !data ? (
        <div className="text-sm text-[#6B7280] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
      ) : (
        <Card title="Prices so far · اب تک کے ریٹ" bodyClassName="">
          <table className="w-full text-[13px]">
            <thead className="bg-[#F8FAFC] text-[#4B5563] text-[11.5px]"><tr><th className="text-left px-4 py-2">From · تاریخ</th><th className="text-right px-3">Rs / litre</th><th className="text-left px-3">Note</th><th /></tr></thead>
            <tbody>
              {data.prices.map((p: any) => (
                <tr key={p.id} className="border-t border-[#F1F4F9]">
                  <td className="px-4 py-2 tabular-nums">{p.date <= "2020-01-01" ? "all earlier dates" : dmy(p.date)}</td>
                  <td className="px-3 text-right tabular-nums font-semibold">{p.rate}</td>
                  <td className="px-3 text-[#6B7280]" dir="auto">{p.notes || ""}</td>
                  <td className="px-3 text-right">{data.prices.length > 1 && <button type="button" onClick={() => remove(p.id)} className="text-[#9CA3AF] hover:text-red-600" title="Remove"><Trash2 className="w-4 h-4 inline" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
