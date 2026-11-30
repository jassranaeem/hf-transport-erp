/** Small pieces the three Workshop screens share: the date ranges, the kinds, and how a screen loads its data. */
import { useCallback, useEffect, useRef, useState } from "react";
import { enterpriseFetch } from "../../../client/api.ts";

export const n0 = (v: number) => Math.round(v || 0).toLocaleString("en-US");
export const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
export const mon = (m: string) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][parseInt(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

export const RANGES = [
  { k: "90", l: "90 days · ۹۰ دن" },
  { k: "180", l: "6 months · ۶ ماہ" },
  { k: "fy", l: "This year · یہ سال" },
  { k: "all", l: "All · سب" },
] as const;
export type RangeKey = (typeof RANGES)[number]["k"];
export function rangeOf(k: string): { from?: string; to?: string } {
  const now = new Date();
  if (k === "all") return {};
  if (k === "fy") {
    const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
    return { from: `${y}-07-01`, to: isoDay(now) };
  }
  return { from: isoDay(new Date(now.getTime() - parseInt(k) * 86400_000)), to: isoDay(now) };
}

export const CAT_COLOR: Record<string, string> = { Tyre: "#24539B", PartsBill: "#0F766E", Garage: "#B45309", MobilOil: "#7C3AED", Battery: "#BE185D" };

/** Loads `/api/workshop<path>` for a range, with one clear error and a retry — never a blank screen. */
export function useWorkshop<T = any>(path: string, range: string, showFeedback: (t: "success" | "error", m: string) => void) {
  const feedback = useRef(showFeedback);
  feedback.current = showFeedback;
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(() => {
    setLoading(true);
    setErr(null);
    const r = rangeOf(range);
    const qs = new URLSearchParams({ ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}) });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120_000);
    enterpriseFetch(`/api/workshop${path}?${qs}`, { signal: ac.signal })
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
  }, [path, range]);
  useEffect(load, [load]);
  return { data, err, loading, reload: load };
}

/** How a job's cost compares with earlier jobs of the same kind of work — in English and Urdu. */
export const VERDICT: Record<string, { en: string; ur: string; cls: string }> = {
  usual: { en: "Cost usual", ur: "خرچہ معمول کا", cls: "bg-[#DCFCE7] text-[#166534]" },
  low: { en: "Less than usual", ur: "معمول سے کم", cls: "bg-[#E5E7EB] text-[#374151]" },
  high: { en: "Cost high", ur: "خرچہ زیادہ", cls: "bg-[#FEF3C7] text-[#92400E]" },
  very_high: { en: "Cost very high", ur: "خرچہ بہت زیادہ", cls: "bg-[#FEE2E2] text-[#991B1B]" },
  undescribed: { en: "Say what work", ur: "کام لکھیں", cls: "bg-[#FEF3C7] text-[#92400E]" },
  unknown: { en: "Cannot judge yet", ur: "ابھی جانچ نہیں", cls: "bg-[#F3F4F6] text-[#6B7280]" },
};
