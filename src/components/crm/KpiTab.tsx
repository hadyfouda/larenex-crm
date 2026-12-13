import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, MessageSquareText, RefreshCw, Settings2, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { visitService } from "@/lib/crm.service";
import { weeklyPlanService, weekStartOf, addDays, todayCairo, type WeeklyPlan } from "@/lib/weekly-plan.service";
import type { Customer, StaffLite, Visit } from "@/lib/crm.types";
import { cairoDay } from "@/lib/dates";
import {
  KPI_DEFS,
  achievement,
  buildKpiIndex,
  computeRepKpis,
  effectiveTargets,
  fmtKpi,
  kpiScore,
  kpiService,
  leadsRep,
  scorecardRow,
  SEGMENT_LABEL,
  type Segment,
  type KpiDef,
  type KpiReview,
  type RepKpis,
  type TargetRow,
  type Targets,
} from "@/lib/kpi";

interface Props {
  userId: string;
  role: string;
  customers: Customer[];
  staff: StaffLite[];
}

interface RepRow {
  rep: StaffLite;
  k: RepKpis;
  t: Targets;
  score: number | null;
  review?: KpiReview;
  canLead: boolean;
}

const monthLabel = (m: string) => new Date(`${m}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const shiftMonth = (m: string, n: number) => {
  const d = new Date(`${m}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const lastDayOf = (m: string) => addDays(shiftMonth(m, 1), -1);

function tone(a: number | null) {
  if (a === null) return "";
  if (a >= 1) return "bg-emerald-50 text-emerald-800";
  if (a >= 0.8) return "bg-amber-50 text-amber-800";
  return "bg-red-50 text-red-700";
}
function scoreTone(s: number | null) {
  if (s === null) return "bg-muted text-muted-foreground";
  if (s >= 90) return "bg-emerald-600 text-white";
  if (s >= 70) return "bg-amber-500 text-white";
  return "bg-red-600 text-white";
}

/** Monthly KPIs of reps against their targets, with the manager's review. */
export function KpiTab({ userId, role, customers, staff }: Props) {
  const thisMonth = `${todayCairo().slice(0, 7)}-01`;
  const [month, setMonth] = useState(thisMonth);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [plans, setPlans] = useState<WeeklyPlan[]>([]);
  const [targets, setTargets] = useState<TargetRow[]>([]);
  const [reviews, setReviews] = useState<KpiReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [defaultsOpen, setDefaultsOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const end = lastDayOf(month);
      const weeks: string[] = [];
      for (let w = weekStartOf(month); w <= end; w = addDays(w, 7)) weeks.push(w);
      // Cairo is UTC+2: start a day early and end a day late, then keep this month's Cairo days
      const from = new Date(`${addDays(month, -1)}T00:00:00Z`);
      const to = new Date(`${addDays(end, 2)}T00:00:00Z`);
      const [v, p, t, r] = await Promise.all([
        visitService.list(from, to),
        Promise.all(weeks.map((w) => weeklyPlanService.list(w))).then((x) => x.flat()),
        kpiService.targets(),
        kpiService.reviews(month),
      ]);
      const inMonth = (iso: string) => {
        const d = cairoDay(iso);
        return d >= month && d <= end;
      };
      setVisits(v.filter((x) => inMonth(x.check_in_at)));
      setPlans(p);
      setTargets(t);
      setReviews(r);
    } catch (e: any) {
      toast.error(e?.message || "Could not load KPIs");
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows: RepRow[] = useMemo(() => {
    const reps = staff.filter((s) => s.active && s.role === "Medical Rep");
    const today = todayCairo();
    const index = buildKpiIndex(customers, visits);
    const staffById = new Map(staff.map((s) => [s.user_id, s]));
    return reps
      .map((rep) => {
        const k = computeRepKpis({ repId: rep.user_id, bricks: rep.bricks || [], customers, visits, plans, monthStart: month, monthEnd: lastDayOf(month), today, index });
        const t = effectiveTargets(rep.user_id, targets);
        return { rep, k, t, score: kpiScore(k, t), review: reviews.find((r) => r.rep_id === rep.user_id), canLead: leadsRep(userId, role, rep.user_id, staffById) };
      })
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.rep.display_name.localeCompare(b.rep.display_name));
  }, [staff, customers, visits, plans, targets, reviews, month, userId, role]);

  const isRep = role === "Medical Rep";
  const scored = rows.filter((r) => r.score !== null);
  const avg = scored.length ? Math.round(scored.reduce((a, r) => a + (r.score || 0), 0) / scored.length) : null;
  const noTargets = targets.length === 0;
  const selected = rows.find((r) => r.rep.user_id === open) || null;

  const exportExcel = () => {
    // same columns as the MR Scorecard, plus the score and the review
    const data = rows.map((r) => ({
      ...scorecardRow(r.rep.display_name, r.rep.line || "", r.k, r.t),
      Score: r.score ?? "",
      ReviewedBy: r.review?.reviewed_by_name || "",
      ReviewComment: r.review?.comment || "",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "KPIs");
    XLSX.writeFile(wb, `larenex-kpis-${month.slice(0, 7)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-black tracking-tight">
            <Target className="size-5 text-brand" /> {isRep ? "My KPIs" : "Rep KPIs"}
          </h3>
          <p className="text-xs text-muted-foreground">
            {isRep
              ? "Your month against the targets your manager set."
              : "Each rep's month against their targets. Open a rep to set targets and write the monthly review."}
            {month === thisMonth && " This month is still running: numbers are month to date."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="icon" className="size-9" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month">
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-36 text-center text-sm font-bold">{monthLabel(month)}</div>
          <Button variant="outline" size="icon" className="size-9" disabled={month >= thisMonth} onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Next month">
            <ChevronRight className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className="size-9" onClick={() => void load()} aria-label="Refresh">
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {role === "Admin" && (
            <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={() => setDefaultsOpen(true)}>
              <Settings2 className="size-3.5" /> Default targets
            </Button>
          )}
          {!isRep && rows.length > 0 && (
            <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={exportExcel}>
              <Download className="size-3.5" /> Excel
            </Button>
          )}
        </div>
      </div>

      {noTargets && !loading && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          No targets yet.{" "}
          {role === "Admin"
            ? "Set the company's default targets first (Default targets); managers can then change them for each rep."
            : "Your Admin sets the company's default targets; managers can change them for each rep."}
        </div>
      )}

      {isRep && rows[0] ? (
        <RepDetail row={rows[0]} month={month} onSaved={() => void load()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryCard label="Team average score" value={avg === null ? "—" : `${avg}%`} />
            <SummaryCard label="Reps on target (90%+)" value={`${scored.filter((r) => (r.score || 0) >= 90).length} / ${rows.length}`} />
            <SummaryCard label="Below 70%" value={String(scored.filter((r) => (r.score || 0) < 70).length)} />
            <SummaryCard label="Reviewed this month" value={`${rows.filter((r) => r.review).length} / ${rows.length}`} />
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-xs">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr className="text-left">
                  <th className="sticky left-0 bg-muted/40 px-3 py-2 font-semibold">Rep</th>
                  <th className="px-2 py-2 text-center font-semibold">Score</th>
                  {KPI_DEFS.map((d) => (
                    <th key={d.key} className="px-2 py-2 text-center font-semibold whitespace-nowrap" title={d.hint}>
                      {d.short}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-center font-semibold whitespace-nowrap">Coaching days</th>
                  <th className="px-3 py-2 font-semibold">Review</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.rep.user_id} className="cursor-pointer border-t hover:bg-muted/30" onClick={() => setOpen(r.rep.user_id)}>
                    <td className="sticky left-0 bg-card px-3 py-2 font-bold whitespace-nowrap">{r.rep.display_name}</td>
                    <td className="px-2 py-2 text-center">
                      <span className={`inline-block min-w-12 rounded-full px-2 py-0.5 font-black ${scoreTone(r.score)}`}>{r.score === null ? "—" : `${r.score}%`}</span>
                    </td>
                    {KPI_DEFS.map((d) => {
                      const t = r.t[d.target];
                      const a = achievement(d, r.k.values[d.key], t);
                      return (
                        <td key={d.key} className="px-1 py-1 text-center">
                          <div className={`rounded-md px-1.5 py-1 ${tone(a)}`}>
                            <div className="font-bold">{fmtKpi(d, r.k.values[d.key])}</div>
                            <div className="text-[10px] opacity-70">{t === null || t === undefined ? "no target" : `${d.kind === "max" ? "≤ " : ""}${fmtKpi(d, t)}`}</div>
                          </div>
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-center font-bold">{r.k.detail.coachingDays}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.review ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <MessageSquareText className="size-3.5" /> {r.review.reviewed_by_name}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{r.canLead ? "To review" : "Not reviewed"}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={KPI_DEFS.length + 4} className="px-3 py-10 text-center text-muted-foreground">
                      {loading ? "Loading…" : "No medical reps in your team yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Dialog open={!!selected} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.rep.display_name} · {monthLabel(month)}
                </DialogTitle>
                <DialogDescription>KPIs against targets{selected.canLead ? ", targets and the monthly review" : ""}.</DialogDescription>
              </DialogHeader>
              <RepDetail row={selected} month={month} targetRows={targets} onSaved={() => void load()} />
            </>
          )}
        </DialogContent>
      </Dialog>

      <TargetsDialog
        open={defaultsOpen}
        onOpenChange={setDefaultsOpen}
        title="Company default targets"
        description="Used for every rep unless their manager sets a different value for them. Leave a box empty for no target."
        initial={targets.find((t) => !t.rep_id) || {}}
        onSave={async (t) => {
          await kpiService.saveTargets(null, t);
          toast.success("Default targets saved");
          void load();
        }}
      />
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-black tracking-tight">{value}</div>
    </div>
  );
}

function KpiCard({ d, row }: { d: KpiDef; row: RepRow }) {
  const v = row.k.values[d.key];
  const t = row.t[d.target];
  const a = achievement(d, v, t);
  const det = row.k.detail;
  const s = row.k.seg;
  const sub: Record<string, string> = {
    coverage: `${det.covered} of ${det.listSize} customers`,
    frequency: `${det.atTarget} of ${det.targeted} customers at monthly target`,
    classA: `${det.classAReached} of ${det.classA} class A`,
    plan: `${det.planDone} of ${det.planned} planned visits`,
    gps: `${det.flagged} of ${det.visits} visits`,
    hcpCalls: `${s.hcp.reported} visits in ${s.hcp.workingDays} days`,
    hcoCalls: `${s.hco.reported} visits in ${s.hco.workingDays} days`,
    pharmacyCalls: `${s.pharmacy.reported} visits in ${s.pharmacy.workingDays} days`,
  };
  return (
    <div className={`rounded-lg border p-3 ${tone(a)}`} title={d.hint}>
      <div className="text-[11px] font-semibold opacity-80">{d.label}</div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-xl font-black">{fmtKpi(d, v)}</span>
        <span className="text-[11px] opacity-70">{t === null || t === undefined ? "no target" : `target ${d.kind === "max" ? "≤ " : ""}${fmtKpi(d, t)}`}</span>
      </div>
      {sub[d.key] && <div className="text-[10px] opacity-70">{sub[d.key]}</div>}
      {a !== null && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/10">
          <div className="h-full rounded-full bg-current" style={{ width: `${Math.round(a * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

function RepDetail({ row, month, targetRows, onSaved }: { row: RepRow; month: string; targetRows?: TargetRow[]; onSaved: () => void }) {
  const [comment, setComment] = useState(row.review?.comment || "");
  const [saving, setSaving] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  useEffect(() => setComment(row.review?.comment || ""), [row.review?.comment, row.rep.user_id]);

  const saveReview = async () => {
    setSaving(true);
    try {
      const snapshot: Record<string, unknown> = { targets: row.t, detail: row.k.detail };
      for (const d of KPI_DEFS) snapshot[d.key] = Number(row.k.values[d.key].toFixed(d.decimals));
      await kpiService.saveReview(row.rep.user_id, month, row.score, snapshot, comment);
      toast.success("Review saved");
      onSaved();
    } catch (e: any) {
      toast.error(e?.message || "Could not save the review");
    } finally {
      setSaving(false);
    }
  };

  const own = targetRows?.find((t) => t.rep_id === row.rep.user_id);
  const def = targetRows?.find((t) => !t.rep_id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-full px-3 py-1 text-sm font-black ${scoreTone(row.score)}`}>Score {row.score === null ? "—" : `${row.score}%`}</span>
        <span className="text-xs text-muted-foreground">
          {row.k.detail.visits} visits · {row.k.detail.coachingDays} coaching days · list of {row.k.detail.listSize} customers
        </span>
        {row.canLead && targetRows && (
          <Button variant="outline" size="sm" className="ms-auto h-8 gap-1.5 text-xs font-bold" onClick={() => setTargetsOpen(true)}>
            <Target className="size-3.5" /> Targets for {row.rep.display_name.split(" ")[0]}
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-4">
        {KPI_DEFS.map((d) => (
          <KpiCard key={d.key} d={d} row={row} />
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-right">
              <th className="px-3 py-2 text-left font-semibold">Scorecard</th>
              <th className="px-2 py-2 font-semibold">Count</th>
              <th className="px-2 py-2 font-semibold">Working days</th>
              <th className="px-2 py-2 font-semibold">Calls / day</th>
              <th className="px-2 py-2 font-semibold">Coverage</th>
              <th className="px-2 py-2 font-semibold">Requested</th>
              <th className="px-2 py-2 font-semibold">Planned</th>
              <th className="px-2 py-2 font-semibold">Reported</th>
              <th className="px-3 py-2 font-semibold">Coverage vs plan</th>
            </tr>
          </thead>
          <tbody>
            {(["hcp", "hco", "pharmacy"] as Segment[]).map((sg) => {
              const x = row.k.seg[sg];
              return (
                <tr key={sg} className="border-t text-right">
                  <td className="px-3 py-1.5 text-left font-bold">{SEGMENT_LABEL[sg]}</td>
                  <td className="px-2 py-1.5">{x.count}</td>
                  <td className="px-2 py-1.5">{x.workingDays}</td>
                  <td className="px-2 py-1.5">{x.perDay.toFixed(2)}</td>
                  <td className="px-2 py-1.5">{x.coverage.toFixed(1)}%</td>
                  <td className="px-2 py-1.5">{x.requested}</td>
                  <td className="px-2 py-1.5">{x.planned}</td>
                  <td className="px-2 py-1.5">{x.reported}</td>
                  <td className="px-3 py-1.5">{x.coveragePlan.toFixed(1)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t px-3 py-2 text-[11px] text-muted-foreground">
          <span>
            Grades: A {row.k.detail.grades.A} · B {row.k.detail.grades.B} · C {row.k.detail.grades.C}
          </span>
          <span>Coaching days: {row.k.detail.coachingDays}</span>
          <span>Double visits: {row.k.detail.doubleVisits}</span>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <MessageSquareText className="size-4 text-brand" /> Monthly review
        </div>
        {row.review && (
          <div className="text-[11px] text-muted-foreground">
            Reviewed by {row.review.reviewed_by_name} on {new Date(row.review.reviewed_at).toLocaleDateString()} · score at review {row.review.score ?? "—"}%
          </div>
        )}
        {row.canLead ? (
          <>
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Strengths, what to improve next month, agreed actions…"
              className="w-full rounded-md border bg-background p-2 text-sm outline-none focus:ring-2 focus:ring-primary/30"
            />
            <div className="flex justify-end">
              <Button size="sm" disabled={saving} onClick={() => void saveReview()} className="font-bold">
                {row.review ? "Update review" : "Save review"}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm whitespace-pre-wrap">{row.review?.comment || <span className="text-muted-foreground">No review yet.</span>}</p>
        )}
      </div>

      {targetRows && (
        <TargetsDialog
          open={targetsOpen}
          onOpenChange={setTargetsOpen}
          title={`Targets for ${row.rep.display_name}`}
          description="Empty boxes use the company default (shown in grey)."
          initial={own || {}}
          defaults={def || {}}
          onSave={async (t) => {
            await kpiService.saveTargets(row.rep.user_id, t);
            toast.success("Targets saved");
            onSaved();
          }}
        />
      )}
    </div>
  );
}

function TargetsDialog({
  open,
  onOpenChange,
  title,
  description,
  initial,
  defaults,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description: string;
  initial: Targets;
  defaults?: Targets;
  onSave: (t: Targets) => Promise<void>;
}) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    const f: Record<string, string> = {};
    for (const d of KPI_DEFS) f[d.target] = initial[d.target] === null || initial[d.target] === undefined ? "" : String(initial[d.target]);
    setForm(f);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const t: Targets = {};
    for (const d of KPI_DEFS) {
      const raw = (form[d.target] || "").trim();
      if (raw === "") t[d.target] = null;
      else {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || (d.unit === "%" && n > 100)) return toast.error(`Check "${d.label}"`);
        t[d.target] = d.decimals ? n : Math.round(n);
      }
    }
    setSaving(true);
    try {
      await onSave(t);
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || "Could not save targets");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {KPI_DEFS.map((d) => {
            const dv = defaults?.[d.target];
            return (
              <div key={d.key} className="space-y-1">
                <Label className="text-xs" title={d.hint}>
                  {d.kind === "max" ? `${d.label} (max)` : d.kind === "min" && d.unit === "" && d.decimals === 0 ? `${d.label} (min)` : d.label}
                  {d.unit === "%" ? " %" : ""}
                </Label>
                <Input
                  inputMode="decimal"
                  value={form[d.target] ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, [d.target]: e.target.value }))}
                  placeholder={defaults ? (dv === null || dv === undefined ? "no target" : `default ${dv}`) : `e.g. ${d.placeholder}`}
                  className="h-9 text-sm"
                />
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()} className="font-bold">
            Save targets
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
