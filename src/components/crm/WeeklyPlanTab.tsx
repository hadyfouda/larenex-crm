import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Customer, Visit } from "@/lib/crm.types";
import { visitService } from "@/lib/crm.service";
import type { StaffRole } from "@/lib/permissions";
import { can } from "@/lib/permissions";
import {
  PLAN_PURPOSES,
  STATUS_LABEL,
  addDays,
  currentWeekStart,
  dayLabel,
  hhmm,
  weekDays,
  weekLabel,
  weeklyPlanService,
  type PlanEntry,
  type PlanStatus,
  type WeeklyPlan,
} from "@/lib/weekly-plan.service";
import { Button } from "@/components/ui/button";
import { PlanCalendar, weeklyRequired, type CalEntry } from "./PlanCalendar";
import { toast } from "sonner";
import { CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, List, Loader2, MapPin, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-react";

interface Props {
  role: StaffRole;
  userId: string;
  /** Customers the rep may pick from (already limited to the rep's bricks). */
  customers: Customer[];
  bricks: string[];
  /** overrides the role default (an Admin plans only when the company lets the Admin do field work) */
  canWrite?: boolean;
  /** bumps when a visit starts or ends: only the visits (visited markers) are fetched again, so an unsaved plan edit is kept */
  refreshKey?: number;
}

const STATUS_STYLE: Record<PlanStatus, string> = {
  draft: "bg-slate-100 text-slate-700 border-slate-200",
  submitted: "bg-amber-100 text-amber-800 border-amber-200",
  approved: "bg-emerald-100 text-emerald-800 border-emerald-200",
  returned: "bg-rose-100 text-rose-800 border-rose-200",
};

function StatusPill({ status }: { status: PlanStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const field =
  "h-9 w-full rounded-md border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60";

const PURPOSE_OPTIONS = PLAN_PURPOSES.map((p) => (
  <option key={p} value={p}>
    {p}
  </option>
));

/** One editable visit of the list view. Memoized: typing in one row does not re-render the others. */
const PlanRow = React.memo(function PlanRow({
  r,
  placeOptions,
  brickOptions,
  onPick,
  onPatch,
  onRemove,
}: {
  r: Draft;
  /** the customer <option>s, built once for every row */
  placeOptions: React.ReactNode;
  brickOptions: React.ReactNode;
  onPick: (key: string, value: string) => void;
  onPatch: (key: string, p: Partial<Draft>) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-6">
      <div className="sm:col-span-3">
        <select className={field} value={r.other ? "__other" : r.customer_id || ""} onChange={(e) => onPick(r.key, e.target.value)} aria-label="Place">
          {placeOptions}
        </select>
      </div>
      <div className="sm:col-span-3">
        <select className={field} value={r.purpose || ""} onChange={(e) => onPatch(r.key, { purpose: e.target.value })} aria-label="Purpose">
          {PURPOSE_OPTIONS}
        </select>
      </div>
      {r.other && (
        <>
          <input
            className={`${field} sm:col-span-3`}
            placeholder="Place name"
            maxLength={120}
            value={r.place_name}
            onChange={(e) => onPatch(r.key, { place_name: e.target.value })}
          />
          <select className={`${field} sm:col-span-3`} value={r.brick} onChange={(e) => onPatch(r.key, { brick: e.target.value })} aria-label="Brick">
            <option value="" disabled>
              Brick…
            </option>
            {brickOptions}
          </select>
        </>
      )}
      <div className="flex items-center gap-2 sm:col-span-2">
        <input type="time" className={field} value={hhmm(r.time_from)} onChange={(e) => onPatch(r.key, { time_from: e.target.value || null })} aria-label="From" />
        <span className="text-xs text-muted-foreground">to</span>
        <input type="time" className={field} value={hhmm(r.time_to)} onChange={(e) => onPatch(r.key, { time_to: e.target.value || null })} aria-label="To" />
      </div>
      <input
        className={`${field} sm:col-span-3`}
        placeholder="Note (optional)"
        maxLength={300}
        value={r.note || ""}
        onChange={(e) => onPatch(r.key, { note: e.target.value || null })}
      />
      <div className="flex justify-end sm:col-span-1">
        <Button size="icon" variant="ghost" onClick={() => onRemove(r.key)} className="size-9 text-rose-600" aria-label="Remove visit">
          <Trash2 className="size-4" />
        </Button>
      </div>
    </div>
  );
});

/** One line of a plan: where, when, what. */
function EntryLine({ e, who, status, done }: { e: PlanEntry; who?: string; status?: PlanStatus; done?: boolean }) {
  return (
    <div className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm ${done ? "bg-emerald-50 border-emerald-200" : "bg-card"}`}>
      {done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <MapPin className="mt-0.5 size-4 shrink-0 text-brand" />}
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{e.place_name}</div>
        <div className="text-xs text-muted-foreground">
          {who ? `${who} · ` : ""}
          {e.brick}
          {e.purpose ? ` · ${e.purpose}` : ""}
        </div>
        {e.note && <div className="mt-0.5 text-xs text-foreground/80">{e.note}</div>}
      </div>
      {(e.time_from || e.time_to) && (
        <div className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
          <Clock className="size-3" />
          {hhmm(e.time_from)}
          {e.time_to ? `–${hhmm(e.time_to)}` : ""}
        </div>
      )}
      {done && <span className="text-[10px] font-bold text-emerald-700">Visited</span>}
      {status && <StatusPill status={status} />}
    </div>
  );
}

function DaysList({ plan, visited }: { plan: WeeklyPlan; visited: Set<string> }) {
  const days = weekDays(plan.week_start).filter((d) => plan.entries.some((e) => e.day === d));
  if (!days.length) return <div className="text-xs text-muted-foreground">No places in this plan.</div>;
  return (
    <div className="space-y-2">
      {days.map((d) => (
        <div key={d}>
          <div className="mb-1 text-xs font-bold text-muted-foreground">{dayLabel(d)}</div>
          <div className="space-y-1.5">
            {plan.entries.filter((e) => e.day === d).map((e, i) => (
              <EntryLine key={e.id || i} e={e} done={!!e.id && visited.has(e.id)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- summary cards above the plan

function StatCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">{children}</div>
    </div>
  );
}

function PlanStats({ weekStart, status, entries, customers }: { weekStart: string; status: PlanStatus | null; entries: PlanEntry[]; customers: Customer[] }) {
  const daysWorked = new Set(entries.map((e) => e.day)).size;
  const required = weeklyRequired(customers);
  const customersCovered = new Set(entries.map((e) => e.customer_id).filter(Boolean)).size;
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <StatCard label="Plan week">
        <span className="text-xl">{weekLabel(weekStart)}</span>
        {status ? <StatusPill status={status} /> : <span className="rounded-full border px-2 py-0.5 text-[10px] font-bold text-muted-foreground">Not started</span>}
      </StatCard>
      <StatCard label="Average visits per day">{daysWorked ? (entries.length / daysWorked).toFixed(1).replace(/\.0$/, "") : "0"}</StatCard>
      <StatCard label="Working days">
        {daysWorked}
        <span className="text-xs font-semibold text-muted-foreground">{customersCovered} customers</span>
      </StatCard>
      <StatCard label="Planned / Required">
        <span className={required && entries.length >= required ? "text-emerald-700" : ""}>{entries.length}</span>
        <span className="text-muted-foreground">/ {required}</span>
      </StatCard>
    </div>
  );
}

// ---------------------------------------------------------------- Medical Rep: writes the plan

interface Draft extends PlanEntry {
  key: string;
  other: boolean; // a place that is not a customer
}

let keySeq = 0;
const newKey = () => `k${++keySeq}`;

function RepEditor({
  weekStart,
  plan,
  customers,
  bricks,
  editable,
  visited,
  view,
  onChanged,
}: {
  weekStart: string;
  plan: WeeklyPlan | null;
  customers: Customer[];
  bricks: string[];
  editable: boolean;
  visited: Set<string>;
  view: "calendar" | "list";
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const days = useMemo(() => weekDays(weekStart), [weekStart]);

  const brickChoices = useMemo(
    () => (bricks.length ? bricks : [...new Set(customers.map((a) => a.brick))]).slice().sort(),
    [bricks, customers]
  );
  const byBrick = useMemo(() => {
    const m = new Map<string, Customer[]>();
    for (const a of customers.filter((c) => c.active)) m.set(a.brick, [...(m.get(a.brick) || []), a]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [customers]);

  const startEditing = useCallback(() => {
    setRows((plan?.entries || []).map((e) => ({ ...e, key: newKey(), other: !e.customer_id })));
    setEditing(true);
  }, [plan]);

  // a draft or returned plan (or no plan yet) opens in edit mode straight away
  useEffect(() => {
    if (!editable) {
      setEditing(false);
      return;
    }
    if (!plan || plan.status === "draft" || plan.status === "returned") startEditing();
    else setEditing(false);
  }, [plan, editable, startEditing]);

  const add = (day: string) =>
    setRows((r) => [
      ...r,
      { key: newKey(), other: false, day, brick: "", customer_id: null, place_name: "", purpose: PLAN_PURPOSES[0], time_from: null, time_to: null, note: null },
    ]);
  // stable (functional updates) so the memoized rows only re-render when their own row changes
  const patch = useCallback((key: string, p: Partial<Draft>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...p } : x))), []);
  const remove = useCallback((key: string) => setRows((r) => r.filter((x) => x.key !== key)), []);

  const pickPlace = useCallback(
    (key: string, value: string) => {
      if (value === "__other") return patch(key, { other: true, customer_id: null, place_name: "", brick: "" });
      const a = customers.find((x) => x.id === value);
      if (a) patch(key, { other: false, customer_id: a.id, place_name: a.name, brick: a.brick });
    },
    [customers, patch]
  );

  // the customer <option>s (every customer, grouped by brick), built once and shared by every row
  const placeOptions = useMemo(
    () => (
      <>
        <option value="" disabled>
          Choose a customer…
        </option>
        {byBrick.map(([brick, list]) => (
          <optgroup key={brick} label={brick}>
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.specialty ? ` · ${a.specialty}` : ""} ({a.class})
              </option>
            ))}
          </optgroup>
        ))}
        <option value="__other">Other place (event, office…)</option>
      </>
    ),
    [byBrick]
  );
  const brickOptions = useMemo(
    () =>
      brickChoices.map((b) => (
        <option key={b} value={b}>
          {b}
        </option>
      )),
    [brickChoices]
  );
  // the calendar hands back the whole list: keep unchanged entries as the same objects
  const onCalendarChange = useCallback(
    (next: CalEntry[]) => setRows(next.map((e) => (typeof e.other === "boolean" ? (e as Draft) : { ...e, other: !!e.other }))),
    []
  );

  const problem = (): string | null => {
    for (const r of rows) {
      if (!r.place_name.trim() || !r.brick) return `${dayLabel(r.day)}: choose the place${r.other ? " and its brick" : ""}.`;
      if (r.time_from && r.time_to && r.time_to <= r.time_from) return `${dayLabel(r.day)}: the end time is before the start time.`;
    }
    return null;
  };

  const save = async (submit: boolean) => {
    const bad = problem();
    if (bad) return toast.error(bad);
    if (submit && rows.length === 0) return toast.error("Add at least one visit before sending the plan.");
    setBusy(true);
    try {
      await weeklyPlanService.save(
        weekStart,
        rows.map(({ key: _k, other: _o, ...e }) => e),
        submit
      );
      toast.success(submit ? "Plan submitted" : "Draft saved");
      onChanged();
    } catch (e: any) {
      toast.error(e?.message || "Could not save the plan");
    } finally {
      setBusy(false);
    }
  };

  // read-only: submitted / approved, or a week that has passed
  if (!editing) {
    return (
      <div className="space-y-3">
        <PlanStats weekStart={weekStart} status={plan?.status ?? null} entries={plan?.entries || []} customers={customers} />
        {plan ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={plan.status} />
              {plan.status === "approved" && plan.reviewed_by_name && (
                <span className="text-xs text-muted-foreground">by {plan.reviewed_by_name}</span>
              )}
              {plan.status === "submitted" && <span className="text-xs text-muted-foreground">Your manager will review it.</span>}
            </div>
            {view === "calendar" ? (
              <PlanCalendar
                weekStart={weekStart}
                entries={plan.entries.map((e, i) => ({ ...e, key: e.id || `r${i}` }))}
                customers={customers}
                bricks={brickChoices}
                editable={false}
                visited={visited}
              />
            ) : (
              <DaysList plan={plan} visited={visited} />
            )}
            {editable && (
              <div className="flex flex-wrap items-center gap-3 border-t pt-3">
                <Button variant="outline" onClick={startEditing} className="font-bold">
                  Edit plan
                </Button>
                <span className="text-xs text-muted-foreground">Editing sends the plan back for approval.</span>
              </div>
            )}
          </>
        ) : (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {editable ? "No plan for this week yet." : "No plan was sent for this week."}
          </div>
        )}
      </div>
    );
  }

  const actions = (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
      <span className="me-auto text-xs text-muted-foreground">
        {rows.length} visit{rows.length === 1 ? "" : "s"} planned
      </span>
      <Button variant="outline" disabled={busy} onClick={() => void save(false)} className="font-bold">
        Save Draft
      </Button>
      <Button disabled={busy} onClick={() => void save(true)} className="gap-1.5 bg-emerald-700 font-bold hover:bg-emerald-800">
        {busy && <Loader2 className="size-4 animate-spin" />} Submit
      </Button>
    </div>
  );

  if (view === "calendar") {
    return (
      <div className="space-y-3">
        <PlanStats weekStart={weekStart} status={plan?.status ?? null} entries={rows} customers={customers} />
        {plan?.status === "returned" && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
            <div className="font-bold">Your manager returned this plan{plan.reviewed_by_name ? ` (${plan.reviewed_by_name})` : ""}</div>
            {plan.review_note && <div className="mt-0.5">{plan.review_note}</div>}
          </div>
        )}
        <PlanCalendar
          weekStart={weekStart}
          entries={rows}
          customers={customers}
          bricks={brickChoices}
          editable
          visited={visited}
          onChange={onCalendarChange}
        />
        {actions}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PlanStats weekStart={weekStart} status={plan?.status ?? null} entries={rows} customers={customers} />
      {plan?.status === "returned" && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          <div className="font-bold">Your manager returned this plan{plan.reviewed_by_name ? ` (${plan.reviewed_by_name})` : ""}</div>
          {plan.review_note && <div className="mt-0.5">{plan.review_note}</div>}
        </div>
      )}
      {days.map((d) => {
        const dayRows = rows.filter((r) => r.day === d);
        return (
          <div key={d} className="rounded-xl border bg-card">
            <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
              <div className="text-sm font-bold">{dayLabel(d)}</div>
              <Button size="sm" variant="ghost" onClick={() => add(d)} className="h-7 gap-1 text-xs font-bold text-brand">
                <Plus className="size-3.5" /> Add visit
              </Button>
            </div>
            {dayRows.length === 0 ? (
              <div className="px-3 py-2 text-xs text-muted-foreground">Nothing planned</div>
            ) : (
              <div className="divide-y">
                {dayRows.map((r) => (
                  <PlanRow key={r.key} r={r} placeOptions={placeOptions} brickOptions={brickOptions} onPick={pickPlace} onPatch={patch} onRemove={remove} />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {actions}
    </div>
  );
}

// ---------------------------------------------------------------- managers: review the plans of their reps

function TeamPlans({
  plans,
  canReview,
  visited,
  view,
  customers,
  onChanged,
}: {
  plans: WeeklyPlan[];
  canReview: boolean;
  visited: Set<string>;
  view: "calendar" | "list";
  customers: Customer[];
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState<"all" | PlanStatus>("all");
  const [returning, setReturning] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const shown = plans.filter((p) => filter === "all" || p.status === filter);
  const waiting = plans.filter((p) => p.status === "submitted").length;

  const decide = async (id: string, decision: "approved" | "returned") => {
    setBusy(id);
    try {
      await weeklyPlanService.review(id, decision, decision === "returned" ? note : undefined);
      toast.success(decision === "approved" ? "Plan approved" : "Plan returned to the rep");
      setReturning(null);
      setNote("");
      onChanged();
    } catch (e: any) {
      toast.error(e?.message || "Could not save the decision");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {(["all", "submitted", "approved", "returned", "draft"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`rounded-full border px-3 py-1 text-xs font-bold cursor-pointer ${filter === f ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"}`}
          >
            {f === "all" ? "All" : STATUS_LABEL[f]}
            {f === "submitted" && waiting > 0 ? ` (${waiting})` : ""}
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No plans for this week.</div>
      )}
      {shown.map((p) => (
        <div key={p.id} className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold">{p.rep_name}</div>
              <div className="text-xs text-muted-foreground">
                {p.entries.length} visit{p.entries.length === 1 ? "" : "s"} planned
                {` · ${p.entries.filter((e) => e.id && visited.has(e.id)).length} done`}
                {p.submitted_at ? ` · sent ${new Date(p.submitted_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}` : ""}
              </div>
            </div>
            <StatusPill status={p.status} />
          </div>
          {view === "calendar" ? (
            <PlanCalendar
              weekStart={p.week_start}
              entries={p.entries.map((e, i) => ({ ...e, key: e.id || `r${i}` }))}
              customers={customers}
              bricks={[]}
              editable={false}
              visited={visited}
            />
          ) : (
            <DaysList plan={p} visited={visited} />
          )}
          {p.status === "returned" && p.review_note && (
            <div className="text-xs text-rose-800">Note: {p.review_note}</div>
          )}
          {p.status === "approved" && p.reviewed_by_name && <div className="text-xs text-muted-foreground">Approved by {p.reviewed_by_name}</div>}
          {canReview && p.status === "submitted" &&
            (returning === p.id ? (
              <div className="space-y-2 border-t pt-3">
                <textarea
                  className="w-full rounded-md border bg-background p-2 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                  rows={2}
                  maxLength={300}
                  placeholder="What should the rep change?"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => void decide(p.id, "returned")} disabled={busy === p.id || !note.trim()} className="font-bold">
                    Return to rep
                  </Button>
                  <Button variant="ghost" onClick={() => setReturning(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 border-t pt-3">
                <Button onClick={() => void decide(p.id, "approved")} disabled={busy === p.id} className="gap-1.5 font-bold">
                  {busy === p.id ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Approve
                </Button>
                <Button variant="outline" onClick={() => { setReturning(p.id); setNote(""); }} className="gap-1.5 font-bold">
                  <RotateCcw className="size-4" /> Return with a note
                </Button>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- tab

/** Plan entries that have a matching visit: same entry, or same rep + customer + day. */
function visitedEntries(plans: WeeklyPlan[], visits: Visit[]): Set<string> {
  const done = new Set<string>();
  const byEntry = new Set(visits.map((v) => v.plan_entry_id).filter(Boolean) as string[]);
  const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(iso));
  const byKey = new Set(visits.filter((v) => v.customer_id).map((v) => `${v.user_id}|${v.customer_id}|${dayOf(v.check_in_at)}`));
  for (const p of plans)
    for (const e of p.entries) {
      if (!e.id) continue;
      if (byEntry.has(e.id) || (e.customer_id && byKey.has(`${p.rep_id}|${e.customer_id}|${e.day}`))) done.add(e.id);
    }
  return done;
}

export function WeeklyPlanTab({ role, userId, customers, bricks, canWrite: canWriteProp, refreshKey }: Props) {
  const thisWeek = currentWeekStart();
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [plans, setPlans] = useState<WeeklyPlan[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [loading, setLoading] = useState(true);

  const canWrite = canWriteProp ?? can(role, "write_weekly_plan");
  const reviews = can(role, "review_weekly_plan");
  // someone who both plans and reviews (the Admin) switches between their own plan and the team's
  const [mode, setMode] = useState<"mine" | "team">(canWrite ? "mine" : "team");
  const [view, setViewState] = useState<"calendar" | "list">(() => {
    try {
      return localStorage.getItem("larenex.planView") === "list" ? "list" : "calendar";
    } catch {
      return "calendar";
    }
  });
  const setView = (v: "calendar" | "list") => {
    setViewState(v);
    try {
      localStorage.setItem("larenex.planView", v);
    } catch {
      /* ignore */
    }
  };
  const writes = canWrite && mode === "mine";
  const myPlan = plans.find((p) => p.rep_id === userId) || null;
  const teamPlans = canWrite ? plans.filter((p) => p.rep_id !== userId) : plans;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const from = new Date(`${weekStart}T00:00:00+02:00`);
      const to = new Date(`${addDays(weekStart, 7)}T00:00:00+02:00`);
      const [p, v] = await Promise.all([weeklyPlanService.list(weekStart), visitService.list(from, to)]);
      setPlans(p);
      setVisits(v);
    } catch (e: any) {
      toast.error(e?.message || "Could not load the plans");
    } finally {
      setLoading(false);
    }
  }, [weekStart]);

  useEffect(() => {
    void load();
  }, [load]);

  // a visit started or ended: refetch the week's visits only. The plans are left as they are (a visit does not change
  // them), so RepEditor's draft rows, which reset whenever its plan object changes, are not thrown away.
  const seenRefresh = useRef(refreshKey);
  useEffect(() => {
    if (seenRefresh.current === refreshKey) return;
    seenRefresh.current = refreshKey;
    let off = false;
    const from = new Date(`${weekStart}T00:00:00+02:00`);
    const to = new Date(`${addDays(weekStart, 7)}T00:00:00+02:00`);
    visitService
      .list(from, to)
      .then((v) => !off && setVisits(v))
      .catch(() => {
        /* keep the last markers; the Refresh button reports errors */
      });
    return () => {
      off = true;
    };
  }, [refreshKey, weekStart]);

  const visited = useMemo(() => visitedEntries(plans, visits), [plans, visits]);
  const editable = writes && weekStart >= thisWeek;
  const weekTag = weekStart === thisWeek ? "This week" : weekStart === addDays(thisWeek, 7) ? "Next week" : weekStart < thisWeek ? "Past week" : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-lg font-black tracking-tight">
            <CalendarDays className="size-5 text-brand" /> {writes ? "My Weekly Plan" : "Team Weekly Plans"}
          </h3>
          <p className="text-xs text-muted-foreground">
            {writes
              ? role === "Admin"
                ? "Plan which customers you will visit each day. With no manager above you, the plan is approved when you send it."
                : "Plan which customers you will visit each day. Your manager approves it; visits you check in to are marked as done."
              : reviews
                ? "Approve or return your reps' weekly plans, and follow plan vs. actual visits."
                : "Reps' weekly plans and how much of each plan was visited."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="mr-2 flex rounded-lg border p-0.5 text-xs font-bold">
            <button type="button" className={`flex items-center gap-1 rounded-md px-3 py-1.5 cursor-pointer ${view === "calendar" ? "bg-primary text-primary-foreground" : "text-primary"}`} onClick={() => setView("calendar")}>
              <CalendarDays className="size-3.5" /> Calendar
            </button>
            <button type="button" className={`flex items-center gap-1 rounded-md px-3 py-1.5 cursor-pointer ${view === "list" ? "bg-primary text-primary-foreground" : "text-primary"}`} onClick={() => setView("list")}>
              <List className="size-3.5" /> List
            </button>
          </div>
          {canWrite && reviews && (
            <div className="mr-2 flex rounded-lg border p-0.5 text-xs font-bold">
              <button type="button" className={`rounded-md px-3 py-1.5 cursor-pointer ${mode === "team" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setMode("team")}>
                Team plans
              </button>
              <button type="button" className={`rounded-md px-3 py-1.5 cursor-pointer ${mode === "mine" ? "bg-primary text-primary-foreground" : ""}`} onClick={() => setMode("mine")}>
                My plan
              </button>
            </div>
          )}
          <div className="flex items-center gap-1.5">
          <Button variant="outline" size="icon" className="size-9" onClick={() => setWeekStart((w) => addDays(w, -7))} aria-label="Previous week">
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-40 text-center">
            <div className="text-sm font-bold">{weekLabel(weekStart)}</div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{weekTag}</div>
          </div>
          <Button variant="outline" size="icon" className="size-9" onClick={() => setWeekStart((w) => addDays(w, 7))} aria-label="Next week">
            <ChevronRight className="size-4" />
          </Button>
          </div>
          {weekStart !== thisWeek && (
            <Button variant="ghost" size="sm" className="text-xs font-bold" onClick={() => setWeekStart(thisWeek)}>
              Today
            </Button>
          )}
          <Button variant="ghost" size="icon" className="size-9" onClick={() => void load()} aria-label="Refresh">
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {loading && plans.length === 0 ? (
        <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>
      ) : writes ? (
        <RepEditor
          key={weekStart}
          weekStart={weekStart}
          plan={myPlan}
          customers={customers}
          bricks={bricks}
          editable={editable}
          visited={visited}
          view={view}
          onChanged={() => void load()}
        />
      ) : (
        <TeamPlans plans={teamPlans} canReview={reviews} visited={visited} view={view} customers={customers} onChanged={() => void load()} />
      )}
    </div>
  );
}
