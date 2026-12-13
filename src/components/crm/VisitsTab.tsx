import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, Download, MapPin, RefreshCw, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { distanceM, formatMinutes, mapsLink, visitMinutes, visitService } from "@/lib/crm.service";
import { COACHING_LABEL, EXTRA_REASON_LABEL, OUTCOME_LABEL, type Customer, type Product, type StaffLite, type Visit } from "@/lib/crm.types";
import { FAR_FROM_CUSTOMER_M } from "./VisitWidget";
import { Stat } from "./CustomersTab";
import { cairoDay } from "@/lib/kpi";
import { hhmm, todayCairo, weekStartOf, weeklyPlanService, type PlanEntry } from "@/lib/weekly-plan.service";

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type Period = "today" | "week" | "month" | "last30";

export function periodRange(p: Period): { from: Date; to: Date } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(start.getTime() + 86_400_000);
  if (p === "today") return { from: start, to };
  if (p === "week") {
    const back = (start.getDay() + 1) % 7; // week starts on Saturday
    return { from: new Date(start.getTime() - back * 86_400_000), to };
  }
  if (p === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to };
  return { from: new Date(start.getTime() - 29 * 86_400_000), to };
}

export const PERIOD_LABEL: Record<Period, string> = { today: "Today", week: "This week", month: "This month", last30: "Last 30 days" };

/** Metres between the check-in and the customer's saved location (stored by the server at check-in). */
export function visitDistance(v: Visit, customer?: Customer): number | null {
  if (v.distance_m !== null && v.distance_m !== undefined) return v.distance_m;
  // visits recorded before distances were stored
  if (customer && customer.lat !== null && customer.lng !== null && v.check_in_lat !== null && v.check_in_lng !== null) {
    return distanceM(v.check_in_lat, v.check_in_lng, customer.lat, customer.lng);
  }
  return null;
}

/** Short GPS note for a visit: location saved, or distance from the saved location. */
export function distanceLabel(v: Visit, customer?: Customer): string | null {
  if (v.set_location) return "Location saved (first visit)";
  const d = visitDistance(v, customer);
  return d === null ? null : `${d} m from saved location`;
}

/** GPS problems of a visit, in words. */
export function visitFlags(v: Visit, customer?: Customer): string[] {
  const f: string[] = [];
  if (v.check_in_lat === null) f.push("No GPS at check-in");
  if (v.check_out_at && v.check_out_lat === null) f.push("No GPS at check-out");
  const d = visitDistance(v, customer);
  if (d !== null && d > FAR_FROM_CUSTOMER_M) f.push(`${d} m from customer's location`);
  if (!v.check_out_at && Date.now() - Date.parse(v.check_in_at) > 4 * 3_600_000) f.push("Not checked out");
  if (v.check_out_at && visitMinutes(v) < 3) f.push("Under 3 minutes");
  return f;
}

export function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onChange(p)}
          className={`rounded-full border px-3 py-1 text-xs font-bold cursor-pointer ${value === p ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"}`}
        >
          {PERIOD_LABEL[p]}
        </button>
      ))}
    </div>
  );
}

interface Props {
  customers: Customer[];
  products: Product[];
  staff: StaffLite[];
  /** bumps when a visit starts / ends so the list reloads */
  refreshKey?: number;
}

const field = "h-9 rounded-md border bg-background px-2 text-xs";

export function VisitsTab({ customers, products, staff, refreshKey }: Props) {
  const [period, setPeriod] = useState<Period>("week");
  const [visits, setVisits] = useState<Visit[]>([]);
  const [planned, setPlanned] = useState<(PlanEntry & { rep_id: string; rep_name: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [who, setWho] = useState("");
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [open, setOpen] = useState<Visit | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { from, to } = periodRange(period);
      const a = isoDay(from);
      // planned visits: show the rest of the week / month too, not only up to today
      const b =
        period === "week"
          ? isoDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6))
          : period === "month"
            ? isoDay(new Date(from.getFullYear(), from.getMonth() + 1, 0))
            : isoDay(new Date(to.getTime() - 86_400_000));
      const [v, plans] = await Promise.all([
        visitService.list(from, to),
        weeklyPlanService.list(weekStartOf(a), weekStartOf(b)).catch(() => []),
      ]);
      setVisits(v);
      setPlanned(
        plans
          .filter((p) => p.status !== "draft" && p.status !== "returned")
          .flatMap((p) => p.entries.map((e) => ({ ...e, rep_id: p.rep_id, rep_name: p.rep_name })))
          .filter((e) => e.day >= a && e.day <= b),
      );
    } catch (e: any) {
      toast.error(e?.message || "Could not load visits");
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const prodName = (id: string) => products.find((p) => p.id === id)?.name || "—";
  const custName = (id: string) => custById.get(id)?.name || "—";
  const staffName = (id: string | null) => (id ? staff.find((s) => s.user_id === id)?.display_name || "Manager" : "");

  const people = useMemo(() => [...new Map(visits.map((v) => [v.user_id, v.staff_name])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [visits]);
  const rows = useMemo(
    () =>
      visits
        .map((v) => ({ v, flags: visitFlags(v, v.customer_id ? custById.get(v.customer_id) : undefined) }))
        .filter((r) => (!who || r.v.user_id === who) && (!onlyFlagged || r.flags.length > 0)),
    [visits, who, onlyFlagged, custById]
  );

  const visited = useMemo(
    () => ({
      entries: new Set(visits.map((v) => v.plan_entry_id).filter(Boolean)),
      keys: new Set(visits.filter((v) => v.customer_id).map((v) => `${v.user_id}|${v.customer_id}|${cairoDay(v.check_in_at)}`)),
    }),
    [visits]
  );
  const today = todayCairo();
  const notVisited = useMemo(() => {
    const { entries: visitedEntries, keys: visitedKeys } = visited;
    return planned
      .filter((e) => e.id && !visitedEntries.has(e.id) && !visitedKeys.has(`${e.rep_id}|${e.customer_id}|${e.day}`) && (!who || e.rep_id === who))
      .sort((x, y) => x.day.localeCompare(y.day) || (x.time_from || "").localeCompare(y.time_from || ""));
  }, [visited, planned, who]);
  const doneVisits = rows.filter((r) => r.v.check_out_at);
  const avgMin = doneVisits.length ? Math.round(doneVisits.reduce((s, r) => s + visitMinutes(r.v), 0) / doneVisits.length) : 0;
  const uniqueCustomers = new Set(rows.map((r) => r.v.customer_id).filter(Boolean)).size;

  const exportXlsx = () => {
    const data = rows.map(({ v, flags }) => ({
      Date: new Date(v.check_in_at).toLocaleDateString("en-GB"),
      "Check-in": new Date(v.check_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
      "Check-out": v.check_out_at ? new Date(v.check_out_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "",
      Minutes: visitMinutes(v),
      Staff: v.staff_name,
      Role: v.staff_role,
      Customer: v.place_name,
      Brick: v.brick || "",
      Outcome: v.outcome ? OUTCOME_LABEL[v.outcome] : "",
      Products: v.products.map(prodName).join(", "),
      "Extra products": (v.extra_products || []).map(prodName).join(", ") || (v.extra_reason ? `None: ${EXTRA_REASON_LABEL[v.extra_reason]}` : ""),
      "Related HCPs": (v.related_hcps || []).map(custName).join(", "),
      Coaching: v.coaching ? COACHING_LABEL[v.coaching] : "",
      Gift: v.gift_id ? prodName(v.gift_id) : "",
      Actions: (v.actions || []).join("; "),
      Feedback: v.feedback || "",
      "Next step": v.next_step || "",
      "Double visit with": staffName(v.joint_with),
      "Distance from saved location (m)": v.set_location ? 0 : visitDistance(v, v.customer_id ? custById.get(v.customer_id) : undefined) ?? "",
      "Saved the customer's location": v.set_location ? "Yes" : "",
      "GPS flags": flags.join("; "),
      "Check-in map": mapsLink(v.check_in_lat, v.check_in_lng) || "",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Visits");
    XLSX.writeFile(wb, `larenex-visits-${period}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <div className="flex flex-wrap items-center gap-1.5">
          {people.length > 1 && (
            <select className={field} value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Everyone</option>
              {people.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> GPS flags only
          </label>
          <Button variant="outline" size="sm" className="h-9" onClick={() => void load()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={exportXlsx}>
            <Download className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Visits" value={rows.length} />
        <Stat label="Customers reached" value={uniqueCustomers} />
        <Stat label="Avg. visit" value={formatMinutes(avgMin)} />
        <Stat label="With GPS flags" value={rows.filter((r) => r.flags.length).length} warn />
      </div>

      {notVisited.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
            <div className="flex items-center gap-1.5 text-sm font-bold">
              <CalendarClock className="size-4 text-brand" /> From the weekly plan, not visited yet · {notVisited.length}
            </div>
            <div className="text-[11px] text-muted-foreground">
              A planned visit moves to the list below once the rep presses <b>Start visit</b> at the customer and picks it.
            </div>
          </div>
          <table className="w-full text-xs">
            <tbody>
              {notVisited.map((e) => {
                const missed = e.day < today;
                return (
                  <tr key={e.id} className="border-t first:border-t-0">
                    <td className="p-2.5 whitespace-nowrap font-semibold">
                      {new Date(`${e.day}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })}
                      {e.time_from && <span className="ml-1.5 font-mono text-[10px] text-muted-foreground">{hhmm(e.time_from)}</span>}
                    </td>
                    <td className="p-2.5">{e.rep_name}</td>
                    <td className="p-2.5 font-semibold">
                      {e.place_name}
                      {e.brick && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">{e.brick}</span>}
                    </td>
                    <td className="p-2.5 text-muted-foreground">{e.purpose || ""}</td>
                    <td className="p-2.5 text-right">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${missed ? "bg-red-100 text-red-700" : e.day === today ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}>
                        {missed ? "Missed" : e.day === today ? "Today" : "Planned"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="p-2.5 font-semibold">When</th>
              <th className="p-2.5 font-semibold">Staff</th>
              <th className="p-2.5 font-semibold">Customer</th>
              <th className="p-2.5 font-semibold">Time</th>
              <th className="p-2.5 font-semibold">Outcome</th>
              <th className="p-2.5 font-semibold">GPS</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-muted-foreground">
                  {loading ? "Loading…" : "No visits in this period."}
                </td>
              </tr>
            )}
            {rows.map(({ v, flags }) => (
              <tr key={v.id} className="border-t hover:bg-muted/30 cursor-pointer" onClick={() => setOpen(v)}>
                <td className="p-2.5 whitespace-nowrap">
                  <div className="font-semibold">{new Date(v.check_in_at).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {new Date(v.check_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                    {v.check_out_at ? `–${new Date(v.check_out_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : " (open)"}
                  </div>
                </td>
                <td className="p-2.5">
                  <div className="font-semibold">{v.staff_name}</div>
                  {v.joint_with && (
                    <div className="flex items-center gap-1 text-[10px] text-brand">
                      <Users className="size-3" /> with {staffName(v.joint_with)}
                    </div>
                  )}
                </td>
                <td className="p-2.5">
                  <div className="font-semibold">{v.place_name}</div>
                  <div className="text-[10px] text-muted-foreground">{v.brick || "Other place"}</div>
                </td>
                <td className="p-2.5 font-mono">{formatMinutes(visitMinutes(v))}</td>
                <td className="p-2.5">{v.outcome ? OUTCOME_LABEL[v.outcome] : "—"}</td>
                <td className="p-2.5">
                  {(() => {
                    const label = distanceLabel(v, v.customer_id ? custById.get(v.customer_id) : undefined);
                    return label ? <div className={`mb-0.5 text-[10px] ${v.set_location ? "font-semibold text-primary" : "text-muted-foreground"}`}>{label}</div> : null;
                  })()}
                  {flags.length ? (
                    <span className="flex items-center gap-1 text-[10px] font-semibold text-amber-700" title={flags.join("\n")}>
                      <AlertTriangle className="size-3" /> {flags[0]}
                      {flags.length > 1 ? ` +${flags.length - 1}` : ""}
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700">OK</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={() => setOpen(null)}>
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 text-xs shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 text-base font-black">{open.place_name}</div>
            <div className="mb-3 text-muted-foreground">
              {open.staff_name} · {new Date(open.check_in_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · {formatMinutes(visitMinutes(open))}
            </div>
            <div className="space-y-2">
              {distanceLabel(open, open.customer_id ? custById.get(open.customer_id) : undefined) && (
                <div>
                  <b>GPS:</b> {distanceLabel(open, open.customer_id ? custById.get(open.customer_id) : undefined)}
                </div>
              )}
              {open.outcome && (
                <div>
                  <b>Outcome:</b> {OUTCOME_LABEL[open.outcome]}
                </div>
              )}
              {open.products.length > 0 && (
                <div>
                  <b>Products:</b> {open.products.map(prodName).join(", ")}
                </div>
              )}
              {(open.extra_products?.length || open.extra_reason) && (
                <div>
                  <b>Extra products:</b>{" "}
                  {open.extra_products?.length ? open.extra_products.map(prodName).join(", ") : `None (${EXTRA_REASON_LABEL[open.extra_reason!]})`}
                </div>
              )}
              {!!open.related_hcps?.length && (
                <div>
                  <b>Related HCPs:</b> {open.related_hcps.map(custName).join(", ")}
                </div>
              )}
              {open.coaching && (
                <div>
                  <b>Coaching:</b> {COACHING_LABEL[open.coaching]}
                </div>
              )}
              {open.gift_id && (
                <div>
                  <b>Gift:</b> {prodName(open.gift_id)}
                </div>
              )}
              {!!open.actions?.length && (
                <div>
                  <b>Actions:</b> {open.actions.join("; ")}
                </div>
              )}
              {open.feedback && (
                <div>
                  <b>Feedback:</b> {open.feedback}
                </div>
              )}
              {open.next_step && (
                <div>
                  <b>Next step:</b> {open.next_step}
                </div>
              )}
              {open.joint_with && (
                <div>
                  <b>Double visit with:</b> {staffName(open.joint_with)}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {mapsLink(open.check_in_lat, open.check_in_lng) && (
                  <a className="flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold hover:bg-muted" href={mapsLink(open.check_in_lat, open.check_in_lng)!} target="_blank" rel="noreferrer">
                    <MapPin className="size-3" /> Check-in location{open.check_in_accuracy_m ? ` (±${Math.round(open.check_in_accuracy_m)} m)` : ""}
                  </a>
                )}
                {mapsLink(open.check_out_lat, open.check_out_lng) && (
                  <a className="flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold hover:bg-muted" href={mapsLink(open.check_out_lat, open.check_out_lng)!} target="_blank" rel="noreferrer">
                    <MapPin className="size-3" /> Check-out location
                  </a>
                )}
              </div>
              {visitFlags(open, open.customer_id ? custById.get(open.customer_id) : undefined).map((f) => (
                <div key={f} className="flex items-center gap-1 text-amber-700">
                  <AlertTriangle className="size-3" /> {f}
                </div>
              ))}
            </div>
            <div className="mt-4 text-right">
              <Button variant="outline" size="sm" onClick={() => setOpen(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
