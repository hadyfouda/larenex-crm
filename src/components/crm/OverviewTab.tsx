import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { visitService } from "@/lib/crm.service";
import { weeklyPlanService, currentWeekStart, type WeeklyPlan } from "@/lib/weekly-plan.service";
import type { Customer, Product, StaffLite, Visit } from "@/lib/crm.types";
import { Stat } from "./CustomersTab";
import { visitFlags } from "./VisitsTab";
import { AchievementDonut } from "./AchievementDonut";
import { buildSalesLines, quarterOf, salesService, totals, type SalesRow, type SalesTarget } from "@/lib/sales.service";
import { todayCairo } from "@/lib/weekly-plan.service";
import { workingDaysBetween } from "@/lib/kpi";

interface Props {
  customers: Customer[];
  products: Product[];
  staff: StaffLite[];
  showSales?: boolean;
  salesScope?: string;
  /** bumps when a visit starts or ends: only the visits are fetched again */
  refreshKey?: number;
}

const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(iso));
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export function OverviewTab({ customers, products, staff, showSales, salesScope = "Your team", refreshKey }: Props) {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [salesRaw, setSalesRaw] = useState<{ s: SalesRow[]; t: SalesTarget[] }>({ s: [], t: [] });
  const sales = useMemo(() => buildSalesLines(salesRaw.s, salesRaw.t, products), [salesRaw, products]);
  const [salesAt, setSalesAt] = useState(new Date());
  const [plans, setPlans] = useState<WeeklyPlan[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const now = new Date();
      const from = new Date(now.getFullYear(), now.getMonth(), 1);
      const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const year = todayCairo().slice(0, 4);
      const [v, p, s] = await Promise.all([
        visitService.list(from, to),
        weeklyPlanService.list(currentWeekStart()),
        showSales
          ? Promise.all([salesService.list(`${year}-01-01`, `${year}-12-01`), salesService.targets(Number(year))])
              .then(([s, t]) => ({ s, t }))
              .catch(() => ({ s: [] as SalesRow[], t: [] as SalesTarget[] }))
          : Promise.resolve({ s: [] as SalesRow[], t: [] as SalesTarget[] }),
      ]);
      setVisits(v);
      setPlans(p);
      setSalesRaw(s);
      setSalesAt(new Date());
    } catch (e: any) {
      toast.error(e?.message || "Could not load the dashboard");
    } finally {
      setLoading(false);
    }
  }, [showSales]);
  useEffect(() => {
    void load();
  }, [load]);

  // a visit started or ended: refresh this month's visits only (plans and sales do not change)
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return;
    seenRefresh.current = refreshKey;
    let off = false;
    const now = new Date();
    visitService
      .list(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
      .then((v) => !off && setVisits(v))
      .catch(() => {
        /* keep the last numbers; the Refresh button reports errors */
      });
    return () => {
      off = true;
    };
  }, [refreshKey]);

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const list = customers.filter((c) => c.active);
  const active = list.filter((c) => c.monthly_target > 0);

  const k = useMemo(() => {
    const perCustomer = new Map<string, number>();
    for (const v of visits) if (v.customer_id) perCustomer.set(v.customer_id, (perCustomer.get(v.customer_id) || 0) + 1);
    // coverage: customers visited at least once; frequency: customers that got all their monthly target visits
    const covered = list.filter((c) => (perCustomer.get(c.id) || 0) > 0).length;
    const atTarget = active.filter((c) => (perCustomer.get(c.id) || 0) >= c.monthly_target).length;
    const reached = covered;
    // call rate: visits this month / working days so far (every day but Friday), per rep
    const today = todayCairo();
    const workDays = workingDaysBetween(`${today.slice(0, 7)}-01`, today);
    const repCount = Math.max(1, new Set([...staff.filter((s) => s.active && s.role === "Medical Rep").map((s) => s.user_id), ...visits.map((v) => v.user_id)]).size);
    const callRate = workDays ? visits.length / workDays / repCount : 0;
    const flagged = visits.filter((v) => visitFlags(v, v.customer_id ? custById.get(v.customer_id) : undefined).length).length;
    const fieldDays = new Set(visits.map((v) => `${v.user_id}|${dayKey(v.check_in_at)}`)).size;

    // plan vs actual this week (planned customer entries that already have a visit)
    const weekVisits = new Set(visits.filter((v) => v.customer_id).map((v) => `${v.user_id}|${v.customer_id}|${dayKey(v.check_in_at)}`));
    const byEntry = new Set(visits.map((v) => v.plan_entry_id).filter(Boolean));
    let planned = 0;
    let done = 0;
    for (const p of plans)
      for (const e of p.entries) {
        if (!e.customer_id) continue;
        planned += 1;
        if (byEntry.has(e.id || "") || weekVisits.has(`${p.rep_id}|${e.customer_id}|${e.day}`)) done += 1;
      }

    // products mentioned in visits
    const mentions = new Map<string, number>();
    for (const v of visits) for (const p of v.products) mentions.set(p, (mentions.get(p) || 0) + 1);

    // per rep
    const reps = new Map<string, { name: string; visits: number; days: Set<string>; customers: Set<string>; flagged: number; joint: number }>();
    for (const v of visits) {
      const r = reps.get(v.user_id) || { name: v.staff_name, visits: 0, days: new Set<string>(), customers: new Set<string>(), flagged: 0, joint: 0 };
      r.visits += 1;
      r.days.add(dayKey(v.check_in_at));
      if (v.customer_id) r.customers.add(v.customer_id);
      if (visitFlags(v, v.customer_id ? custById.get(v.customer_id) : undefined).length) r.flagged += 1;
      if (v.joint_with) r.joint += 1;
      reps.set(v.user_id, r);
    }
    for (const s of staff) if (s.active && s.role === "Medical Rep" && !reps.has(s.user_id)) reps.set(s.user_id, { name: s.display_name, visits: 0, days: new Set(), customers: new Set(), flagged: 0, joint: 0 });

    // visits per day
    const perDay = new Map<string, number>();
    for (const v of visits) perDay.set(dayKey(v.check_in_at), (perDay.get(dayKey(v.check_in_at)) || 0) + 1);
    const now = new Date();
    const series = Array.from({ length: now.getDate() }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), i + 1);
      const key = new Intl.DateTimeFormat("en-CA").format(d);
      return { day: String(i + 1), visits: perDay.get(key) || 0 };
    });

    return { covered, atTarget, workDays, repCount, callRate, reached, flagged, fieldDays, planned, done, mentions, reps, series };
  }, [visits, plans, list, active, custById, staff]);

  const productRows = [...k.mentions.entries()]
    .map(([id, n]) => ({ p: products.find((x) => x.id === id), n }))
    .filter((r) => r.p)
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">This month so far, for {staff.length > 1 ? "your team" : "you"}.</p>
        <Button variant="outline" size="sm" className="h-8" onClick={() => void load()}>
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {showSales && (() => {
        const m = `${todayCairo().slice(0, 7)}-01`;
        const y = m.slice(0, 4);
        const [qa, qb] = quarterOf(m);
        const mon = (x: string) => new Date(`${x}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
        const q = totals(sales.filter((r) => r.month >= qa && r.month <= qb));
        const ytd = totals(sales);
        return (
          <div className="grid gap-3 md:grid-cols-2">
            <AchievementDonut title="Current Quarter Achievement" subtitle={`${mon(qa)}–${mon(qb)} ${y} · ${salesScope}`} sales={q.sales_units} target={q.target_units} asOf={salesAt} />
            <AchievementDonut title="YTD Achievement" subtitle={`Jan–Dec ${y} · ${salesScope}`} sales={ytd.sales_units} target={ytd.target_units} asOf={salesAt} />
          </div>
        );
      })()}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Visits this month" value={visits.length} hint={`${k.fieldDays} field days`} />
        <Stat label="Coverage" value={`${pct(k.covered, list.length)}%`} hint={`${k.covered} of ${list.length} customers visited at least once`} />
        <Stat label="Frequency" value={`${pct(k.atTarget, active.length)}%`} hint={`${k.atTarget} of ${active.length} customers got all their target visits`} />
        <Stat
          label="Call rate"
          value={k.callRate.toFixed(1)}
          hint={`${visits.length} visits ÷ ${k.workDays} working days${k.repCount > 1 ? ` ÷ ${k.repCount} reps` : ""}`}
        />
        <Stat label="Plan done this week" value={`${pct(k.done, k.planned)}%`} hint={`${k.done} of ${k.planned} planned visits`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 lg:col-span-2">
          <div className="mb-2 text-sm font-bold">Visits per day</div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={k.series} margin={{ top: 4, right: 8, bottom: 0, left: -20 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Bar dataKey="visits" fill="var(--chart-1)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 text-sm font-bold">Products discussed</div>
          {productRows.length === 0 && <div className="text-xs text-muted-foreground">No product mentions yet.</div>}
          <div className="space-y-1.5">
            {productRows.map(({ p, n }) => (
              <div key={p!.id} className="text-xs">
                <div className="flex justify-between">
                  <span className={p!.is_competitor ? "text-brand font-semibold" : "font-semibold"}>
                    {p!.name}
                    {p!.is_competitor ? " (competitor)" : ""}
                  </span>
                  <span className="font-mono">{n}</span>
                </div>
                <div className="mt-0.5 h-1.5 rounded bg-muted">
                  <div className={`h-1.5 rounded ${p!.is_competitor ? "bg-brand" : "bg-primary"}`} style={{ width: `${pct(n, productRows[0].n)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {k.reps.size > 1 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <div className="border-b p-3 text-sm font-bold">Team this month</div>
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr className="text-left">
                <th className="p-2.5 font-semibold">Rep</th>
                <th className="p-2.5 font-semibold">Visits</th>
                <th className="p-2.5 font-semibold">Field days</th>
                <th className="p-2.5 font-semibold">Call rate</th>
                <th className="p-2.5 font-semibold">Customers reached</th>
                <th className="p-2.5 font-semibold">Double visits</th>
                <th className="p-2.5 font-semibold">GPS flags</th>
              </tr>
            </thead>
            <tbody>
              {[...k.reps.entries()]
                .sort((a, b) => b[1].visits - a[1].visits)
                .map(([id, r]) => (
                  <tr key={id} className="border-t">
                    <td className="p-2.5 font-semibold">{r.name}</td>
                    <td className="p-2.5 font-mono font-bold">{r.visits}</td>
                    <td className="p-2.5 font-mono">{r.days.size}</td>
                    <td className="p-2.5 font-mono">{k.workDays ? (r.visits / k.workDays).toFixed(1) : "—"}</td>
                    <td className="p-2.5 font-mono">{r.customers.size}</td>
                    <td className="p-2.5 font-mono">{r.joint}</td>
                    <td className={`p-2.5 font-mono ${r.flagged ? "text-amber-700 font-bold" : ""}`}>{r.flagged}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        {k.reached} customers reached at least once this month · {k.flagged} visits with GPS flags.
      </p>
    </div>
  );
}
