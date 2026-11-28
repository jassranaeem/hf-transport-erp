import React, { useState, useEffect } from "react";
import { TrendingUp, BarChart3, Users, Landmark, Award, ShieldAlert, Compass, Sparkles, DollarSign, ArrowUpRight, ArrowDownRight, RefreshCw } from "lucide-react";
import { enterpriseFetch } from "../../../client/api.ts";

interface FinancialMetrics {
  totalRevenue: number;
  netProfit: number;
  profitMargin: number;
  cashPosition: number;
  unpaidInvoices: number;
}

interface OperationalMetrics {
  activeTrips: number;
  delayedTrips: number;
  totalFleetCount: number;
  idleVehicles: number;
  driverUtilization: number; // %
}

interface ExecutiveBIProps {
  showFeedback: (type: "success" | "error", message: string) => void;
  onNavigate?: (wb: string, sheet: string, focus?: any) => void;
}

/** What each Cash / Bank account of the books is, in plain words, and where to look at it. */
function cashAccountInfo(code: string): { plain: string; urdu: string; go?: [string, string, string] } {
  if (code === "1001") return { plain: "Cash on hand — what the Daily Cash Book says is in the drawer (opening cash + In − Out).", urdu: "ہاتھ میں نقد (ڈیلی کیش بک)", go: ["finance", "cash_book", "Open the Daily Cash Book"] };
  if (code === "1009") return { plain: "Bank money not yet matched — payments / receipts made Online, by bank transfer or cheque that are not yet tied to one of your bank accounts or a bank-statement line. Match them in Banks.", urdu: "بینک کی رقم جو ابھی بینک اسٹیٹمنٹ سے ملائی نہیں گئی", go: ["accounting", "banks", "Open Banks"] };
  if (code === "1095") return { plain: "Cash paid or received outside the Cash Book — entries written straight in a truck / party / personal ledger as “Cash” with no Daily Cash Book entry behind them. Enter them in the Cash Book so the drawer balance is right.", urdu: "کیش بک سے باہر کی نقد ادائیگی / وصولی", go: ["accounting", "books_check", "Open Books Check"] };
  if (code === "1098" || code === "1099") return { plain: "A review account — bank lines that are not explained yet, or transfers between your own banks (should be zero).", urdu: "جانچ کا کھاتہ", go: ["accounting", "books_check", "Open Books Check"] };
  if (code === "1002" || code.startsWith("12")) return { plain: "A bank account — its opening balance plus everything received and paid through it.", urdu: "بینک اکاؤنٹ", go: ["accounting", "banks", "Open Banks"] };
  return { plain: "A cash / bank account of the books.", urdu: "کیش / بینک کھاتہ", go: ["accounting", "books", "Open Books"] };
}

export default function ExecutiveBI({ showFeedback, onNavigate }: ExecutiveBIProps) {
  const [cashAccounts, setCashAccounts] = useState<{ code: string; name: string; category: string; balance: number }[]>([]);
  const [showCash, setShowCash] = useState(false);
  const [fin, setFin] = useState<FinancialMetrics>({
    totalRevenue: 0,
    netProfit: 0,
    profitMargin: 0,
    cashPosition: 0,
    unpaidInvoices: 0
  });

  const [ops, setOps] = useState<OperationalMetrics>({
    activeTrips: 0,
    delayedTrips: 0,
    totalFleetCount: 0,
    idleVehicles: 0,
    driverUtilization: 0
  });

  const [updating, setUpdating] = useState(false);
  const [warnings, setWarnings] = useState<{ tone: "rose" | "amber" | "blue"; title: string; body: string }[]>([]);
  const [depots, setDepots] = useState<{ name: string; value: string }[]>([]);

  const loadBI = async (announce = false) => {
    setUpdating(true);
    try {
      const [profit, aging, cashPos, vehRes, trips] = await Promise.all([
        enterpriseFetch("/api/finance/profitability/summary").catch(() => null),
        enterpriseFetch("/api/finance/invoices/aging").catch(() => null),
        // real GL balance of the Cash/Bank accounts — NOT bank_accounts.currentBalance,
        // which stays 0 for any payment recorded as plain "Cash" (no specific
        // bank account chosen) even though the journal entry posted correctly.
        enterpriseFetch("/api/finance/cash-position").catch(() => null),
        enterpriseFetch("/api/operations/vehicles?limit=500").catch(() => null),
        enterpriseFetch("/api/operations/trips").catch(() => null),
      ]);

      const s = profit?.summary || {};
      const revenue = Number(s.totalRevenue || 0);
      const expenses = Number(s.totalExpenses || 0);
      const cash = Number(cashPos?.total ?? 0);
      // which accounts the total is made of (the ones with something in them, the most negative first)
      setCashAccounts(
        (Array.isArray(cashPos?.accounts) ? cashPos.accounts : [])
          .map((a: any) => ({ code: String(a.code), name: String(a.name), category: String(a.category), balance: Number(a.balance || 0) }))
          .filter((a: any) => a.balance !== 0)
          .sort((a: any, b: any) => a.balance - b.balance),
      );

      setFin({
        totalRevenue: revenue,
        netProfit: Number(s.netProfit ?? revenue - expenses),
        profitMargin: Number(String(s.profitMargin ?? "0").replace("%", "")),
        cashPosition: cash,
        unpaidInvoices: Number(aging?.totalAR || 0),
      });

      const vehicles = Array.isArray(vehRes?.data) ? vehRes.data : [];
      const fleetCount = Number(vehRes?.pagination?.total ?? vehicles.length);
      const idle = vehicles.filter((v: any) => v.currentStatus === "Available").length;
      const activeTripList = Array.isArray(trips) ? trips.filter((t: any) => t?.status && t.status !== "Completed") : [];
      const delayed = activeTripList.filter((t: any) => Number(t.delayHours || 0) > 0).length;

      setOps({
        activeTrips: activeTripList.length,
        delayedTrips: delayed,
        totalFleetCount: fleetCount,
        idleVehicles: idle,
        driverUtilization: fleetCount > 0 ? Math.round(((fleetCount - idle) / fleetCount) * 100) : 0,
      });

      // Real, data-driven executive warnings (replaces the old fixed demo text)
      const w: { tone: "rose" | "amber" | "blue"; title: string; body: string }[] = [];
      if (delayed > 0) {
        w.push({ tone: "amber", title: "Trips Behind Schedule", body: `${delayed} active trip(s) are lagging their planned ETA. Review dispatch and route conditions.` });
      }
      if (Number(aging?.totalAR || 0) > 0) {
        w.push({ tone: "blue", title: "Outstanding Accounts Receivable", body: `PKR ${Number(aging.totalAR).toLocaleString()} in receivables outstanding across contractor invoices.` });
      }
      if (Number(aging?.overdue90 || 0) + Number(aging?.overdue120 || 0) + Number(aging?.overdue120Plus || 0) > 0) {
        w.push({ tone: "rose", title: "Severely Overdue Invoices", body: `PKR ${(Number(aging.overdue90||0)+Number(aging.overdue120||0)+Number(aging.overdue120Plus||0)).toLocaleString()} is 90+ days overdue. Escalate collection.` });
      }
      if (fleetCount > 0 && idle / fleetCount > 0.5) {
        w.push({ tone: "amber", title: "Low Fleet Utilisation", body: `${idle} of ${fleetCount} trucks are idle (${Math.round((idle / fleetCount) * 100)}%). Allocate assets to corridors.` });
      }
      if (expenses > revenue && revenue > 0) {
        w.push({ tone: "rose", title: "Operating At A Loss", body: `Expenses (PKR ${expenses.toLocaleString()}) exceed booked revenue (PKR ${revenue.toLocaleString()}).` });
      }
      setWarnings(w);

      // Depot rankings from branch registry (on-time / fleet presence proxy)
      try {
        const branches = await enterpriseFetch("/api/enterprise/settings/branches").catch(() => null);
        setDepots(
          Array.isArray(branches)
            ? branches.slice(0, 6).map((b: any) => ({ name: b.name || b.code || "Branch", value: b.code || "" }))
            : []
        );
      } catch { setDepots([]); }

      if (announce) showFeedback("success", "BI dashboard synced with live ledger and operations data.");
    } catch (err: any) {
      showFeedback("error", err.message || "Failed to sync BI analytics");
    } finally {
      setUpdating(false);
    }
  };

  useEffect(() => { loadBI(false); }, []);

  const handleRefreshBI = () => loadBI(true);

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="bg-slate-950/40 p-4 border border-slate-900 rounded-xl flex justify-between items-center">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-blue-500" />
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              CEO Executive BI Dashboard <Sparkles className="w-3.5 h-3.5 text-blue-400 animate-pulse" />
            </h3>
            <p className="text-[10px] text-slate-400">Consolidated real-time operational and financial business intelligence</p>
          </div>
        </div>

        <button
          onClick={handleRefreshBI}
          disabled={updating}
          className="p-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-300 rounded border border-slate-800 flex items-center gap-1.5 text-xs font-bold transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${updating ? "animate-spin" : ""}`} />
          Sync Live Ledger
        </button>
      </div>

      {/* Grid numbers */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Metric Card */}
        <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-4 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-[10px] text-slate-500 font-bold uppercase">Total Revenue</span>
            <div className="flex items-center gap-0.5 text-slate-400 text-[10px] font-bold">
              {fin.unpaidInvoices > 0 ? `AR: PKR ${fin.unpaidInvoices.toLocaleString()}` : "—"}
            </div>
          </div>
          <div className="flex justify-between items-baseline">
            <p className="text-xl tabular-nums font-semibold text-white">PKR {fin.totalRevenue.toLocaleString()}</p>
          </div>
          <p className="text-[9px] text-slate-500">Booked trip revenue (profitability ledger)</p>
        </div>

        {/* Metric Card */}
        <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-4 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-[10px] text-slate-500 font-bold uppercase">Net Profit (Margin)</span>
            <div className={`flex items-center gap-0.5 text-[10px] font-bold ${fin.netProfit < 0 ? "text-red-600" : "text-emerald-400"}`}>
              {fin.netProfit < 0 ? <ArrowDownRight className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />} {fin.profitMargin}%
            </div>
          </div>
          <div className="flex justify-between items-baseline">
            <p className={`text-xl tabular-nums font-semibold ${fin.netProfit < 0 ? "text-red-600" : "text-emerald-400"}`}>PKR {fin.netProfit.toLocaleString()}</p>
          </div>
          <p className="text-[9px] text-slate-500">Expected net operational margins</p>
        </div>

        {/* Metric Card — tap to see which accounts the total is made of */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setShowCash((v) => !v)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setShowCash((v) => !v); }}
          className={`bg-slate-950/40 border rounded-xl p-4 space-y-2 cursor-pointer hover:border-slate-600 ${showCash ? "border-blue-500/60" : "border-slate-900"}`}
          title="Tap to see where this number comes from · یہ رقم کہاں سے آئی، دیکھنے کے لیے ٹیپ کریں"
        >
          <div className="flex justify-between items-center">
            <span className="text-[10px] text-slate-500 font-bold uppercase">Cash Position</span>
            <div className={`flex items-center gap-0.5 text-[10px] font-bold ${fin.cashPosition < 0 ? "text-red-600" : "text-blue-400"}`}>
              {fin.cashPosition < 0 ? "Short" : "Stable"}
            </div>
          </div>
          <div className="flex justify-between items-baseline">
            <p className={`text-xl tabular-nums font-semibold ${fin.cashPosition < 0 ? "text-red-600" : "text-white"}`}>PKR {fin.cashPosition.toLocaleString()}</p>
          </div>
          <p className="text-[9px] text-slate-500">Liquid bank and cash balances</p>
          <p className="text-[10px] font-semibold text-blue-400">{showCash ? "▲ Hide" : "▼ Where does this come from? · کہاں سے آیا؟"}</p>
        </div>

        {/* Metric Card */}
        <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-4 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-[10px] text-slate-500 font-bold uppercase">Fleet Utilization</span>
            <div className={`flex items-center gap-0.5 text-[10px] font-bold ${fin.netProfit < 0 ? "text-red-600" : "text-emerald-400"}`}>
              Optimal
            </div>
          </div>
          <div className="flex justify-between items-baseline">
            <p className="text-xl tabular-nums font-semibold text-white">{ops.driverUtilization}%</p>
          </div>
          <p className="text-[9px] text-slate-500">{ops.totalFleetCount - ops.idleVehicles} active trucks on routes</p>
        </div>
      </div>

      {showCash && (
        <div className="bg-slate-950/40 border border-blue-500/40 rounded-xl p-4 space-y-3 text-[12px]">
          <h3 className="text-sm font-bold text-white">Where the Cash Position comes from · کیش پوزیشن کہاں سے آئی</h3>
          <p className="text-slate-300 leading-relaxed" dir="auto">
            It is the total of <b>every Cash and Bank account in the books</b> (opening balance + money in − money out) — not just the registered bank accounts.
            {fin.cashPosition < 0 ? " A minus means the books show more paid out of cash / bank than came in. The usual reasons: (1) a bank's opening balance on the day the books start is not entered yet; (2) cash was paid out without enough cash In or opening cash in the Daily Cash Book; (3) bank money is waiting to be matched with the bank statement. Look at the accounts below — the red ones are the cause." : ""}
            {" "}· یہ کتاب کے تمام کیش اور بینک کھاتوں کا مجموعہ ہے۔{fin.cashPosition < 0 ? " منفی کا مطلب ہے کتاب کے مطابق نکلی رقم آئی رقم سے زیادہ ہے؛ نیچے سرخ کھاتے وجہ ہیں۔" : ""}
          </p>
          <div className="divide-y divide-slate-800 rounded-lg border border-slate-800">
            {cashAccounts.length === 0 && <div className="p-3 text-slate-400">Every cash and bank account is at zero. · سب کھاتے صفر</div>}
            {cashAccounts.map((a) => {
              const info = cashAccountInfo(a.code);
              return (
                <div key={a.code} className="p-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="font-semibold text-white break-words"><span className="text-slate-500 mr-1.5">{a.code}</span>{a.name}</div>
                    <div className="text-[11px] text-slate-400 leading-snug mt-0.5" dir="auto">{info.plain} · {info.urdu}</div>
                    {onNavigate && info.go && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); onNavigate(info.go![0], info.go![1]); }} className="mt-1 text-[11px] font-semibold text-blue-400 hover:underline">{info.go[2]} →</button>
                    )}
                  </div>
                  <div className={`shrink-0 tabular-nums text-sm font-bold ${a.balance < 0 ? "text-red-500" : "text-emerald-400"}`}>{a.balance < 0 ? "−" : ""}PKR {Math.abs(a.balance).toLocaleString()}</div>
                </div>
              );
            })}
            <div className="p-3 flex items-center justify-between bg-slate-900/60">
              <span className="font-bold text-white">Total · کل</span>
              <span className={`tabular-nums text-sm font-bold ${fin.cashPosition < 0 ? "text-red-500" : "text-white"}`}>{fin.cashPosition < 0 ? "−" : ""}PKR {Math.abs(fin.cashPosition).toLocaleString()}</span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500" dir="auto">Accounts with nothing in them are left out. To see every entry behind an account, open Accounting → Books. · جن کھاتوں میں کچھ نہیں وہ چھوڑ دیے گئے ہیں۔</p>
        </div>
      )}

      {/* Main dashboard body */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Analytical Charts */}
        <div className="lg:col-span-2 space-y-6">
          {/* Revenue distribution mock graph with high fidelity SVGs */}
          <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 border-b border-slate-900 pb-2">
              <TrendingUp className="w-4 h-4 text-emerald-500" /> Operational Efficiency & Weekly Profit Analytics
            </h3>

            {/* Simulated high-fidelity line/bar chart using pure custom SVG */}
            <div className="relative w-full h-[180px] bg-slate-950/60 rounded-lg p-2 flex flex-col justify-end border border-slate-900">
              <div className="absolute top-2 left-2 text-[10px] text-slate-500 font-bold uppercase">Weekly Net Margin Trends (Millions PKR)</div>
              
              <svg className="w-full h-[130px]" viewBox="0 0 400 130" xmlns="http://www.w3.org/2000/svg">
                {/* Horizontal guide lines */}
                <line x1="10" y1="20" x2="390" y2="20" stroke="#1e293b" strokeWidth="0.5" strokeDasharray="3,3" />
                <line x1="10" y1="60" x2="390" y2="60" stroke="#1e293b" strokeWidth="0.5" strokeDasharray="3,3" />
                <line x1="10" y1="100" x2="390" y2="100" stroke="#1e293b" strokeWidth="0.5" strokeDasharray="3,3" />

                {/* Trend line for revenue */}
                <polyline
                  fill="none"
                  stroke="#2C5CAE"
                  strokeWidth="2.5"
                  points="20,110 80,95 140,75 200,60 260,40 320,55 380,25"
                />
                
                {/* Trend line for Net profit */}
                <polyline
                  fill="none"
                  stroke="#2C5CAE"
                  strokeWidth="2.5"
                  points="20,120 80,112 140,90 200,85 260,65 320,78 380,48"
                />

                {/* Data point anchors */}
                <circle cx="380" cy="25" r="4" fill="#2C5CAE" />
                <circle cx="380" cy="48" r="4" fill="#2C5CAE" />
              </svg>

              {/* Labels */}
              <div className="flex justify-between px-2 pt-1 border-t border-slate-900 text-[9px] tabular-nums text-slate-500">
                <span>Week 1</span>
                <span>Week 2</span>
                <span>Week 3</span>
                <span>Week 4</span>
                <span>Week 5</span>
                <span>Week 6</span>
                <span>Week 7 (Current)</span>
              </div>
            </div>

            <div className="flex gap-4 justify-center text-[10px] font-semibold text-slate-400">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-blue-500 rounded-sm" /> Gross Contract Revenue</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 bg-emerald-500 rounded-sm" /> Net Operating Profit</span>
            </div>
          </div>

          {/* Operational KPIs list */}
          <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white border-b border-slate-900 pb-2">Operational Readiness Checklist</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-900/40 rounded-lg border border-slate-900 flex justify-between items-center">
                <div>
                  <span className="font-semibold text-white">Active Transit Dispatches</span>
                  <p className="text-[10px] text-slate-500">Assets currently moving in transit corridors</p>
                </div>
                <span className="tabular-nums text-sm font-semibold text-blue-400">{ops.activeTrips} Trips</span>
              </div>

              <div className="p-3 bg-slate-900/40 rounded-lg border border-slate-900 flex justify-between items-center">
                <div>
                  <span className="font-semibold text-white">Transit Delays / Incidents</span>
                  <p className="text-[10px] text-slate-500">Trips lagging planned operational ETAs</p>
                </div>
                <span className="tabular-nums text-sm font-semibold text-rose-400">{ops.delayedTrips} Alert</span>
              </div>

              <div className="p-3 bg-slate-900/40 rounded-lg border border-slate-900 flex justify-between items-center">
                <div>
                  <span className="font-semibold text-white">Idle Unassigned Fleet Assets</span>
                  <p className="text-[10px] text-slate-500">Trucks available for corridor allocation</p>
                </div>
                <span className="tabular-nums text-sm font-semibold text-slate-300">{ops.idleVehicles} Units</span>
              </div>

              <div className="p-3 bg-slate-900/40 rounded-lg border border-slate-900 flex justify-between items-center">
                <div>
                  <span className="font-semibold text-white">Total Fleet Capacity</span>
                  <p className="text-[10px] text-slate-500">Total registered trucks in database</p>
                </div>
                <span className="tabular-nums text-sm font-semibold text-slate-300">{ops.totalFleetCount} Trucks</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Strategic Alerts */}
        <div className="space-y-6">
          <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5 border-b border-slate-900 pb-2">
              <ShieldAlert className="w-4 h-4 text-amber-500" /> CEO Critical Risk Warnings
            </h3>

            <div className="space-y-3">
              {warnings.length === 0 && (
                <div className="p-3 bg-emerald-500/5 border border-emerald-500/20 rounded-lg text-xs">
                  <p className="text-slate-300 leading-relaxed">No critical operational or financial risks detected from current data.</p>
                </div>
              )}
              {warnings.map((wn, i) => (
                <div
                  key={i}
                  className={`p-3 rounded-lg text-xs space-y-1 border ${
                    wn.tone === "rose"
                      ? "bg-rose-500/5 border-rose-500/20"
                      : wn.tone === "amber"
                      ? "bg-amber-500/5 border-amber-500/20"
                      : "bg-blue-500/5 border-blue-500/20"
                  }`}
                >
                  <span
                    className={`font-bold uppercase text-[9px] ${
                      wn.tone === "rose" ? "text-rose-400" : wn.tone === "amber" ? "text-amber-400" : "text-blue-400"
                    }`}
                  >
                    {wn.title}
                  </span>
                  <p className="text-slate-300 leading-relaxed">{wn.body}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-slate-950/40 border border-slate-900 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Award className="w-4 h-4 text-amber-500" /> Depot Performance Rankings
            </h3>
            <div className="space-y-2 text-xs">
              {depots.length === 0 && (
                <p className="text-slate-500 py-1.5">No branches registered yet. Add branches under System Configuration.</p>
              )}
              {depots.map((d, i) => (
                <div key={i} className="flex justify-between items-center py-1.5 border-b border-slate-900 last:border-0">
                  <span className="text-slate-300 font-semibold">{i + 1}. {d.name}</span>
                  <span className="tabular-nums font-bold text-slate-400">{d.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
