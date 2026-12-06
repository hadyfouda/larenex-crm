import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Customer, Product, StaffLite, Visit, VisitOutcome } from "@/lib/crm.types";
import { OUTCOME_LABEL } from "@/lib/crm.types";
import {
  formatMinutes,
  getCurrentPosition,
  sampleBalances,
  sampleService,
  visitMinutes,
  visitService,
} from "@/lib/crm.service";
import { weeklyPlanService, currentWeekStart, todayCairo, type PlanEntry } from "@/lib/weekly-plan.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { MapPin, LogIn, LogOut, Loader2, Stethoscope } from "lucide-react";

interface VisitWidgetProps {
  userId: string;
  isRep: boolean;
  customers: Customer[];
  products: Product[];
  staff: StaffLite[];
  managerId?: string;
  /** called after a visit starts or ends (lists can refresh) */
  onChanged?: () => void;
}

const OTHER = "__other__";
/** A check-in further than this from the customer's saved location is flagged. */
export const FAR_FROM_CUSTOMER_M = 300;

const field = "w-full h-10 rounded-md border bg-background px-2 text-xs";

export function VisitWidget({ userId, isRep, customers, products, staff, managerId, onChanged }: VisitWidgetProps) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  // start form
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [otherName, setOtherName] = useState("");
  const [planEntryId, setPlanEntryId] = useState<string | null>(null);
  const [jointWith, setJointWith] = useState("");
  const [todayPlan, setTodayPlan] = useState<PlanEntry[]>([]);

  // end form
  const [outcome, setOutcome] = useState<VisitOutcome>("positive");
  const [discussed, setDiscussed] = useState<string[]>([]);
  const [samples, setSamples] = useState<Record<string, number>>({});
  const [balance, setBalance] = useState<Map<string, number>>(new Map());
  const [feedback, setFeedback] = useState("");
  const [nextStep, setNextStep] = useState("");

  const active = useMemo(() => customers.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)), [customers]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (q ? active.filter((c) => `${c.name} ${c.specialty} ${c.brick}`.toLowerCase().includes(q)) : active).slice(0, 300);
  }, [active, search]);
  const managers = staff.filter((s) => s.active && s.user_id !== userId && ["District Manager", "Line Sales Manager", "Admin"].includes(s.role));
  const ours = products.filter((p) => p.active && !p.is_competitor);
  const competitors = products.filter((p) => p.active && p.is_competitor);

  const refresh = useCallback(async () => {
    try {
      setVisit(await visitService.open(userId));
    } catch (err: any) {
      console.warn("[Visit]", err?.message);
    } finally {
      setLoaded(true);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!visit) return;
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [visit]);

  const openStart = async () => {
    setCustomerId(active.length ? "" : OTHER);
    setSearch("");
    setOtherName("");
    setPlanEntryId(null);
    setJointWith("");
    setOpen(true);
    if (isRep) {
      try {
        const plans = await weeklyPlanService.list(currentWeekStart());
        const today = todayCairo();
        setTodayPlan((plans[0]?.entries || []).filter((e) => e.day === today && e.customer_id));
      } catch {
        setTodayPlan([]);
      }
    }
  };

  const openEnd = async () => {
    setOutcome("positive");
    setDiscussed([]);
    setSamples({});
    setFeedback("");
    setNextStep("");
    setOpen(true);
    if (isRep) {
      try {
        const moves = await sampleService.moves();
        setBalance(sampleBalances(moves.filter((m) => m.rep_id === userId)).get(userId) || new Map());
      } catch {
        setBalance(new Map());
      }
    }
  };

  const pickFromPlan = (e: PlanEntry) => {
    setCustomerId(e.customer_id || "");
    setPlanEntryId(e.id || null);
  };

  const start = async () => {
    const cust = active.find((c) => c.id === customerId);
    const placeName = cust ? undefined : otherName.trim();
    if (!cust && !placeName) return toast.error("Choose a customer or type the place");
    setBusy(true);
    try {
      const fix = await getCurrentPosition();
      if (!fix) toast.warning("Location not available. The visit is saved without GPS and flagged for your manager.");
      // link to today's plan automatically when the customer is planned today
      const planned = planEntryId || todayPlan.find((e) => e.customer_id === cust?.id)?.id || null;
      const v = await visitService.start({ customerId: cust?.id, placeName, fix, planEntryId: planned, jointWith: jointWith || null });
      // the server saves the customer's location on the first good GPS visit and measures every later visit against it
      if (cust && fix) {
        if (v.set_location) {
          toast.info(`${cust.name}'s location is now saved from this visit. Next visits are measured against it.`);
        } else if (v.distance_m !== null && v.distance_m !== undefined) {
          if (v.distance_m > FAR_FROM_CUSTOMER_M) toast.warning(`You are ${v.distance_m} m from ${cust.name}'s saved location. The visit is flagged.`);
        } else if (cust.lat === null) {
          toast.warning(`GPS is too weak to save ${cust.name}'s location (±${Math.round(fix.accuracy ?? 0)} m). The next visit will try again.`);
        }
      }
      toast.success(`Visit started at ${v.place_name}`);
      setVisit(v);
      setOpen(false);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not start the visit");
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    if (!visit) return;
    setBusy(true);
    try {
      const fix = await getCurrentPosition();
      if (!fix) toast.warning("Location not available. The check-out is saved without GPS.");
      await visitService.end({
        fix,
        products: discussed,
        feedback,
        nextStep,
        outcome,
        samples: Object.entries(samples).map(([product_id, qty]) => ({ product_id, qty })),
      });
      toast.success(`Visit ended: ${formatMinutes(visitMinutes(visit))} at ${visit.place_name}`);
      setVisit(null);
      setOpen(false);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not end the visit");
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => setDiscussed((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));

  if (!loaded) return null;

  return (
    <>
      {visit ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void openEnd()}
          className="h-8 gap-1.5 text-xs font-bold bg-emerald-500/10 text-emerald-700 border-emerald-500/30 hover:bg-emerald-500/20"
          title={`In a visit at ${visit.place_name}`}
        >
          <MapPin className="size-3.5" />
          <span className="max-w-[120px] truncate">{visit.place_name}</span>
          <span className="font-mono">{formatMinutes(visitMinutes(visit))}</span>
          <LogOut className="size-3.5" />
        </Button>
      ) : (
        <Button size="sm" onClick={() => void openStart()} className="h-8 gap-1.5 text-xs font-bold bg-brand text-brand-foreground hover:bg-brand/90">
          <LogIn className="size-3.5" /> Start visit
        </Button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="ltr">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Stethoscope className="size-4 text-brand" /> {visit ? "End visit & report" : "Start a visit"}
            </DialogTitle>
            <DialogDescription>
              {visit
                ? `At ${visit.place_name} since ${new Date(visit.check_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} (${formatMinutes(visitMinutes(visit))}).`
                : "Your GPS location and the server time are recorded with the visit."}
            </DialogDescription>
          </DialogHeader>

          {!visit ? (
            <div className="space-y-3">
              {todayPlan.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">From today's plan</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {todayPlan.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => pickFromPlan(e)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                          planEntryId === e.id ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"
                        }`}
                      >
                        {e.place_name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">Customer</Label>
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, specialty, brick…" className="h-9 text-xs" />
                <select
                  value={customerId}
                  onChange={(e) => {
                    setCustomerId(e.target.value);
                    setPlanEntryId(null);
                  }}
                  className={field}
                >
                  {active.length > 0 && <option value="">Select customer…</option>}
                  {shown.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.specialty || c.customer_type} ({c.class}) · {c.brick}
                    </option>
                  ))}
                  <option value={OTHER}>Other place (event, office…)</option>
                </select>
                {customerId === OTHER && (
                  <Input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="Place name" className="h-10 text-xs mt-2" />
                )}
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Double visit with (optional)</Label>
                <select value={jointWith} onChange={(e) => setJointWith(e.target.value)} className={field}>
                  <option value="">Alone</option>
                  {managers
                    .sort((a, b) => (a.user_id === managerId ? -1 : b.user_id === managerId ? 1 : a.display_name.localeCompare(b.display_name)))
                    .map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Outcome</Label>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(OUTCOME_LABEL) as VisitOutcome[]).map((o) => (
                    <button
                      key={o}
                      type="button"
                      onClick={() => setOutcome(o)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        outcome === o ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"
                      }`}
                    >
                      {OUTCOME_LABEL[o]}
                    </button>
                  ))}
                </div>
              </div>
              {outcome !== "not_met" && ours.length + competitors.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">Products discussed</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {[...ours, ...competitors].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggle(p.id)}
                        className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${
                          discussed.includes(p.id)
                            ? p.is_competitor
                              ? "bg-brand text-brand-foreground border-brand"
                              : "bg-primary text-primary-foreground border-primary"
                            : "bg-card hover:bg-muted"
                        }`}
                        title={p.is_competitor ? `Competitor (${p.company})` : p.company}
                      >
                        {p.name}
                        {p.is_competitor ? " ·C" : ""}
                      </button>
                    ))}
                  </div>
                  {competitors.length > 0 && <p className="text-[10px] text-muted-foreground">·C = competitor product the customer mentioned</p>}
                </div>
              )}
              {isRep && outcome !== "not_met" && [...balance.entries()].some(([, q]) => q > 0) && (
                <div className="space-y-1">
                  <Label className="text-xs">Samples given</Label>
                  <div className="space-y-1.5">
                    {ours
                      .filter((p) => (balance.get(p.id) || 0) > 0)
                      .map((p) => (
                        <div key={p.id} className="flex items-center gap-2 text-xs">
                          <span className="flex-1 truncate">{p.name}</span>
                          <span className="text-[10px] text-muted-foreground">in hand {balance.get(p.id)}</span>
                          <Input
                            type="number"
                            min={0}
                            max={balance.get(p.id)}
                            value={samples[p.id] || ""}
                            onChange={(e) => setSamples((s) => ({ ...s, [p.id]: Math.max(0, Math.min(balance.get(p.id) || 0, Number(e.target.value) || 0)) }))}
                            className="h-8 w-20 text-xs"
                          />
                        </div>
                      ))}
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">Customer feedback</Label>
                <textarea
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  rows={3}
                  maxLength={1000}
                  className="w-full rounded-md border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-primary/30"
                  placeholder="What did the customer say? Objections, prescribing, needs…"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Next step</Label>
                <Input value={nextStep} onChange={(e) => setNextStep(e.target.value)} maxLength={300} className="h-10 text-xs" placeholder="e.g. Bring study reprint next visit" />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void (visit ? end() : start())} disabled={busy} className="gap-1.5 font-bold">
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : visit ? <LogOut className="size-3.5" /> : <LogIn className="size-3.5" />}
              {visit ? "End visit" : "Check in"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
