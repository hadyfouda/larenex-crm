import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Building2, CheckCircle2, Clock, Pill, RefreshCw, Search, Stethoscope, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { visitService } from "@/lib/crm.service";
import { CUSTOMER_TYPE_LABEL, type Customer, type StaffLite, type Visit } from "@/lib/crm.types";
import { cairoDay, segmentOf, type Segment } from "@/lib/kpi";
import { TRANSFER_REASONS, addDays, hhmm, todayCairo, weekStartOf, weeklyPlanService, type PlanEntry } from "@/lib/weekly-plan.service";

interface Props {
  userId: string;
  role: string;
  customers: Customer[];
  staff: StaffLite[];
  /** the signed-in person writes their own plan, so they can move their visits */
  canTransfer: boolean;
  refreshKey?: number;
}

type Tab = "all" | Segment;
const TAB_LABEL: Record<Tab, string> = { all: "All", hco: "HCO", pharmacy: "Pharmacy", hcp: "HCP" };
type Entry = PlanEntry & { id: string; rep_id: string; rep_name: string };

const dayTitle = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, "0")}`;
};
const field = "h-9 rounded-md border bg-background px-2 text-xs";

/** Is this planned visit done? Linked to a visit, or the rep visited that customer that day. */
function doneVisit(e: Entry, visits: Visit[]): Visit | undefined {
  return visits.find((v) => v.plan_entry_id === e.id) || visits.find((v) => v.user_id === e.rep_id && v.customer_id && v.customer_id === e.customer_id && cairoDay(v.check_in_at) === e.day);
}

/** MR Daily Report: the day's planned interactions, what is done and what remains; move visits to other days. */
export function DailyReportTab({ userId, role, customers, staff, canTransfer, refreshKey }: Props) {
  const today = todayCairo();
  const [day, setDay] = useState(today);
  const isRep = role === "Medical Rep";
  const reps = useMemo(() => staff.filter((s) => s.active && (s.role === "Medical Rep" || s.user_id === userId)).sort((a, b) => a.display_name.localeCompare(b.display_name)), [staff, userId]);
  const [rep, setRep] = useState(isRep || canTransfer ? userId : "");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const who = rep || reps[0]?.user_id || userId;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const from = new Date(`${day}T00:00:00`);
      const [plans, vs] = await Promise.all([weeklyPlanService.list(weekStartOf(day)), visitService.list(from, new Date(from.getTime() + 86_400_000))]);
      setEntries(
        plans
          .filter((p) => p.rep_id === who && p.status !== "draft" && p.status !== "returned")
          .flatMap((p) => p.entries.filter((e) => e.day === day && e.id).map((e) => ({ ...e, id: e.id!, rep_id: p.rep_id, rep_name: p.rep_name }))),
      );
      setVisits(vs.filter((v) => v.user_id === who));
    } catch (e: any) {
      toast.error(e?.message || "Could not load the day");
    } finally {
      setLoading(false);
    }
  }, [day, who]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const segOf = (e: Entry): Segment | null => {
    const c = e.customer_id ? custById.get(e.customer_id) : undefined;
    return c ? segmentOf(c.customer_type) : null;
  };
  const rows = entries
    .map((e) => ({ e, v: doneVisit(e, visits), seg: segOf(e), c: e.customer_id ? custById.get(e.customer_id) : undefined }))
    .sort((a, b) => (a.e.time_from || "99").localeCompare(b.e.time_from || "99") || a.e.place_name.localeCompare(b.e.place_name));
  const completed = rows.filter((r) => r.v).length;
  const extra = visits.filter((v) => !rows.some((r) => r.v?.id === v.id)).length;
  const shown = rows.filter((r) => (tab === "all" || r.seg === tab) && (!q.trim() || r.e.place_name.toLowerCase().includes(q.trim().toLowerCase())));
  const count = (t: Tab) => rows.filter((r) => t === "all" || r.seg === t).length;
  const canMove = canTransfer && who === userId;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">Day</div>
            <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm font-semibold" />
          </div>
          {!isRep && reps.length > 1 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-muted-foreground">Rep</div>
              <select value={who} onChange={(e) => setRep(e.target.value)} className="h-10 rounded-md border bg-background px-2 text-sm">
                {reps.map((r) => (
                  <option key={r.user_id} value={r.user_id}>
                    {r.user_id === userId ? `${r.display_name} (me)` : r.display_name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button variant="ghost" size="icon" className="size-10" onClick={() => void load()} aria-label="Refresh">
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
        {canMove && (
          <Button className="h-10 gap-2 bg-blue-600 font-bold text-white hover:bg-blue-700" onClick={() => setTransferOpen(true)}>
            <ArrowLeftRight className="size-4" /> Multiple-Transfer
          </Button>
        )}
      </div>
      <div className="text-sm font-bold">{dayTitle(day)}</div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card label="Planned Total Interactions" value={rows.length} />
        <Card label="Completed Total Interactions" value={completed} hint={extra ? `+${extra} visit${extra > 1 ? "s" : ""} not in the plan` : undefined} tone="text-emerald-700" />
        <Card label="Remaining Total Interactions" value={rows.length - completed} tone={rows.length - completed && day < today ? "text-red-600" : undefined} />
        <Card label="Coverage" value={`${rows.length ? Math.round((completed / rows.length) * 100) : 0}%`} hint="Completed of planned" />
      </div>

      <div className="rounded-xl border bg-card p-3">
        <div className="flex flex-wrap gap-1 border-b">
          {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold cursor-pointer ${tab === t ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {TAB_LABEL[t]} <span className="text-[11px] font-semibold opacity-70">{count(t)}</span>
            </button>
          ))}
        </div>
        <div className="relative my-3">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search interactions…" className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm" />
        </div>
        <div className="space-y-2">
          {shown.length === 0 && (
            <div className="py-10 text-center text-xs text-muted-foreground">
              {loading ? "Loading…" : rows.length ? "Nothing matches." : "No planned interactions on this day. Visits come from the sent or approved weekly plan."}
            </div>
          )}
          {shown.map(({ e, v, seg, c }) => {
            const missed = !v && day < today;
            const Icon = seg === "hco" ? Building2 : seg === "pharmacy" ? Pill : Stethoscope;
            return (
              <div key={e.id} className="flex overflow-hidden rounded-xl border bg-background">
                <div className={`w-1.5 shrink-0 ${v ? "bg-emerald-500" : missed ? "bg-red-500" : "bg-gray-400"}`} />
                <div className="flex flex-1 items-center gap-3 p-3">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Icon className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold">{e.place_name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {c ? [c.specialty || CUSTOMER_TYPE_LABEL[c.customer_type], c.class ? `Class ${c.class}` : "", e.brick].filter(Boolean).join(" · ") : e.brick}
                    </div>
                    {e.transferred_from && (
                      <div className="mt-0.5 text-[10px] font-semibold text-blue-700">
                        Moved from {shortDate(e.transferred_from)}
                        {e.transfer_reason ? ` · ${e.transfer_reason}` : ""}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-xs font-semibold text-muted-foreground">
                      {e.time_from ? new Date(`2000-01-01T${e.time_from}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "Any time"}
                    </div>
                    <div className={`mt-1 inline-flex items-center gap-1 text-[10px] font-bold ${v ? "text-emerald-700" : missed ? "text-red-600" : "text-muted-foreground"}`}>
                      {v ? <CheckCircle2 className="size-3" /> : <Clock className="size-3" />}
                      {v ? `Done ${new Date(v.check_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : missed ? "Missed" : "Remaining"}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {canMove && <TransferDialog open={transferOpen} onOpenChange={setTransferOpen} userId={userId} customers={customers} defaultMonth={day.slice(0, 7)} onDone={() => void load()} />}
    </div>
  );
}

function Card({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className={`mt-1 text-3xl font-black tracking-tight ${tone || ""}`}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Multiple Transfer: pick visits of the month that were not made, give each a new date / time and a reason. */
function TransferDialog({
  open,
  onOpenChange,
  userId,
  customers,
  defaultMonth,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  userId: string;
  customers: Customer[];
  defaultMonth: string;
  onDone: () => void;
}) {
  const today = todayCairo();
  const [month, setMonth] = useState(defaultMonth);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Record<string, { to: string; reason: string }>>({});
  const [bulkTo, setBulkTo] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const [busy, setBusy] = useState(false);
  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  useEffect(() => {
    if (open) {
      setMonth(defaultMonth);
      setPicked({});
      setQ("");
    }
  }, [open, defaultMonth]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const a = `${month}-01`;
      const b = monthEnd(month);
      const from = new Date(`${a}T00:00:00`);
      const to = new Date(`${addDays(b, 1)}T00:00:00`);
      const [plans, vs] = await Promise.all([weeklyPlanService.list(weekStartOf(a), weekStartOf(b)), visitService.list(from, to)]);
      const mine = plans
        .filter((p) => p.rep_id === userId && p.status !== "draft" && p.status !== "returned")
        .flatMap((p) => p.entries.filter((e) => e.id && e.day >= a && e.day <= b).map((e) => ({ ...e, id: e.id!, rep_id: p.rep_id, rep_name: p.rep_name })));
      const myVisits = vs.filter((v) => v.user_id === userId);
      setEntries(mine.filter((e) => !doneVisit(e, myVisits)).sort((x, y) => x.day.localeCompare(y.day) || (x.time_from || "").localeCompare(y.time_from || "")));
    } catch (e: any) {
      toast.error(e?.message || "Could not load the plan");
    } finally {
      setLoading(false);
    }
  }, [month, userId]);
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const segOf = (e: Entry): Segment | null => {
    const c = e.customer_id ? custById.get(e.customer_id) : undefined;
    return c ? segmentOf(c.customer_type) : null;
  };
  const shown = entries.filter((e) => (tab === "all" || segOf(e) === tab) && (!q.trim() || e.place_name.toLowerCase().includes(q.trim().toLowerCase())));
  const pickedIds = Object.keys(picked);
  const allShownPicked = shown.length > 0 && shown.every((e) => picked[e.id]);
  const minTo = `${today}T00:00`;
  const ready = pickedIds.length > 0 && pickedIds.every((id) => picked[id].to && picked[id].to.slice(0, 10) >= today && picked[id].reason);

  const toggle = (e: Entry, on: boolean) =>
    setPicked((p) => {
      const n = { ...p };
      if (on) n[e.id] = n[e.id] || { to: bulkTo, reason: bulkReason };
      else delete n[e.id];
      return n;
    });
  const set = (id: string, patch: Partial<{ to: string; reason: string }>) => setPicked((p) => ({ ...p, [id]: { ...(p[id] || { to: "", reason: "" }), ...patch } }));
  const applyBulk = () =>
    setPicked((p) => Object.fromEntries(Object.entries(p).map(([id, v]) => [id, { to: bulkTo || v.to, reason: bulkReason || v.reason }])));

  const save = async () => {
    setBusy(true);
    try {
      const items = pickedIds.map((id) => ({ entry_id: id, day: picked[id].to.slice(0, 10), time_from: picked[id].to.length > 10 ? picked[id].to.slice(11, 16) : null, reason: picked[id].reason }));
      const n = await weeklyPlanService.transfer(items);
      toast.success(`${n} visit${n === 1 ? "" : "s"} moved`);
      onDone();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || "Could not move the visits");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Multiple Transfer</DialogTitle>
          <DialogDescription>Planned visits of the month that were not made. Tick them, choose the new date and time and the reason, then Save.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm" />
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" className="h-10 w-full rounded-md border bg-background pl-9 pr-3 text-sm" />
          </div>
        </div>
        <div className="flex flex-wrap gap-1 border-b">
          {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold cursor-pointer ${tab === t ? "border-blue-600 text-blue-600" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>
        {pickedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-2 text-xs">
            <b className="text-blue-800">{pickedIds.length} selected · set for all:</b>
            <input type="datetime-local" min={minTo} value={bulkTo} onChange={(e) => setBulkTo(e.target.value)} className={field} />
            <select value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} className={field}>
              <option value="">Reason…</option>
              {TRANSFER_REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <Button size="sm" variant="outline" className="h-9 text-xs font-bold" disabled={!bulkTo && !bulkReason} onClick={applyBulk}>
              Apply
            </Button>
            <button type="button" className="ml-auto flex items-center gap-1 font-semibold text-muted-foreground cursor-pointer" onClick={() => setPicked({})}>
              <X className="size-3.5" /> Clear
            </button>
          </div>
        )}
        <div className="max-h-[48vh] overflow-auto rounded-lg border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
              <tr className="text-left">
                <th className="w-10 p-2.5">
                  <input type="checkbox" className="size-4 cursor-pointer" checked={allShownPicked} onChange={(e) => shown.forEach((x) => toggle(x, e.target.checked))} aria-label="Select all" />
                </th>
                <th className="p-2.5 font-semibold">Call Date</th>
                <th className="p-2.5 font-semibold">Customer Name</th>
                <th className="p-2.5 font-semibold">Transfer To</th>
                <th className="p-2.5 font-semibold">Reason</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-muted-foreground">
                    {loading ? "Loading…" : "No planned visits left to move in this month."}
                  </td>
                </tr>
              )}
              {shown.map((e) => {
                const c = e.customer_id ? custById.get(e.customer_id) : undefined;
                const p = picked[e.id];
                return (
                  <tr key={e.id} className={`border-t ${p ? "bg-blue-50/50" : ""}`}>
                    <td className="p-2.5">
                      <input type="checkbox" className="size-4 cursor-pointer" checked={!!p} onChange={(ev) => toggle(e, ev.target.checked)} />
                    </td>
                    <td className="whitespace-nowrap p-2.5">
                      <div className={e.day < today ? "font-semibold text-red-600" : "font-semibold"}>{shortDate(e.day)}</div>
                      {e.time_from && <div className="font-mono text-[10px] text-muted-foreground">{hhmm(e.time_from)}</div>}
                    </td>
                    <td className="p-2.5">
                      <div className="font-bold">{e.place_name}</div>
                      <div className="text-[11px] text-muted-foreground">{c ? c.specialty || CUSTOMER_TYPE_LABEL[c.customer_type] : e.brick}</div>
                    </td>
                    <td className="p-2.5">
                      <input
                        type="datetime-local"
                        min={minTo}
                        value={p?.to || ""}
                        onChange={(ev) => {
                          if (!p) toggle(e, true);
                          set(e.id, { to: ev.target.value });
                        }}
                        className={`${field} w-48`}
                      />
                    </td>
                    <td className="p-2.5">
                      <select
                        value={p?.reason || ""}
                        onChange={(ev) => {
                          if (!p) toggle(e, true);
                          set(e.id, { reason: ev.target.value });
                        }}
                        className={`${field} w-44`}
                      >
                        <option value="">Select reason</option>
                        {TRANSFER_REASONS.map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DialogFooter>
          <Button variant="ghost" className="text-blue-600" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ready || busy} onClick={() => void save()} className="bg-blue-600 font-bold text-white hover:bg-blue-700">
            {busy ? "Saving…" : pickedIds.length ? `Save (${pickedIds.length})` : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
